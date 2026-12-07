import { mkdirSync } from 'node:fs';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';

/**
 * The smallest database surface the app needs. Two implementations sit behind it:
 *   - node-postgres against a real Postgres (production, and anyone with DATABASE_URL set)
 *   - PGlite, Postgres compiled to WASM running in-process (local dev and the test suite)
 * Both speak the same SQL dialect, so every query, constraint and trigger is identical in both.
 */
export interface Queryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[]; rowCount: number }>;
  /** Run one or more statements without parameters (used by migrations). */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  /** Run fn inside BEGIN/COMMIT; any thrown error rolls the whole thing back. */
  tx<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

// node-postgres returns int8 and numeric as strings. Every count/sum in the app is cast to
// ::int in SQL, so this only guards against an uncast aggregate slipping through.
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

export function createPgDb(connectionString: string): Db {
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(connectionString);
  const pool = new pg.Pool({
    connectionString,
    max: Number(process.env.DATABASE_POOL_SIZE ?? 5),
    // Managed hosts (Neon, Supabase) require TLS; a local Postgres usually has none.
    ssl: local || process.env.DATABASE_SSL === 'disable' ? undefined : { rejectUnauthorized: process.env.DATABASE_SSL !== 'no-verify' },
  });

  const wrap = (c: pg.Pool | pg.PoolClient): Queryable => ({
    async query(sql, params) {
      const r = await c.query(sql, params as any[]);
      return { rows: r.rows, rowCount: r.rowCount ?? 0 };
    },
    async exec(sql) {
      await c.query(sql);
    },
  });

  return {
    ...wrap(pool),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(wrap(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

/** dataDir undefined = in-memory (tests). PGlite serialises queries, so it is single-user only. */
export async function createPgliteDb(dataDir?: string): Promise<Db> {
  const lite = await PGlite.create(dataDir);

  const wrap = (c: Pick<PGlite, 'query' | 'exec'>): Queryable => ({
    async query(sql, params) {
      const r = await c.query<any>(sql, params as any[]);
      // PGlite reports affectedRows = 0 for a SELECT, whereas node-postgres reports the number of
      // rows returned. Match node-postgres, which is what the code above this layer expects.
      return { rows: r.rows, rowCount: r.rows.length || (r.affectedRows ?? 0) };
    },
    async exec(sql) {
      await c.exec(sql);
    },
  });

  return {
    ...wrap(lite),
    tx: (fn) => lite.transaction((t) => fn(wrap(t))),
    close: () => lite.close(),
  };
}

export async function createDbFromEnv(): Promise<Db> {
  if (process.env.DATABASE_URL) return createPgDb(process.env.DATABASE_URL);
  const dir = process.env.PGLITE_DIR ?? './.data/pglite';
  console.log(`DATABASE_URL not set: using embedded PGlite database at ${dir}`);
  mkdirSync(dir, { recursive: true }); // PGlite creates the last folder but not its parents
  return createPgliteDb(dir);
}
