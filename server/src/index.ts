import { existsSync } from 'node:fs';
import { createApp } from './app.js';
import { createDbFromEnv } from './db/client.js';
import { prepareDatabase } from './db/setup.js';

// Local convenience only; in production the host provides real environment variables.
if (existsSync('.env')) process.loadEnvFile('.env');

// A long-running server (local development, or any host that runs `npm start`). On Vercel the entry point is
// api/index.js instead, which sets the database up lazily on the first request.
const db = await createDbFromEnv();
await prepareDatabase(db, true);

const port = Number(process.env.PORT ?? 3001);
const server = createApp(db).listen(port, () => console.log(`API listening on http://localhost:${port}`));

const shutdown = () => {
  server.close(() => db.close().finally(() => process.exit(0)));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
