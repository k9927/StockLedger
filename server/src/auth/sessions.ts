import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Queryable } from '../db/client.js';

export type Role = 'manager' | 'staff';
export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
}

export const SESSION_COOKIE = 'sid';
export const SESSION_TTL_DAYS = 7;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export const hashPassword = (password: string) => bcrypt.hash(password, 10);

// Compared against when the email is unknown, so a wrong email and a wrong password take the same
// time and the login endpoint does not reveal which accounts exist.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

export async function verifyCredentials(q: Queryable, email: string, password: string): Promise<User | null> {
  const { rows } = await q.query<User & { password_hash: string }>(
    'SELECT id, email, name, role, password_hash FROM users WHERE email = $1',
    [email.trim().toLowerCase()],
  );
  const row = rows[0];
  const ok = await bcrypt.compare(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || !ok) return null;
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

export async function createSession(q: Queryable, userId: number): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 3600 * 1000);
  await q.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [sha256(token), userId, expiresAt]);
  return { token, expiresAt };
}

export async function findSessionUser(q: Queryable, token: string): Promise<User | null> {
  const { rows } = await q.query<User>(
    `SELECT u.id, u.email, u.name, u.role
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token)],
  );
  return rows[0] ?? null;
}

export async function destroySession(q: Queryable, token: string): Promise<void> {
  await q.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
}
