// `npm run db:setup`: apply migrations and, if the database has no users, load the demo data, then exit.
// Uses DATABASE_URL from the environment or .env (the embedded PGlite database when it is unset).
// Optional for deployment, which does the same on its first request; useful to set a database up ahead of time.
import { existsSync } from 'node:fs';
import { createDbFromEnv } from './client.js';
import { prepareDatabase } from './setup.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const db = await createDbFromEnv();
try {
  await prepareDatabase(db, true);
  console.log('Database is set up.');
} finally {
  await db.close();
}
