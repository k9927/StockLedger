import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { conflict, notFound, parse } from '../lib/errors.js';
import { requireManager } from '../auth/middleware.js';

const fields = z.object({
  code: z
    .string({ error: 'Code is required' })
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{1,19}$/, 'Code must be 2-20 letters, digits or dashes (e.g. WH-MAIN)'),
  name: z.string({ error: 'Name is required' }).trim().min(1, 'Name is required').max(100),
  description: z.string().trim().max(500).default(''),
});
const idParam = z.object({ id: z.coerce.number().int().positive() });

export function locationRoutes(db: Db) {
  const r = Router();

  r.get('/', async (_req, res) => {
    const { rows } = await db.query(
      `SELECT l.id, l.code, l.name, l.description,
              (SELECT coalesce(sum(on_hand), 0)::int FROM item_location_stock s WHERE s.location_id = l.id) AS units_on_hand,
              (SELECT count(*)::int FROM item_location_stock s WHERE s.location_id = l.id AND s.on_hand > 0) AS items_in_stock,
              coalesce(
                (SELECT json_agg(json_build_object('id', u.id, 'name', u.name) ORDER BY u.name)
                   FROM location_assignments a JOIN users u ON u.id = a.user_id
                  WHERE a.location_id = l.id), '[]'::json) AS staff
         FROM locations l ORDER BY l.name`,
    );
    res.json({ locations: rows });
  });

  r.post('/', requireManager, async (req, res) => {
    const f = parse(fields, req.body);
    await assertUnique(db, f.code, f.name);
    const { rows } = await db.query('INSERT INTO locations (code, name, description) VALUES ($1, $2, $3) RETURNING *', [
      f.code,
      f.name,
      f.description,
    ]);
    res.status(201).json(rows[0]);
  });

  r.patch('/:id', requireManager, async (req, res) => {
    const { id } = parse(idParam, req.params);
    const f = parse(fields, req.body);
    await assertUnique(db, f.code, f.name, id);
    const { rows } = await db.query('UPDATE locations SET code = $2, name = $3, description = $4 WHERE id = $1 RETURNING *', [
      id,
      f.code,
      f.name,
      f.description,
    ]);
    if (!rows[0]) throw notFound('Location');
    res.json(rows[0]);
  });

  return r;
}

async function assertUnique(db: Db, code: string, name: string, exceptId?: number) {
  const { rows } = await db.query<{ code: string; name: string }>(
    'SELECT code, name FROM locations WHERE (code = $1 OR lower(name) = lower($2)) AND id IS DISTINCT FROM $3',
    [code, name, exceptId ?? null],
  );
  if (rows.some((r) => r.code === code)) throw conflict(`Location code ${code} is already in use`);
  if (rows.length) throw conflict(`A location called "${name}" already exists`);
}
