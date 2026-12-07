import { z } from 'zod';
import type { Db, Queryable } from '../db/client.js';
import type { User } from '../auth/sessions.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { clearDismissalIfRecovered } from './alerts.js';

const optionalId = z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number().int().positive().optional());

export const skuSchema = z
  .string({ error: 'SKU is required' })
  .trim()
  .toUpperCase()
  .min(1, 'SKU is required')
  .max(40, 'SKU can be at most 40 characters')
  .regex(/^[A-Z0-9][A-Z0-9._/-]*$/, 'SKU may only contain letters, digits and . _ / -');

const itemBase = z.object({
  sku: skuSchema,
  name: z.string({ error: 'Name is required' }).trim().min(1, 'Name is required').max(200),
  description: z.string().trim().max(2000),
  unit: z.string({ error: 'Unit is required' }).trim().min(1, 'Unit is required').max(30),
  reorder_level: z.coerce
    .number({ error: 'Reorder level must be a number' })
    .int('Reorder level must be a whole number')
    .min(0, 'Reorder level cannot be negative')
    .max(1_000_000),
  category_id: z.coerce.number({ error: 'Category is required' }).int().positive('Category is required'),
});
/** Creating an item: everything required except the description. */
export const itemFields = itemBase.extend({ description: itemBase.shape.description.default('') });
export type ItemFields = z.infer<typeof itemFields>;
/** Editing an item: any subset of fields. No defaults here, so an omitted field is left alone. */
export const itemPatch = itemBase.partial();

/** Fields whose changes appear in the timeline, with how each is labelled there. */
const TRACKED_FIELDS = ['sku', 'name', 'description', 'unit', 'reorder_level', 'category_id'] as const;

async function categoryName(q: Queryable, categoryId: number): Promise<string> {
  const { rows } = await q.query<{ name: string }>('SELECT name FROM categories WHERE id = $1', [categoryId]);
  if (!rows[0]) throw badRequest('That category does not exist');
  return rows[0].name;
}

async function assertSkuFree(q: Queryable, sku: string, exceptId?: number) {
  const { rowCount } = await q.query('SELECT 1 FROM items WHERE sku = $1 AND id IS DISTINCT FROM $2', [sku, exceptId ?? null]);
  if (rowCount > 0) throw conflict(`SKU ${sku} is already used by another item`);
}

export async function createItemTx(tx: Queryable, actor: User, input: ItemFields): Promise<number> {
  await categoryName(tx, input.category_id);
  await assertSkuFree(tx, input.sku);
  const { rows } = await tx.query<{ id: number }>(
    `INSERT INTO items (sku, name, description, unit, reorder_level, category_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [input.sku, input.name, input.description, input.unit, input.reorder_level, input.category_id, actor.id],
  );
  const id = rows[0].id;
  await tx.query(`INSERT INTO item_events (item_id, kind, actor_id) VALUES ($1, 'created', $2)`, [id, actor.id]);
  return id;
}

export function createItem(db: Db, actor: User, input: ItemFields) {
  return db.tx((tx) => createItemTx(tx, actor, input));
}

/**
 * Applies a partial edit and writes one 'updated' event per field that actually changed, with
 * old and new values, in the same transaction. An edit that changes nothing writes nothing.
 */
export async function updateItem(db: Db, actor: User, itemId: number, patch: z.infer<typeof itemPatch>) {
  return db.tx(async (tx) => {
    const { rows } = await tx.query<ItemFields & { id: number }>(
      'SELECT id, sku, name, description, unit, reorder_level, category_id FROM items WHERE id = $1 FOR UPDATE',
      [itemId],
    );
    const current = rows[0];
    if (!current) throw notFound('Item');

    const changes: { field: string; old: string; new: string }[] = [];
    for (const field of TRACKED_FIELDS) {
      const next = patch[field];
      if (next === undefined || next === current[field]) continue;
      if (field === 'sku') await assertSkuFree(tx, next as string, itemId);
      if (field === 'category_id') {
        changes.push({ field: 'category', old: await categoryName(tx, current.category_id), new: await categoryName(tx, next as number) });
      } else {
        changes.push({ field, old: String(current[field]), new: String(next) });
      }
    }
    if (changes.length === 0) return { changed: [] as string[] };

    const merged: ItemFields = {
      sku: patch.sku ?? current.sku,
      name: patch.name ?? current.name,
      description: patch.description ?? current.description,
      unit: patch.unit ?? current.unit,
      reorder_level: patch.reorder_level ?? current.reorder_level,
      category_id: patch.category_id ?? current.category_id,
    };
    await tx.query(
      `UPDATE items SET sku = $2, name = $3, description = $4, unit = $5, reorder_level = $6, category_id = $7,
              updated_at = now()
        WHERE id = $1`,
      [itemId, merged.sku, merged.name, merged.description, merged.unit, merged.reorder_level, merged.category_id],
    );
    for (const c of changes) {
      await tx.query(
        `INSERT INTO item_events (item_id, kind, field, old_value, new_value, actor_id) VALUES ($1, 'updated', $2, $3, $4, $5)`,
        [itemId, c.field, c.old, c.new, actor.id],
      );
    }
    // Lowering the reorder level can lift an item out of "low" without any movement.
    if (patch.reorder_level !== undefined) await clearDismissalIfRecovered(tx, itemId);
    return { changed: changes.map((c) => c.field) };
  });
}

export async function setArchived(db: Db, actor: User, itemId: number, archived: boolean) {
  return db.tx(async (tx) => {
    const { rows } = await tx.query<{ archived_at: Date | null }>('SELECT archived_at FROM items WHERE id = $1 FOR UPDATE', [itemId]);
    if (!rows[0]) throw notFound('Item');
    if (Boolean(rows[0].archived_at) === archived) {
      throw conflict(archived ? 'Item is already archived' : 'Item is not archived');
    }
    await tx.query(`UPDATE items SET archived_at = ${archived ? 'now()' : 'NULL'}, updated_at = now() WHERE id = $1`, [itemId]);
    await tx.query('INSERT INTO item_events (item_id, kind, actor_id) VALUES ($1, $2, $3)', [
      itemId,
      archived ? 'archived' : 'restored',
      actor.id,
    ]);
  });
}

export async function addNote(db: Db, actor: User, itemId: number, body: string) {
  const { rowCount } = await db.query('SELECT 1 FROM items WHERE id = $1', [itemId]);
  if (rowCount === 0) throw notFound('Item');
  await db.query(`INSERT INTO item_events (item_id, kind, body, actor_id) VALUES ($1, 'note', $2, $3)`, [itemId, body, actor.id]);
}

export async function getItem(db: Queryable, itemId: number) {
  const { rows } = await db.query(
    `SELECT i.id, i.sku, i.name, i.description, i.unit, i.reorder_level, i.category_id,
            c.name AS category_name, i.archived_at, i.created_at, i.updated_at,
            cu.name AS created_by_name,
            coalesce(s.on_hand, 0) AS on_hand,
            (d.id IS NOT NULL) AS alert_dismissed
       FROM items i
       JOIN categories c ON c.id = i.category_id
       JOIN users cu ON cu.id = i.created_by
       LEFT JOIN item_stock s ON s.item_id = i.id
       LEFT JOIN alert_dismissals d ON d.item_id = i.id AND d.cleared_at IS NULL
      WHERE i.id = $1`,
    [itemId],
  );
  if (!rows[0]) throw notFound('Item');
  // Every location, including ones where this item has never been: zero is a meaningful answer.
  const { rows: byLocation } = await db.query(
    `SELECT l.id AS location_id, l.code, l.name, coalesce(ls.on_hand, 0) AS on_hand
       FROM locations l
       LEFT JOIN item_location_stock ls ON ls.location_id = l.id AND ls.item_id = $1
      ORDER BY l.name`,
    [itemId],
  );
  return { ...rows[0], stock_by_location: byLocation };
}

export async function getTimeline(db: Queryable, itemId: number) {
  const { rows } = await db.query(
    `SELECT e.id, e.kind, e.field, e.old_value, e.new_value, e.body, e.created_at,
            e.actor_id, u.name AS actor_name, u.role AS actor_role
       FROM item_events e JOIN users u ON u.id = e.actor_id
      WHERE e.item_id = $1
      ORDER BY e.created_at, e.id`,
    [itemId],
  );
  return rows;
}

// ---------------------------------------------------------------------------------------------
// Search: every filter, sort and page is applied in SQL. The browser only ever sees one page.
// ---------------------------------------------------------------------------------------------

export const searchParams = z.object({
  q: z.string().trim().max(100).optional(),
  category_id: optionalId,
  location_id: optionalId,
  status: z.enum(['active', 'archived', 'all']).default('active'),
  low: z.preprocess((v) => v === 'true' || v === true, z.boolean()).default(false),
  sort: z.enum(['name', 'sku', 'on_hand', 'reorder_level']).default('name'),
  dir: z.enum(['asc', 'desc']).default('asc'),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(25),
});
export type SearchParams = z.infer<typeof searchParams>;

const SORT_SQL: Record<SearchParams['sort'], string> = {
  name: 'lower(i.name)',
  sku: 'i.sku',
  on_hand: 'coalesce(s.on_hand, 0)',
  reorder_level: 'i.reorder_level',
};

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function searchItems(db: Queryable, p: SearchParams) {
  const params: unknown[] = [];
  const add = (v: unknown) => `$${params.push(v)}`;
  const where: string[] = [];

  if (p.status === 'active') where.push('i.archived_at IS NULL');
  if (p.status === 'archived') where.push('i.archived_at IS NOT NULL');
  if (p.q) {
    const term = add(`%${escapeLike(p.q)}%`);
    where.push(`(i.name ILIKE ${term} OR i.sku ILIKE ${term})`);
  }
  if (p.category_id) where.push(`i.category_id = ${add(p.category_id)}`);
  if (p.low) where.push('coalesce(s.on_hand, 0) <= i.reorder_level');

  // Location filter = items that have ever been stocked at that location (so an item that has
  // just run out there still shows, with 0, rather than vanishing from the list).
  const locationJoin = p.location_id
    ? `JOIN item_location_stock ls ON ls.item_id = i.id AND ls.location_id = ${add(p.location_id)}`
    : '';

  const from = `
    FROM items i
    JOIN categories c ON c.id = i.category_id
    LEFT JOIN item_stock s ON s.item_id = i.id
    ${locationJoin}
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;

  const { rows: countRows } = await db.query<{ total: number }>(`SELECT count(*)::int AS total ${from}`, params);

  const dir = p.dir === 'desc' ? 'DESC' : 'ASC';
  const limit = add(p.page_size);
  const offset = add((p.page - 1) * p.page_size);
  const { rows } = await db.query(
    `SELECT i.id, i.sku, i.name, i.unit, i.reorder_level, i.category_id, c.name AS category_name,
            i.archived_at, coalesce(s.on_hand, 0) AS on_hand,
            (coalesce(s.on_hand, 0) <= i.reorder_level) AS is_low
            ${p.location_id ? ', ls.on_hand AS location_on_hand' : ''}
     ${from}
     ORDER BY ${SORT_SQL[p.sort]} ${dir}, i.id ${dir}
     LIMIT ${limit} OFFSET ${offset}`,
    params,
  );

  return { items: rows, total: countRows[0].total, page: p.page, page_size: p.page_size };
}
