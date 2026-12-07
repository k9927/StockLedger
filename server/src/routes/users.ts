import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { badRequest, conflict, notFound, parse } from '../lib/errors.js';
import { currentUser, requireManager } from '../auth/middleware.js';
import { hashPassword } from '../auth/sessions.js';

const newUser = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  name: z.string().trim().min(1, 'Name is required').max(100),
  role: z.enum(['manager', 'staff'], { error: 'Role must be manager or staff' }),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
});
const idParam = z.object({ id: z.coerce.number().int().positive() });
const assignment = z.object({ location_ids: z.array(z.coerce.number().int().positive()).max(500) });

export function userRoutes(db: Db) {
  const r = Router();
  r.use(requireManager); // user administration is manager-only, reads included

  r.get('/', async (_req, res) => {
    const { rows } = await db.query(
      `SELECT u.id, u.email, u.name, u.role, u.created_at,
              coalesce(array_agg(a.location_id ORDER BY a.location_id) FILTER (WHERE a.location_id IS NOT NULL), '{}') AS location_ids
         FROM users u LEFT JOIN location_assignments a ON a.user_id = u.id
        GROUP BY u.id ORDER BY u.role, lower(u.name)`,
    );
    res.json({ users: rows });
  });

  r.post('/', async (req, res) => {
    const u = parse(newUser, req.body);
    const { rowCount } = await db.query('SELECT 1 FROM users WHERE email = $1', [u.email]);
    if (rowCount > 0) throw conflict('A user with that email already exists');
    const { rows } = await db.query(
      'INSERT INTO users (email, name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING id, email, name, role, created_at',
      [u.email, u.name, u.role, await hashPassword(u.password)],
    );
    res.status(201).json({ ...rows[0], location_ids: [] });
  });

  /**
   * Replace a staff member's set of locations. Managers act everywhere, so assigning them would
   * mean nothing; it is refused rather than silently stored.
   */
  r.put('/:id/locations', async (req, res) => {
    const { id } = parse(idParam, req.params);
    const { location_ids } = parse(assignment, req.body);
    const wanted = [...new Set(location_ids)];
    const actor = currentUser(req);

    await db.tx(async (tx) => {
      const { rows } = await tx.query<{ role: string }>('SELECT role FROM users WHERE id = $1 FOR UPDATE', [id]);
      if (!rows[0]) throw notFound('User');
      if (rows[0].role !== 'staff') throw badRequest('Only staff are assigned to locations; managers can act at every location');
      if (wanted.length) {
        const { rows: found } = await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM locations WHERE id = ANY($1::int[])', [wanted]);
        if (found[0].n !== wanted.length) throw badRequest('One or more locations do not exist');
      }
      await tx.query('DELETE FROM location_assignments WHERE user_id = $1 AND NOT (location_id = ANY($2::int[]))', [id, wanted]);
      await tx.query(
        `INSERT INTO location_assignments (user_id, location_id, assigned_by)
         SELECT $1, unnest($2::int[]), $3
         ON CONFLICT (user_id, location_id) DO NOTHING`,
        [id, wanted, actor.id],
      );
    });
    res.json({ id, location_ids: wanted.sort((a, b) => a - b) });
  });

  return r;
}
