import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { parse } from '../lib/errors.js';
import { currentUser, requireManager } from '../auth/middleware.js';
import { countActiveAlerts, dismissAlert, listAlerts } from '../services/alerts.js';

const itemParam = z.object({ itemId: z.coerce.number().int().positive() });

export function alertRoutes(db: Db) {
  const r = Router();

  r.get('/', async (req, res) => {
    const includeDismissed = req.query.include_dismissed === 'true';
    res.json({ alerts: await listAlerts(db, includeDismissed), active_count: await countActiveAlerts(db) });
  });

  r.get('/count', async (_req, res) => {
    res.json({ count: await countActiveAlerts(db) });
  });

  r.post('/:itemId/dismiss', requireManager, async (req, res) => {
    await dismissAlert(db, currentUser(req), parse(itemParam, req.params).itemId);
    res.json({ count: await countActiveAlerts(db) });
  });

  return r;
}
