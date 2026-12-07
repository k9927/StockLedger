import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { conflict, notFound, parse } from '../lib/errors.js';
import { requireManager } from '../auth/middleware.js';

const body = z.object({ name: z.string({ error: 'Name is required' }).trim().min(1, 'Name is required').max(60) });
const idParam = z.object({ id: z.coerce.number().int().positive() });

export function categoryRoutes(db: Db) {
  const r = Router();

  r.get('/', async (_req, res) => {
    const { rows } = await db.query(
      `SELECT c.id, c.name, count(i.id)::int AS item_count
         FROM categories c LEFT JOIN items i ON i.category_id = c.id
        GROUP BY c.id ORDER BY lower(c.name)`,
    );
    res.json({ categories: rows });
  });

  r.post('/', requireManager, async (req, res) => {
    const { name } = parse(body, req.body);
    await assertNameFree(db, name);
    const { rows } = await db.query('INSERT INTO categories (name) VALUES ($1) RETURNING id, name', [name]);
    res.status(201).json(rows[0]);
  });

  // Renaming is safe: items point at the category id, and the timeline stores names as they were.
  r.patch('/:id', requireManager, async (req, res) => {
    const { id } = parse(idParam, req.params);
    const { name } = parse(body, req.body);
    await assertNameFree(db, name, id);
    const { rows } = await db.query('UPDATE categories SET name = $2 WHERE id = $1 RETURNING id, name', [id, name]);
    if (!rows[0]) throw notFound('Category');
    res.json(rows[0]);
  });

  // Only an unused category can be deleted; the foreign key (ON DELETE RESTRICT) backs this up.
  r.delete('/:id', requireManager, async (req, res) => {
    const { id } = parse(idParam, req.params);
    const { rows } = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM items WHERE category_id = $1', [id]);
    if (rows[0].n > 0) throw conflict(`This category is used by ${rows[0].n} item(s); move them to another category first`);
    const { rowCount } = await db.query('DELETE FROM categories WHERE id = $1', [id]);
    if (rowCount === 0) throw notFound('Category');
    res.status(204).end();
  });

  return r;
}

async function assertNameFree(db: Db, name: string, exceptId?: number) {
  const { rowCount } = await db.query('SELECT 1 FROM categories WHERE lower(name) = lower($1) AND id IS DISTINCT FROM $2', [
    name,
    exceptId ?? null,
  ]);
  if (rowCount > 0) throw conflict(`A category called "${name}" already exists`);
}
