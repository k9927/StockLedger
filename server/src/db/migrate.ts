import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { Db, Queryable } from './client.js';

// server/src/db -> server/migrations, and server/dist/db -> server/migrations: same depth.
const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations', import.meta.url));

/**
 * Serialises database setup (migrations and the demo seed) across processes. Serverless hosts can cold-start
 * several instances against an empty database at once; each takes this lock inside its transaction and re-checks
 * before doing anything. A transaction-level lock, so it also works through a transaction-mode connection pooler.
 */
export const SETUP_LOCK_KEY = 72_810_461;

export async function lockSetup(tx: Queryable): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock($1)', [SETUP_LOCK_KEY]);
}

/**
 * Applies every *.sql file in server/migrations that has not been applied yet, in filename order,
 * each in its own transaction. Deliberately tiny: forward-only, no down migrations.
 */
export async function migrate(db: Db, log = false): Promise<string[]> {
  await db.tx(async (tx) => {
    await lockSetup(tx);
    await tx.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
  });
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    const ran = await db.tx(async (tx) => {
      await lockSetup(tx);
      // Another process may have applied it while this one waited for the lock.
      if ((await tx.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file])).rowCount > 0) return false;
      await tx.exec(sql);
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      return true;
    });
    if (!ran) continue;
    if (log) console.log(`migrated ${file}`);
    applied.push(file);
  }
  return applied;
}
