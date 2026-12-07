import type { Db, Queryable } from '../db/client.js';
import type { User } from '../auth/sessions.js';
import { conflict, notFound } from '../lib/errors.js';

/*
 * Low-stock rule: an active item is "low" when its on-hand quantity summed across all locations
 * is at or below its reorder level. That is always computed live from the ledger.
 *
 * Dismissal rule: a manager can dismiss the alert for an item. The dismissal stays in force until
 * the item's on-hand rises above its reorder level; at that moment it is cleared. If the item later
 * falls back to or below the reorder level, there is no active dismissal, so the alert reappears.
 *
 * clearDismissalIfRecovered() is called in the same transaction as anything that can move an item
 * above its reorder level: a stock movement, or a manager lowering the reorder level.
 */

export async function clearDismissalIfRecovered(tx: Queryable, itemId: number): Promise<void> {
  await tx.query(
    `UPDATE alert_dismissals
        SET cleared_at = now()
      WHERE item_id = $1 AND cleared_at IS NULL
        AND (SELECT coalesce(sum(delta), 0) FROM stock_effects WHERE item_id = $1)
            > (SELECT reorder_level FROM items WHERE id = $1)`,
    [itemId],
  );
}

const ALERTS_SQL = `
  SELECT i.id AS item_id, i.sku, i.name, i.unit, i.reorder_level,
         c.name AS category_name,
         coalesce(s.on_hand, 0) AS on_hand,
         d.dismissed_at, du.name AS dismissed_by_name
    FROM items i
    JOIN categories c ON c.id = i.category_id
    LEFT JOIN item_stock s ON s.item_id = i.id
    LEFT JOIN alert_dismissals d ON d.item_id = i.id AND d.cleared_at IS NULL
    LEFT JOIN users du ON du.id = d.dismissed_by
   WHERE i.archived_at IS NULL
     AND coalesce(s.on_hand, 0) <= i.reorder_level`;

export async function listAlerts(db: Queryable, includeDismissed: boolean) {
  const { rows } = await db.query(
    `${ALERTS_SQL} ${includeDismissed ? '' : 'AND d.id IS NULL'}
     ORDER BY d.id IS NOT NULL, coalesce(s.on_hand, 0) - i.reorder_level, i.name`,
  );
  return rows;
}

/** The number on the navigation badge: low items that nobody has dismissed. */
export async function countActiveAlerts(db: Queryable): Promise<number> {
  const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM (${ALERTS_SQL} AND d.id IS NULL) a`);
  return rows[0].n;
}

export async function dismissAlert(db: Db, actor: User, itemId: number) {
  return db.tx(async (tx) => {
    // Same lock as recordMovementTx, so a dismissal and a movement for one item cannot interleave.
    const { rows } = await tx.query<{ archived_at: Date | null; on_hand: number; reorder_level: number }>(
      `SELECT i.archived_at, i.reorder_level,
              (SELECT coalesce(sum(delta), 0)::int FROM stock_effects e WHERE e.item_id = i.id) AS on_hand
         FROM items i WHERE i.id = $1 FOR UPDATE`,
      [itemId],
    );
    const item = rows[0];
    if (!item) throw notFound('Item');
    if (item.archived_at || item.on_hand > item.reorder_level) {
      throw conflict('This item is not currently low on stock, so there is no alert to dismiss');
    }
    const inserted = await tx.query(
      `INSERT INTO alert_dismissals (item_id, dismissed_by) VALUES ($1, $2)
       ON CONFLICT (item_id) WHERE cleared_at IS NULL DO NOTHING`,
      [itemId, actor.id],
    );
    if (inserted.rowCount === 0) throw conflict('This alert has already been dismissed');
  });
}
