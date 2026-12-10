import express from 'express';
import cookieParser from 'cookie-parser';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { Db } from './db/client.js';
import { errorHandler, notFound } from './lib/errors.js';
import { loadSession, requireAuth } from './auth/middleware.js';
import { authRoutes } from './routes/auth.js';
import { categoryRoutes } from './routes/categories.js';
import { locationRoutes } from './routes/locations.js';
import { userRoutes } from './routes/users.js';
import { itemRoutes } from './routes/items.js';
import { movementRoutes } from './routes/movements.js';
import { alertRoutes } from './routes/alerts.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { importExportRoutes } from './routes/import-export.js';

// The built React app, served by the same process so the API and UI share one origin.
const CLIENT_DIST = fileURLToPath(new URL('../../client/dist', import.meta.url));

export function createApp(db: Db) {
  const app = express();
  app.set('trust proxy', 1); // behind the host's proxy: req.ip (login rate limit) needs the real client address
  app.disable('x-powered-by');

  app.use(express.json({ limit: '1mb' }));
  app.use(express.text({ type: ['text/csv', 'text/plain'], limit: '5mb' }));
  app.use(cookieParser());
  app.use(loadSession(db));

  const api = express.Router();
  api.get('/health', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ ok: true });
  });
  api.use('/auth', authRoutes(db));
  api.use(requireAuth); // everything below needs a signed-in user
  api.use('/categories', categoryRoutes(db));
  api.use('/locations', locationRoutes(db));
  api.use('/users', userRoutes(db));
  api.use('/items', itemRoutes(db));
  api.use('/movements', movementRoutes(db));
  api.use('/alerts', alertRoutes(db));
  api.use('/dashboard', dashboardRoutes(db));
  api.use('/', importExportRoutes(db));
  api.use((_req, _res, next) => next(notFound('API route')));
  app.use('/api', api);

  if (existsSync(CLIENT_DIST)) {
    app.use(express.static(CLIENT_DIST, { index: false, maxAge: '1h' }));
    // Client-side routing: any non-API GET gets the SPA shell.
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(CLIENT_DIST, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}
