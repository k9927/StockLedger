import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup(); // WIDGET: reorder level 10, no stock
});
afterAll(() => t.db.close());

const count = async () => (await t.manager.get('/api/alerts/count').expect(200)).body.count as number;
const alertSkus = async (includeDismissed = false) =>
  (await t.manager.get(`/api/alerts?include_dismissed=${includeDismissed}`).expect(200)).body.alerts.map((a: any) => a.sku);

describe('low-stock alerts (goal 10)', () => {
  it('alerts when the total across locations is at or below the reorder level', async () => {
    expect(await alertSkus()).toEqual(['WIDGET']); // 0 <= 10
    await t.move({ kind: 'receipt', location_id: t.ids.WH, quantity: 6 }).expect(201);
    await t.move({ kind: 'receipt', location_id: t.ids.STORE, quantity: 5 }).expect(201);
    expect(await alertSkus()).toEqual([]); // 11 > 10
    await t.move({ kind: 'issue', location_id: t.ids.STORE, quantity: 1 }).expect(201);
    expect(await alertSkus()).toEqual(['WIDGET']); // exactly 10 counts
    expect(await count()).toBe(1);
  });

  it('only managers can dismiss', async () => {
    await t.storeStaff.post(`/api/alerts/${t.ids.itemId}/dismiss`).expect(403);
  });

  it('a dismissed alert stays hidden while the item stays low', async () => {
    await t.manager.post(`/api/alerts/${t.ids.itemId}/dismiss`).expect(200);
    expect(await count()).toBe(0);
    expect(await alertSkus()).toEqual([]);
    expect(await alertSkus(true)).toEqual(['WIDGET']); // still visible as "dismissed" on request
    await t.move({ kind: 'issue', location_id: t.ids.WH, quantity: 3 }).expect(201); // lower still
    expect(await count()).toBe(0);
    await t.manager.post(`/api/alerts/${t.ids.itemId}/dismiss`).expect(409); // already dismissed
  });

  it('a transfer does not change the total, so it does not clear the dismissal', async () => {
    await t.move({ kind: 'transfer', location_id: t.ids.STORE, to_location_id: t.ids.WH, quantity: 2 }).expect(201);
    expect(await count()).toBe(0);
  });

  it('reappears after the item recovers above the reorder level and falls back again', async () => {
    await t.move({ kind: 'receipt', location_id: t.ids.WH, quantity: 10 }).expect(201); // 7 -> 17
    expect(await count()).toBe(0); // above the level: not low, nothing to show
    await t.move({ kind: 'issue', location_id: t.ids.WH, quantity: 7 }).expect(201); // 17 -> 10
    expect(await alertSkus()).toEqual(['WIDGET']);
    expect(await count()).toBe(1);
  });

  it('also reappears when recovery comes from a lowered reorder level being raised again', async () => {
    await t.manager.post(`/api/alerts/${t.ids.itemId}/dismiss`).expect(200);
    await t.manager.patch(`/api/items/${t.ids.itemId}`).send({ reorder_level: 5 }).expect(200); // 10 > 5: recovered
    await t.manager.patch(`/api/items/${t.ids.itemId}`).send({ reorder_level: 10 }).expect(200); // 10 <= 10: low again
    expect(await count()).toBe(1);
  });

  it('cannot dismiss an item that is not low, and ignores archived items', async () => {
    await t.move({ kind: 'receipt', location_id: t.ids.WH, quantity: 50 }).expect(201);
    await t.manager.post(`/api/alerts/${t.ids.itemId}/dismiss`).expect(409);
    await t.move({ kind: 'issue', location_id: t.ids.WH, quantity: 55 }).expect(201);
    expect(await count()).toBe(1);
    await t.manager.post(`/api/items/${t.ids.itemId}/archive`).expect(200);
    expect(await count()).toBe(0);
  });
});
