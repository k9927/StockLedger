import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
let toolsId: number;

beforeAll(async () => {
  t = await setup();
  toolsId = (await t.manager.post('/api/categories').send({ name: 'Tools' }).expect(201)).body.id;
  // 30 more items so pagination has something to page through.
  for (let n = 1; n <= 30; n++) {
    await t.manager
      .post('/api/items')
      .send({
        sku: `T-${String(n).padStart(3, '0')}`,
        name: n % 3 === 0 ? `Hammer ${n}` : `Spanner ${n}`,
        unit: 'each',
        reorder_level: n,
        category_id: n % 2 ? toolsId : t.ids.categoryId,
      })
      .expect(201);
  }
});
afterAll(() => t.db.close());

describe('items (goal 2)', () => {
  it('normalises SKUs and refuses duplicates', async () => {
    const res = await t.manager.get(`/api/items/${t.ids.itemId}`).expect(200);
    expect(res.body.sku).toBe('WIDGET');
    const dup = await t.manager
      .post('/api/items')
      .send({ sku: ' widget ', name: 'Again', unit: 'each', reorder_level: 1, category_id: t.ids.categoryId })
      .expect(409);
    expect(dup.body.error.message).toMatch(/already used/);
  });

  it('validates required fields with readable messages', async () => {
    const res = await t.manager.post('/api/items').send({ sku: 'bad sku!', unit: '', reorder_level: -1 }).expect(400);
    expect(res.body.error.details.fields).toMatchObject({
      sku: expect.stringMatching(/letters, digits/),
      name: expect.any(String),
      unit: expect.any(String),
      reorder_level: expect.stringMatching(/negative/),
      category_id: expect.any(String),
    });
  });

  it('refuses a category that does not exist', async () => {
    await t.manager.post('/api/items').send({ sku: 'NOCAT', name: 'x', unit: 'each', reorder_level: 0, category_id: 9999 }).expect(400);
  });

  it('will not delete a category that items use', async () => {
    await t.manager.delete(`/api/categories/${toolsId}`).expect(409);
  });

  it('hides archived items from the default list and shows them on request', async () => {
    await t.manager.post(`/api/items/${t.ids.itemId}/archive`).expect(200);
    const active = await t.manager.get('/api/items?q=widget').expect(200);
    expect(active.body.total).toBe(0);
    const archived = await t.manager.get('/api/items?q=widget&status=archived').expect(200);
    expect(archived.body.total).toBe(1);
    await t.manager.post(`/api/items/${t.ids.itemId}/restore`).expect(200);
  });
});

describe('item timeline (goal 9)', () => {
  it('records creation, each field change with old/new values and actor, and notes, in order', async () => {
    await t.manager.patch(`/api/items/${t.ids.itemId}`).send({ name: 'Widget Pro', reorder_level: 12, category_id: toolsId }).expect(200);
    await t.storeStaff.post(`/api/items/${t.ids.itemId}/notes`).send({ body: 'Customers love these' }).expect(201);
    // An "edit" that changes nothing writes nothing.
    const noop = await t.manager.patch(`/api/items/${t.ids.itemId}`).send({ name: 'Widget Pro' }).expect(200);
    expect(noop.body.changed).toEqual([]);

    const res = await t.manager.get(`/api/items/${t.ids.itemId}/timeline`).expect(200);
    const events = res.body.events.map((e: any) => [e.kind, e.field, e.old_value, e.new_value, e.body, e.actor_name]);
    expect(events).toEqual([
      ['created', null, null, null, null, 'manager'],
      ['archived', null, null, null, null, 'manager'],
      ['restored', null, null, null, null, 'manager'],
      ['updated', 'name', 'Widget', 'Widget Pro', null, 'manager'],
      ['updated', 'reorder_level', '10', '12', null, 'manager'],
      ['updated', 'category', 'Parts', 'Tools', null, 'manager'],
      ['note', null, null, null, 'Customers love these', 'store'],
    ]);
  });

  it('keeps the category name as it was, even after the category is renamed', async () => {
    await t.manager.patch(`/api/categories/${t.ids.categoryId}`).send({ name: 'Spare parts' }).expect(200);
    const res = await t.manager.get(`/api/items/${t.ids.itemId}/timeline`).expect(200);
    expect(res.body.events.find((e: any) => e.field === 'category').old_value).toBe('Parts');
  });

  it('cannot be edited or deleted, by anyone, at the database level', async () => {
    await expect(t.db.query(`UPDATE item_events SET body = 'rewritten' WHERE kind = 'note'`)).rejects.toThrow(/append-only/);
    await expect(t.db.query('DELETE FROM item_events')).rejects.toThrow(/append-only/);
  });

  it('rejects an empty note', async () => {
    await t.storeStaff.post(`/api/items/${t.ids.itemId}/notes`).send({ body: '   ' }).expect(400);
  });
});

describe('finding items (goal 6)', () => {
  it('paginates on the server and reports the total number of matches', async () => {
    const p1 = await t.manager.get('/api/items?page_size=10&page=1&sort=name').expect(200);
    const p4 = await t.manager.get('/api/items?page_size=10&page=4&sort=name').expect(200);
    expect(p1.body.total).toBe(31);
    expect(p1.body.items).toHaveLength(10);
    expect(p4.body.items).toHaveLength(1);
  });

  it('searches name and SKU, case-insensitively, and treats % and _ literally', async () => {
    expect((await t.manager.get('/api/items?q=hammer').expect(200)).body.total).toBe(10);
    expect((await t.manager.get('/api/items?q=t-00').expect(200)).body.total).toBe(9);
    expect((await t.manager.get('/api/items?q=%25').expect(200)).body.total).toBe(0);
  });

  it('filters by category and combines filters', async () => {
    expect((await t.manager.get(`/api/items?category_id=${toolsId}`).expect(200)).body.total).toBe(16); // 15 odd + widget
    expect((await t.manager.get(`/api/items?category_id=${toolsId}&q=hammer`).expect(200)).body.total).toBe(5);
  });

  it('filters by location and at-or-below reorder level, and sorts by on-hand', async () => {
    const item = async (sku: string) => (await t.manager.get(`/api/items?q=${sku}`)).body.items[0];
    const t5 = await item('T-005');
    const t20 = await item('T-020');
    await t.move({ item_id: t5.id, kind: 'receipt', location_id: t.ids.STORE, quantity: 100 }).expect(201);
    await t.move({ item_id: t20.id, kind: 'receipt', location_id: t.ids.STORE, quantity: 20 }).expect(201); // == reorder level

    const atStore = await t.manager.get(`/api/items?location_id=${t.ids.STORE}&sort=on_hand&dir=desc`).expect(200);
    expect(atStore.body.items.map((i: any) => [i.sku, i.location_on_hand])).toEqual([
      ['T-005', 100],
      ['T-020', 20],
    ]);

    const low = await t.manager.get('/api/items?low=true&page_size=100').expect(200);
    const lowSkus = low.body.items.map((i: any) => i.sku);
    expect(lowSkus).toContain('T-020'); // at the reorder level counts as low
    expect(lowSkus).not.toContain('T-005');
    expect(low.body.total).toBe(30);
  });

  it('rejects unknown sort fields instead of interpolating them into SQL', async () => {
    await t.manager.get('/api/items?sort=name;DROP TABLE items').expect(400);
  });
});
