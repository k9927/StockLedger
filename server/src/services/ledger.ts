import { z } from 'zod';
import type { Db, Queryable } from '../db/client.js';
import type { User } from '../auth/sessions.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { clearDismissalIfRecovered } from './alerts.js';

/** Upper bound per movement: keeps sums comfortably inside a 32-bit integer. */
const MAX_QUANTITY = 1_000_000;

const id = z.coerce.number().int().positive();
const positiveQty = z.coerce
  .number({ error: 'Quantity must be a number' })
  .int('Quantity must be a whole number')
  .positive('Quantity must be greater than zero')
  .max(MAX_QUANTITY);
const reference = z.string().trim().max(120).optional().transform((v) => v || null);

/**
 * The four movement kinds, each with only the fields that make sense for it. A transfer must name
 * a destination; an adjustment must carry a reason and may be negative.
 */
export const movementInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('receipt'), item_id: id, location_id: id, quantity: positiveQty, reference }),
  z.object({ kind: z.literal('issue'), item_id: id, location_id: id, quantity: positiveQty, reference }),
  z.object({
    kind: z.literal('transfer'),
    item_id: id,
    location_id: id,
    to_location_id: z.coerce.number({ error: 'A transfer needs a destination location' }).int().positive(),
    quantity: positiveQty,
    reference,
  }),
  z.object({
    kind: z.literal('adjustment'),
    item_id: id,
    location_id: id,
    quantity: z.coerce
      .number({ error: 'Quantity must be a number' })
      .int('Quantity must be a whole number')
      .refine((q) => q !== 0, 'An adjustment of zero changes nothing')
      .refine((q) => Math.abs(q) <= MAX_QUANTITY, 'Quantity is too large'),
    reason: z.string({ error: 'An adjustment needs a reason' }).trim().min(1, 'An adjustment needs a reason').max(500),
    reference,
  }),
], { error: 'Kind must be one of receipt, issue, transfer or adjustment' });
export type MovementInput = z.infer<typeof movementInput>;

/** Shared projection for any list of movements: ledger columns plus display names. */
export const MOVEMENT_SELECT = `
  SELECT m.id, m.item_id, i.sku, i.name AS item_name, i.unit, m.kind, m.quantity,
         m.location_id, l.name AS location_name,
         m.to_location_id, tl.name AS to_location_name,
         m.reason, m.reference, m.recorded_by, u.name AS recorded_by_name, m.recorded_at
    FROM stock_movements m
    JOIN items i ON i.id = m.item_id
    JOIN locations l ON l.id = m.location_id
    LEFT JOIN locations tl ON tl.id = m.to_location_id
    JOIN users u ON u.id = m.recorded_by`;

interface Location {
  id: number;
  name: string;
}

async function getLocation(q: Queryable, locationId: number): Promise<Location> {
  const { rows } = await q.query<Location>('SELECT id, name FROM locations WHERE id = $1', [locationId]);
  if (!rows[0]) throw notFound(`Location ${locationId}`);
  return rows[0];
}

/** Managers may act anywhere; staff only where a manager has assigned them. */
export async function assertCanActAt(q: Queryable, user: User, location: Location): Promise<void> {
  if (user.role === 'manager') return;
  const { rowCount } = await q.query('SELECT 1 FROM location_assignments WHERE user_id = $1 AND location_id = $2', [
    user.id,
    location.id,
  ]);
  if (rowCount === 0) throw forbidden(`You are not assigned to ${location.name}`);
}

export async function onHandAt(q: Queryable, itemId: number, locationId: number): Promise<number> {
  const { rows } = await q.query<{ on_hand: number }>(
    'SELECT coalesce(sum(delta), 0)::int AS on_hand FROM stock_effects WHERE item_id = $1 AND location_id = $2',
    [itemId, locationId],
  );
  return rows[0].on_hand;
}

/**
 * The single path by which stock changes. Must run inside a transaction (see recordMovement).
 * Bulk receipt import calls this per row, so every rule here applies to imports too.
 */
export async function recordMovementTx(tx: Queryable, actor: User, input: MovementInput) {
  if (input.kind === 'adjustment' && actor.role !== 'manager') {
    throw forbidden('Only inventory managers can record adjustments');
  }

  // Lock the item row for the rest of the transaction. Every movement for this item queues behind
  // it, so the balance read below cannot be invalidated by a concurrent issue or transfer, and the
  // item cannot be archived between our check and our insert.
  const { rows: items } = await tx.query<{ id: number; sku: string; unit: string; archived_at: Date | null }>(
    'SELECT id, sku, unit, archived_at FROM items WHERE id = $1 FOR UPDATE',
    [input.item_id],
  );
  const item = items[0];
  if (!item) throw notFound('Item');
  if (item.archived_at) throw conflict(`${item.sku} is archived. Restore it before recording movements.`);

  const location = await getLocation(tx, input.location_id);
  const destination = input.kind === 'transfer' ? await getLocation(tx, input.to_location_id) : null;
  if (destination && destination.id === location.id) {
    throw badRequest('A transfer needs two different locations');
  }
  // For a transfer this is the source: staff can send stock out of a location they look after,
  // to anywhere, but cannot pull stock out of a location they are not assigned to.
  await assertCanActAt(tx, actor, location);

  const removing =
    input.kind === 'issue' || input.kind === 'transfer'
      ? input.quantity
      : input.kind === 'adjustment' && input.quantity < 0
        ? -input.quantity
        : 0;
  if (removing > 0) {
    const available = await onHandAt(tx, item.id, location.id);
    if (available < removing) {
      throw new AppError(
        409,
        'insufficient_stock',
        `Only ${available} ${item.unit} of ${item.sku} on hand at ${location.name}; cannot remove ${removing}.`,
        { available, requested: removing, location_id: location.id },
      );
    }
  }

  const { rows } = await tx.query<{ id: number }>(
    `INSERT INTO stock_movements (item_id, kind, quantity, location_id, to_location_id, reason, reference, recorded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      item.id,
      input.kind,
      input.quantity,
      location.id,
      destination?.id ?? null,
      input.kind === 'adjustment' ? input.reason : null,
      input.reference,
      actor.id,
    ],
  );

  await clearDismissalIfRecovered(tx, item.id);

  const { rows: saved } = await tx.query(`${MOVEMENT_SELECT} WHERE m.id = $1`, [rows[0].id]);
  return saved[0];
}

export function recordMovement(db: Db, actor: User, input: MovementInput) {
  return db.tx((tx) => recordMovementTx(tx, actor, input));
}
