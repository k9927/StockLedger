import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createPgliteDb, type Db } from '../src/db/client.js';
import { migrate } from '../src/db/migrate.js';
import { DEMO_PASSWORD, seed, seedIfEmpty } from '../src/db/seed.js';

let db: Db;
let manager: ReturnType<typeof request.agent>;

beforeAll(async () => {
  db = await createPgliteDb();
  await migrate(db);
  expect(await seedIfEmpty(db)).toBe(true);
  expect(await seedIfEmpty(db)).toBe(false); // never seeds twice
  manager = request.agent(createApp(db));
  await manager.post('/api/auth/login').send({ email: 'manager@example.com', password: DEMO_PASSWORD }).expect(200);
});
afterAll(() => db.close());

describe('demo seed', () => {
  it('ends in the same state whatever day of the week it is seeded', async () => {
    const lowStock = async (now: Date) => {
      const fresh = await createPgliteDb();
      try {
        await migrate(fresh);
        await seed(fresh, now);
        const { rows } = await fresh.query<{ sku: string }>(
          `SELECT i.sku FROM items i LEFT JOIN item_stock s ON s.item_id = i.id
            WHERE i.archived_at IS NULL AND coalesce(s.on_hand, 0) <= i.reorder_level ORDER BY i.sku`,
        );
        return rows.map((r) => r.sku);
      } finally {
        await fresh.close();
      }
    };
    const tuesday = await lowStock(new Date('2026-12-08T15:00:00Z')); // a Tuesday once gave no alerts at all
    expect(tuesday.length).toBeGreaterThanOrEqual(3);
    expect(await lowStock(new Date('2026-12-10T15:00:00Z'))).toEqual(tuesday);
  }, 60_000);

  it('produces a ledger where no location is ever negative', async () => {
    const { rows } = await db.query('SELECT count(*)::int AS n FROM item_location_stock WHERE on_hand < 0');
    expect(rows[0].n).toBe(0);
  });

  it('has enough activity to be worth looking at', async () => {
    const { rows } = await db.query(
      `SELECT count(*)::int AS movements, count(DISTINCT kind)::int AS kinds FROM stock_movements`,
    );
    expect(rows[0].movements).toBeGreaterThan(1000);
    expect(rows[0].kinds).toBe(4);
  });

  it('leaves a handful of items in low-stock alerts, one of them dismissed', async () => {
    const res = await manager.get('/api/alerts?include_dismissed=true').expect(200);
    expect(res.body.alerts.length).toBeGreaterThanOrEqual(3);
    expect(res.body.alerts.length).toBeLessThanOrEqual(10);
    expect(res.body.alerts.filter((a: any) => a.dismissed_at)).toHaveLength(1);
  });
});

describe('dashboard (goal 8)', () => {
  it('returns headline numbers, breakdowns and eight weeks of volume', async () => {
    const res = await manager.get('/api/dashboard?tz=Europe/London').expect(200);
    const d = res.body;
    expect(d.time_zone).toBe('Europe/London');
    expect(d.active_items).toBe(34); // 35 seeded, 1 archived
    expect(d.low_stock_items).toBeGreaterThanOrEqual(3);
    expect(d.movements_today).toBeGreaterThan(0);
    expect(d.items_moved_this_week).toBeGreaterThan(0);
    expect(d.by_category).toHaveLength(6);
    expect(d.by_location.map((l: any) => l.code).sort()).toEqual(['RT-CITY', 'RT-NORTH', 'SITE-HARBOUR', 'WH-MAIN']);
    expect(d.weekly).toHaveLength(8);
    expect(d.weekly.every((w: any) => /^\d{4}-\d{2}-\d{2}$/.test(w.week_start))).toBe(true);
    expect(d.weekly.slice(0, 7).every((w: any) => w.receipts > 0 && w.issues > 0)).toBe(true);
  });

  it('falls back to UTC for an unknown time zone', async () => {
    const res = await manager.get('/api/dashboard?tz=Not/AZone').expect(200);
    expect(res.body.time_zone).toBe('UTC');
  });

  it('agrees with the ledger: location totals sum to category totals', async () => {
    const d = (await manager.get('/api/dashboard').expect(200)).body;
    const sum = (rows: any[]) => rows.reduce((a, r) => a + r.units_on_hand, 0);
    expect(sum(d.by_location)).toBe(sum(d.by_category));
  });
});
