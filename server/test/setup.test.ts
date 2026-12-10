import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createPgliteDb, type Db } from '../src/db/client.js';
import { migrate } from '../src/db/migrate.js';
import { createLazyDb, prepareDatabase } from '../src/db/setup.js';
import { DEMO_PASSWORD } from '../src/db/seed.js';

describe('database setup', () => {
  it('is idempotent: a second run applies nothing and does not seed again', async () => {
    const db = await createPgliteDb();
    try {
      await prepareDatabase(db);
      const users = (await db.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
      expect(await migrate(db)).toEqual([]);
      await prepareDatabase(db);
      expect((await db.query('SELECT count(*)::int AS n FROM users')).rows[0].n).toBe(users);
    } finally {
      await db.close();
    }
  });

  it('lazy db (serverless entry): sets the database up on the first request, once', async () => {
    let opened = 0;
    const db = createLazyDb(async () => {
      opened++;
      return createPgliteDb();
    });
    try {
      expect(opened).toBe(0); // building the app touches nothing
      const agent = request.agent(createApp(db));
      await agent.get('/api/health').expect(200);
      await agent.post('/api/auth/login').send({ email: 'manager@example.com', password: DEMO_PASSWORD }).expect(200);
      // A CSV upload reaches Express with its body intact (the reason api/index.js exports the app itself).
      const res = await agent.post('/api/import/receipts').set('Content-Type', 'text/csv').send('sku,location,quantity\nPLB-VLV-15,WH-MAIN,5\n').expect(200);
      expect(res.body.imported).toBe(1);
      expect(opened).toBe(1);
    } finally {
      await db.close();
    }
  });

  it('lazy db: a failed setup is retried on the next request instead of sticking', async () => {
    let attempts = 0;
    const db = createLazyDb(async () => {
      if (++attempts === 1) throw new Error('database unreachable');
      return createPgliteDb();
    });
    try {
      const app = createApp(db);
      const failed = await request(app).get('/api/health').expect(503);
      expect(failed.body).toEqual({ ok: false, error: { code: 'database_unavailable', cause: 'unknown' } });
      await request(app).get('/api/health').expect(200);
      expect(attempts).toBe(2);
    } finally {
      await db.close();
    }
  });
});
