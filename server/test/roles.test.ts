import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup();
  await t.move({ kind: 'receipt', location_id: t.ids.WH, quantity: 100 }).expect(201);
});
afterAll(() => t.db.close());

describe('accounts and roles (goal 1)', () => {
  it('rejects a wrong password and unauthenticated API calls', async () => {
    await request(t.app).post('/api/auth/login').send({ email: 'manager@test.dev', password: 'nope' }).expect(401);
    await request(t.app).get('/api/items').expect(401);
  });

  it('logs out by destroying the server-side session', async () => {
    const agent = await t.login('store@test.dev');
    await agent.get('/api/auth/me').expect(200);
    await agent.post('/api/auth/logout').expect(204);
    await agent.get('/api/auth/me').expect(401);
  });

  it('reports the locations a staff member is assigned to', async () => {
    const me = await t.whStaff.get('/api/auth/me').expect(200);
    expect(me.body.user).toMatchObject({ role: 'staff', locationIds: [t.ids.WH] });
  });

  it('stops staff creating items, categories, locations or editing items (server-side)', async () => {
    await t.whStaff.post('/api/items').send({ sku: 'X1', name: 'x', unit: 'each', reorder_level: 1, category_id: t.ids.categoryId }).expect(403);
    await t.whStaff.patch(`/api/items/${t.ids.itemId}`).send({ reorder_level: 1 }).expect(403);
    await t.whStaff.post(`/api/items/${t.ids.itemId}/archive`).expect(403);
    await t.whStaff.post('/api/categories').send({ name: 'Nope' }).expect(403);
    await t.whStaff.post('/api/locations').send({ code: 'NOPE', name: 'Nope' }).expect(403);
    await t.whStaff.put(`/api/users/1/locations`).send({ location_ids: [] }).expect(403);
  });

  it('stops staff recording adjustments, even at their own location', async () => {
    const res = await t.move({ kind: 'adjustment', location_id: t.ids.WH, quantity: 1, reason: 'found one' }, t.whStaff).expect(403);
    expect(res.body.error.message).toMatch(/managers/);
  });
});

describe('location assignment (goal 5)', () => {
  it('lets staff record receipts, issues and transfers at their assigned location', async () => {
    await t.move({ kind: 'receipt', location_id: t.ids.WH, quantity: 10 }, t.whStaff).expect(201);
    await t.move({ kind: 'issue', location_id: t.ids.WH, quantity: 5 }, t.whStaff).expect(201);
    await t.move({ kind: 'transfer', location_id: t.ids.WH, to_location_id: t.ids.STORE, quantity: 20 }, t.whStaff).expect(201);
  });

  it('refuses staff movements at a location they are not assigned to', async () => {
    const res = await t.move({ kind: 'receipt', location_id: t.ids.STORE, quantity: 1 }, t.whStaff).expect(403);
    expect(res.body.error.message).toMatch(/not assigned to Store/);
    await t.move({ kind: 'issue', location_id: t.ids.WH, quantity: 1 }, t.storeStaff).expect(403);
  });

  it('refuses a staff transfer out of a location they are not assigned to', async () => {
    // store staff may not pull stock out of the warehouse...
    await t.move({ kind: 'transfer', location_id: t.ids.WH, to_location_id: t.ids.STORE, quantity: 1 }, t.storeStaff).expect(403);
    // ...but may send stock from their own store anywhere.
    await t.move({ kind: 'transfer', location_id: t.ids.STORE, to_location_id: t.ids.OTHER, quantity: 1 }, t.storeStaff).expect(201);
  });

  it('lets managers act at every location', async () => {
    await t.move({ kind: 'receipt', location_id: t.ids.OTHER, quantity: 3 }).expect(201);
  });

  it('applies a manager changing assignments immediately (many-to-many)', async () => {
    const users = await t.manager.get('/api/users').expect(200);
    const whStaff = users.body.users.find((u: any) => u.email === 'wh@test.dev');
    await t.manager.put(`/api/users/${whStaff.id}/locations`).send({ location_ids: [t.ids.WH, t.ids.OTHER] }).expect(200);
    await t.move({ kind: 'receipt', location_id: t.ids.OTHER, quantity: 2 }, t.whStaff).expect(201);

    const locations = await t.manager.get('/api/locations').expect(200);
    const other = locations.body.locations.find((l: any) => l.id === t.ids.OTHER);
    expect(other.staff.map((s: any) => s.name)).toEqual(['wh']);

    await t.manager.put(`/api/users/${whStaff.id}/locations`).send({ location_ids: [t.ids.OTHER] }).expect(200);
    await t.move({ kind: 'receipt', location_id: t.ids.WH, quantity: 1 }, t.whStaff).expect(403);
  });

  it('does not let a manager be "assigned" (they already act everywhere)', async () => {
    await t.manager.put(`/api/users/${t.ids.managerId}/locations`).send({ location_ids: [t.ids.WH] }).expect(400);
  });
});
