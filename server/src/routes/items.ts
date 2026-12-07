import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { parse } from '../lib/errors.js';
import { currentUser, requireManager } from '../auth/middleware.js';
import {
  addNote,
  createItem,
  getItem,
  getTimeline,
  itemFields,
  itemPatch,
  searchItems,
  searchParams,
  setArchived,
  updateItem,
} from '../services/items.js';
import { MOVEMENT_SELECT } from '../services/ledger.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const noteBody = z.object({ body: z.string({ error: 'Note text is required' }).trim().min(1, 'Note text is required').max(2000) });

export function itemRoutes(db: Db) {
  const r = Router();

  // Reads: any signed-in user. Staff can see all stock; they just cannot change it everywhere.
  r.get('/', async (req, res) => {
    res.json(await searchItems(db, parse(searchParams, req.query)));
  });

  r.get('/:id', async (req, res) => {
    res.json(await getItem(db, parse(idParam, req.params).id));
  });

  r.get('/:id/movements', async (req, res) => {
    const { id } = parse(idParam, req.params);
    await getItem(db, id); // 404 for an unknown item rather than an empty list
    const { rows } = await db.query(`${MOVEMENT_SELECT} WHERE m.item_id = $1 ORDER BY m.recorded_at, m.id`, [id]);
    res.json({ movements: rows });
  });

  r.get('/:id/timeline', async (req, res) => {
    const { id } = parse(idParam, req.params);
    await getItem(db, id);
    res.json({ events: await getTimeline(db, id) });
  });

  // Notes: anyone signed in may add one. Nobody may edit or delete one (there is no route, and
  // the item_events table rejects UPDATE/DELETE at the database level).
  r.post('/:id/notes', async (req, res) => {
    const { id } = parse(idParam, req.params);
    await addNote(db, currentUser(req), id, parse(noteBody, req.body).body);
    res.status(201).json({ events: await getTimeline(db, id) });
  });

  // Writes to item master data: managers only.
  r.post('/', requireManager, async (req, res) => {
    const id = await createItem(db, currentUser(req), parse(itemFields, req.body));
    res.status(201).json(await getItem(db, id));
  });

  r.patch('/:id', requireManager, async (req, res) => {
    const { id } = parse(idParam, req.params);
    const result = await updateItem(db, currentUser(req), id, parse(itemPatch, req.body));
    res.json({ ...(await getItem(db, id)), changed: result.changed });
  });

  r.post('/:id/archive', requireManager, async (req, res) => {
    const { id } = parse(idParam, req.params);
    await setArchived(db, currentUser(req), id, true);
    res.json(await getItem(db, id));
  });

  r.post('/:id/restore', requireManager, async (req, res) => {
    const { id } = parse(idParam, req.params);
    await setArchived(db, currentUser(req), id, false);
    res.json(await getItem(db, id));
  });

  return r;
}
