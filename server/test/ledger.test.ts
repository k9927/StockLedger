import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup();
});
afterAll(() => t.db.close());

describe('stock ledger (goals 3 and 4)', () => {
  it('derives on-hand from receipts and issues, per location and in total', async () => {
    await t.move({ kind: 'receipt', location_id: t.ids.WH, quantity: 50 }).expect(201);
    await t.move({ kind: 'receipt', location_id: t.ids.STORE, quantity: 5 }).expect(201);
    await t.move({ kind: 'issue', location_id: t.ids.WH, quantity: 8 }).expect(201);
    expect(await t.onHand(t.ids.WH)).toBe(42);
    expect(await t.onHand(t.ids.STORE)).toBe(5);
    expect(await t.onHand()).toBe(47);
  });

  it('moves stock with a transfer as one movement with both locations', async () => {
    const res = await t.move({ kind: 'transfer', location_id: t.ids.WH, to_location_id: t.ids.STORE, quantity: 12 }).expect(201);
    expect(res.body).toMatchObject({ kind: 'transfer', location_name: 'Warehouse', to_location_name: 'Store', quantity: 12 });
    expect(await t.onHand(t.ids.WH)).toBe(30);
    expect(await t.onHand(t.ids.STORE)).toBe(17);
    expect(await t.onHand()).toBe(47); // a transfer never changes the total
  });

  it('refuses a transfer that would drive the source negative, and records nothing', async () => {
    const before = await t.db.query('SELECT count(*)::int AS n FROM stock_movements');
    const res = await t.move({ kind: 'transfer', location_id: t.ids.STORE, to_location_id: t.ids.OTHER, quantity: 18 }).expect(409);
    expect(res.body.error.code).toBe('insufficient_stock');
    expect(res.body.error.details).toMatchObject({ available: 17, requested: 18 });
    const after = await t.db.query('SELECT count(*)::int AS n FROM stock_movements');
    expect(after.rows[0].n).toBe(before.rows[0].n);
    expect(await t.onHand(t.ids.STORE)).toBe(17);
    expect(await t.onHand(t.ids.OTHER)).toBe(0);
  });

  it('refuses an issue or negative adjustment larger than what is there', async () => {
    await t.move({ kind: 'issue', location_id: t.ids.OTHER, quantity: 1 }).expect(409);
    await t.move({ kind: 'adjustment', location_id: t.ids.STORE, quantity: -18, reason: 'count' }).expect(409);
  });

  it('rejects a transfer to the same location or without a destination', async () => {
    await t.move({ kind: 'transfer', location_id: t.ids.WH, to_location_id: t.ids.WH, quantity: 1 }).expect(400);
    const res = await t.move({ kind: 'transfer', location_id: t.ids.WH, quantity: 1 }).expect(400);
    expect(res.body.error.message).toMatch(/destination/);
  });

  it('rejects an adjustment without a reason, and accepts one with', async () => {
    const missing = await t.move({ kind: 'adjustment', location_id: t.ids.WH, quantity: -2 }).expect(400);
    expect(missing.body.error.message).toMatch(/reason/);
    await t.move({ kind: 'adjustment', location_id: t.ids.WH, quantity: -2, reason: '   ' }).expect(400);
    const ok = await t.move({ kind: 'adjustment', location_id: t.ids.WH, quantity: -2, reason: 'Damaged in handling' }).expect(201);
    expect(ok.body.reason).toBe('Damaged in handling');
    expect(await t.onHand(t.ids.WH)).toBe(28);
  });

  it('rejects zero, negative and fractional quantities', async () => {
    await t.move({ kind: 'receipt', location_id: t.ids.WH, quantity: 0 }).expect(400);
    await t.move({ kind: 'receipt', location_id: t.ids.WH, quantity: -5 }).expect(400);
    await t.move({ kind: 'receipt', location_id: t.ids.WH, quantity: 1.5 }).expect(400);
  });

  it('returns the full movement history in order', async () => {
    const res = await t.manager.get(`/api/items/${t.ids.itemId}/movements`).expect(200);
    const kinds = res.body.movements.map((m: any) => m.kind);
    expect(kinds).toEqual(['receipt', 'receipt', 'issue', 'transfer', 'adjustment']);
    expect(res.body.movements.every((m: any) => m.recorded_by_name === 'manager')).toBe(true);
  });

  it('has no API to change or delete a movement', async () => {
    const { rows } = await t.db.query('SELECT id FROM stock_movements LIMIT 1');
    await t.manager.patch(`/api/movements/${rows[0].id}`).send({ quantity: 1 }).expect(404);
    await t.manager.delete(`/api/movements/${rows[0].id}`).expect(404);
  });

  it('refuses UPDATE, DELETE and TRUNCATE on the ledger at the database level', async () => {
    await expect(t.db.query('UPDATE stock_movements SET quantity = 999')).rejects.toThrow(/append-only/);
    await expect(t.db.query('DELETE FROM stock_movements')).rejects.toThrow(/append-only/);
    await expect(t.db.query('TRUNCATE stock_movements')).rejects.toThrow(/append-only/);
  });

  it('refuses a raw INSERT that would make a location negative (database backstop)', async () => {
    await expect(
      t.db.query(`INSERT INTO stock_movements (item_id, kind, quantity, location_id, recorded_by) VALUES ($1, 'issue', 1000, $2, $3)`, [
        t.ids.itemId,
        t.ids.WH,
        t.ids.managerId,
      ]),
    ).rejects.toThrow(/negative|on hand/);
  });

  it('blocks movements against an archived item but keeps its history', async () => {
    await t.manager.post(`/api/items/${t.ids.itemId}/archive`).expect(200);
    const res = await t.move({ kind: 'receipt', location_id: t.ids.WH, quantity: 1 }).expect(409);
    expect(res.body.error.message).toMatch(/archived/);
    const history = await t.manager.get(`/api/items/${t.ids.itemId}/movements`).expect(200);
    expect(history.body.movements).toHaveLength(5);
    await t.manager.post(`/api/items/${t.ids.itemId}/restore`).expect(200);
    await t.move({ kind: 'receipt', location_id: t.ids.WH, quantity: 1 }).expect(201);
  });
});
