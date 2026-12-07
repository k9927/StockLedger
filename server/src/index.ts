import { createApp } from './app.js';
import { createDbFromEnv } from './db/client.js';
import { migrate } from './db/migrate.js';
import { seedIfEmpty } from './db/seed.js';

const db = await createDbFromEnv();
await migrate(db, true);

// Free hosts give no shell to run a one-off seed command, so the demo data is loaded on boot
// when the database has no users yet. Never overwrites existing data.
if (process.env.SEED_ON_EMPTY !== 'false') {
  if (await seedIfEmpty(db)) console.log('Seeded demo data into an empty database');
}

const port = Number(process.env.PORT ?? 3001);
const server = createApp(db).listen(port, () => console.log(`API listening on http://localhost:${port}`));

const shutdown = () => {
  server.close(() => db.close().finally(() => process.exit(0)));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
