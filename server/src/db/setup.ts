import { createDbFromEnv, type Db } from './client.js';
import { migrate } from './migrate.js';
import { seedIfEmpty } from './seed.js';

/**
 * Brings a database up to date: applies pending migrations, then loads the demo data if there are no users yet
 * (unless SEED_ON_EMPTY=false). Free hosts give no shell for one-off commands, so this runs on every start;
 * on a database that is already set up it costs a few quick queries. Safe to run from several processes at once.
 */
export async function prepareDatabase(db: Db, log = false): Promise<void> {
  await migrate(db, log);
  if (process.env.SEED_ON_EMPTY === 'false') return;
  if ((await seedIfEmpty(db)) && log) console.log('Seeded demo data into an empty database');
}

/**
 * A Db that opens the connection and runs prepareDatabase on first use, for serverless hosts where there is no
 * startup step to await: the Express app can be built synchronously, and the first query of a cold start waits
 * for setup. If setup fails (say the database is unreachable), the next query tries again from scratch rather
 * than leaving the instance permanently broken.
 */
export function createLazyDb(open: () => Promise<Db> = createDbFromEnv): Db {
  let ready: Promise<Db> | undefined;
  const get = () =>
    (ready ??= (async () => {
      const db = await open();
      try {
        await prepareDatabase(db, true);
        return db;
      } catch (err) {
        await db.close().catch(() => {});
        throw err;
      }
    })().catch((err) => {
      ready = undefined;
      throw err;
    }));

  return {
    query: async (sql, params) => (await get()).query(sql, params),
    exec: async (sql) => (await get()).exec(sql),
    tx: async (fn) => (await get()).tx(fn),
    close: async () => {
      const db = await ready?.catch(() => undefined);
      ready = undefined;
      await db?.close();
    },
  };
}
