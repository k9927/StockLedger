import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { AppError, parse, unauthorized } from '../lib/errors.js';
import { currentUser, requireAuth } from '../auth/middleware.js';
import { createSession, destroySession, SESSION_COOKIE, verifyCredentials } from '../auth/sessions.js';

const loginSchema = z.object({
  email: z.string().trim().min(1, 'Email is required'),
  password: z.string().min(1, 'Password is required'),
});

/** Crude in-memory brake on password guessing: 10 failures per IP per 15 minutes. */
const failures = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;

export function authRoutes(db: Db) {
  const r = Router();

  r.post('/login', async (req, res) => {
    const key = req.ip ?? 'unknown';
    const entry = failures.get(key);
    if (entry && entry.resetAt > Date.now() && entry.count >= MAX_FAILURES) {
      throw new AppError(429, 'too_many_attempts', 'Too many failed sign-in attempts. Try again in a few minutes.');
    }
    const { email, password } = parse(loginSchema, req.body);
    const user = await verifyCredentials(db, email, password);
    if (!user) {
      const fresh = !entry || entry.resetAt <= Date.now();
      failures.set(key, { count: fresh ? 1 : entry.count + 1, resetAt: fresh ? Date.now() + WINDOW_MS : entry.resetAt });
      throw unauthorized('Email or password is incorrect');
    }
    failures.delete(key);
    const { token, expiresAt } = await createSession(db, user.id);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax', // blocks the cookie on cross-site POSTs, which is our CSRF defence
      secure: process.env.NODE_ENV === 'production',
      expires: expiresAt,
      path: '/',
    });
    res.json({ user: await withLocations(db, user) });
  });

  r.post('/logout', async (req, res) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (typeof token === 'string') await destroySession(db, token);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.status(204).end();
  });

  r.get('/me', requireAuth, async (req, res) => {
    res.json({ user: await withLocations(db, currentUser(req)) });
  });

  return r;
}

/** The client needs to know where a staff member may act, to offer only those locations. */
async function withLocations(db: Db, user: { id: number; email: string; name: string; role: string }) {
  const { rows } = await db.query<{ location_id: number }>(
    'SELECT location_id FROM location_assignments WHERE user_id = $1 ORDER BY location_id',
    [user.id],
  );
  return { ...user, locationIds: rows.map((r) => r.location_id) };
}
