import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { parse } from '../lib/errors.js';
import { currentUser } from '../auth/middleware.js';
import { MOVEMENT_SELECT, movementInput, recordMovement } from '../services/ledger.js';

const optionalId = z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional());
const listParams = z.object({
  location_id: optionalId,
  kind: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['receipt', 'issue', 'transfer', 'adjustment']).optional()),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(100).default(50),
});

export function movementRoutes(db: Db) {
  const r = Router();

  /** The ledger across all items, newest first. There is no PUT/PATCH/DELETE: it is append-only. */
  r.get('/', async (req, res) => {
    const p = parse(listParams, req.query);
    const params: unknown[] = [];
    const where: string[] = [];
    if (p.location_id) {
      params.push(p.location_id);
      where.push(`(m.location_id = $${params.length} OR m.to_location_id = $${params.length})`);
    }
    if (p.kind) {
      params.push(p.kind);
      where.push(`m.kind = $${params.length}`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const { rows: count } = await db.query<{ total: number }>(`SELECT count(*)::int AS total FROM stock_movements m ${whereSql}`, params);
    params.push(p.page_size, (p.page - 1) * p.page_size);
    const { rows } = await db.query(
      `${MOVEMENT_SELECT} ${whereSql} ORDER BY m.recorded_at DESC, m.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    res.json({ movements: rows, total: count[0].total, page: p.page, page_size: p.page_size });
  });

  r.post('/', async (req, res) => {
    const movement = await recordMovement(db, currentUser(req), parse(movementInput, req.body));
    res.status(201).json(movement);
  });

  return r;
}
