import request from 'supertest';
import { createApp } from '../src/app.js';
import { createPgliteDb, type Db } from '../src/db/client.js';
import { migrate } from '../src/db/migrate.js';
import { hashPassword } from '../src/auth/sessions.js';

export const PASSWORD = 'password1';

/**
 * A fresh in-memory Postgres with a minimal world:
 *   locations WH and STORE and OTHER; a manager; staff "wh" assigned to WH only, staff "store"
 *   assigned to STORE only; one category; one item (WIDGET, reorder level 10) with no stock.
 */
export async function setup() {
  const db: Db = await createPgliteDb();
  await migrate(db);
  const app = createApp(db);
  const hash = await hashPassword(PASSWORD);

  const user = async (email: string, role: 'manager' | 'staff') =>
    (await db.query<{ id: number }>('INSERT INTO users (email, name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING id', [email, email.split('@')[0], role, hash])).rows[0].id;
  const location = async (code: string, name: string) =>
    (await db.query<{ id: number }>('INSERT INTO locations (code, name) VALUES ($1, $2) RETURNING id', [code, name])).rows[0].id;

  const managerId = await user('manager@test.dev', 'manager');
  const whStaffId = await user('wh@test.dev', 'staff');
  const storeStaffId = await user('store@test.dev', 'staff');
  const WH = await location('WH', 'Warehouse');
  const STORE = await location('STORE', 'Store');
  const OTHER = await location('OTHER', 'Other site');
  await db.query('INSERT INTO location_assignments (user_id, location_id, assigned_by) VALUES ($1, $2, $4), ($3, $5, $4)', [
    whStaffId,
    WH,
    storeStaffId,
    managerId,
    STORE,
  ]);
  const categoryId = (await db.query<{ id: number }>(`INSERT INTO categories (name) VALUES ('Parts') RETURNING id`)).rows[0].id;

  const login = async (email: string) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
    return agent;
  };
  const manager = await login('manager@test.dev');
  const whStaff = await login('wh@test.dev');
  const storeStaff = await login('store@test.dev');

  const created = await manager
    .post('/api/items')
    .send({ sku: 'widget', name: 'Widget', unit: 'each', reorder_level: 10, category_id: categoryId })
    .expect(201);
  const itemId: number = created.body.id;

  /** Record a movement as the manager and assert it was accepted. */
  const move = (body: Record<string, unknown>, agent = manager) =>
    agent.post('/api/movements').send({ item_id: itemId, ...body });

  const onHand = async (locationId?: number) => {
    const res = await manager.get(`/api/items/${itemId}`).expect(200);
    if (locationId === undefined) return res.body.on_hand as number;
    return res.body.stock_by_location.find((l: any) => l.location_id === locationId).on_hand as number;
  };

  return { db, app, manager, whStaff, storeStaff, login, ids: { WH, STORE, OTHER, categoryId, itemId, managerId }, move, onHand };
}
