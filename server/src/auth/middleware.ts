import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Db } from '../db/client.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { findSessionUser, SESSION_COOKIE, type User } from './sessions.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

/** Attaches req.user when the request carries a valid session cookie. Never rejects by itself. */
export function loadSession(db: Db): RequestHandler {
  return async (req, _res, next) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (typeof token === 'string' && token.length > 0) {
      req.user = (await findSessionUser(db, token)) ?? undefined;
    }
    next();
  };
}

export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  next();
};

/** Role checks live on the server; the UI hiding a button is a convenience, not the control. */
export const requireManager: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) return next(unauthorized());
  if (req.user.role !== 'manager') return next(forbidden('Only inventory managers can do that'));
  next();
};

/** For handlers behind requireAuth: the user is guaranteed to be there. */
export function currentUser(req: Request): User {
  if (!req.user) throw unauthorized();
  return req.user;
}
