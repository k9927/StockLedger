import { Router } from 'express';
import type { Db } from '../db/client.js';

/**
 * "Today" and "this week" depend on where the viewer is, not where the server is (Render runs in
 * UTC). The browser sends its IANA time zone; anything Postgres does not recognise falls back to UTC.
 */
async function resolveTimeZone(db: Db, requested: unknown): Promise<string> {
  if (typeof requested !== 'string' || requested.length > 64) return 'UTC';
  const { rowCount } = await db.query('SELECT 1 FROM pg_timezone_names WHERE name = $1', [requested]);
  return rowCount > 0 ? requested : 'UTC';
}

export function dashboardRoutes(db: Db) {
  const r = Router();

  r.get('/', async (req, res) => {
    const tz = await resolveTimeZone(db, req.query.tz);

    // Start of the viewer's local day / ISO week (Monday), as absolute timestamps.
    const bounds = `
      SELECT date_trunc('day',  now() AT TIME ZONE $1) AT TIME ZONE $1 AS day_start,
             date_trunc('week', now() AT TIME ZONE $1) AT TIME ZONE $1 AS week_start`;

    const [headline, byCategory, byLocation, weekly] = await Promise.all([
      db.query(
        `WITH b AS (${bounds})
         SELECT
           (SELECT count(*)::int FROM items WHERE archived_at IS NULL) AS active_items,
           (SELECT count(*)::int FROM items i LEFT JOIN item_stock s ON s.item_id = i.id
             WHERE i.archived_at IS NULL AND coalesce(s.on_hand, 0) <= i.reorder_level) AS low_stock_items,
           (SELECT count(*)::int FROM stock_movements, b WHERE recorded_at >= b.day_start) AS movements_today,
           (SELECT count(DISTINCT item_id)::int FROM stock_movements, b WHERE recorded_at >= b.week_start) AS items_moved_this_week`,
        [tz],
      ),
      // Units of different measures (boxes, metres, each) are summed together here, which is
      // why the UI shows the number of items in stock alongside the unit total.
      db.query(
        `SELECT c.id, c.name,
                count(*) FILTER (WHERE coalesce(s.on_hand, 0) > 0)::int AS items_in_stock,
                coalesce(sum(s.on_hand), 0)::int AS units_on_hand
           FROM categories c
           LEFT JOIN items i ON i.category_id = c.id AND i.archived_at IS NULL
           LEFT JOIN item_stock s ON s.item_id = i.id
          GROUP BY c.id ORDER BY units_on_hand DESC, c.name`,
      ),
      db.query(
        `SELECT l.id, l.name, l.code,
                count(*) FILTER (WHERE s.on_hand > 0)::int AS items_in_stock,
                coalesce(sum(s.on_hand), 0)::int AS units_on_hand
           FROM locations l
           LEFT JOIN (item_location_stock s JOIN items i ON i.id = s.item_id AND i.archived_at IS NULL)
             ON s.location_id = l.id
          GROUP BY l.id ORDER BY units_on_hand DESC, l.name`,
      ),
      // Eight local weeks, oldest first, with zero-filled gaps so the chart has every bar.
      db.query(
        `WITH weeks AS (
           SELECT generate_series(
                    date_trunc('week', now() AT TIME ZONE $1) - interval '7 weeks',
                    date_trunc('week', now() AT TIME ZONE $1),
                    interval '1 week') AS local_start
         )
         SELECT to_char(w.local_start, 'YYYY-MM-DD') AS week_start,
                coalesce(sum(m.quantity) FILTER (WHERE m.kind = 'receipt'), 0)::int AS receipts,
                coalesce(sum(m.quantity) FILTER (WHERE m.kind = 'issue'), 0)::int AS issues
           FROM weeks w
           LEFT JOIN stock_movements m
             ON m.kind IN ('receipt', 'issue')
            AND m.recorded_at >= w.local_start AT TIME ZONE $1
            AND m.recorded_at <  (w.local_start + interval '1 week') AT TIME ZONE $1
          GROUP BY w.local_start ORDER BY w.local_start`,
        [tz],
      ),
    ]);

    res.json({
      time_zone: tz,
      ...headline.rows[0],
      by_category: byCategory.rows,
      by_location: byLocation.rows,
      weekly: weekly.rows,
    });
  });

  return r;
}
