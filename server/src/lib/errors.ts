import type { ErrorRequestHandler } from 'express';
import { z } from 'zod';

/** An error that is safe to show to the user, with the HTTP status it maps to. */
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) => new AppError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Please sign in') => new AppError(401, 'unauthorized', message);
export const forbidden = (message = 'You do not have permission to do that') => new AppError(403, 'forbidden', message);
export const notFound = (what = 'Record') => new AppError(404, 'not_found', `${what} not found`);
export const conflict = (message: string, details?: unknown) => new AppError(409, 'conflict', message, details);

/** Parse with zod and turn failures into a 400 with one message per field. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.') || '_';
    fields[key] ??= issue.message;
  }
  const summary = Object.entries(fields)
    .map(([k, v]) => (k === '_' ? v : `${k}: ${v}`))
    .join('; ');
  throw new AppError(400, 'validation_failed', summary, { fields });
}

/** Postgres error codes we translate into user-facing errors instead of a 500. */
function fromPostgres(err: any): AppError | null {
  if (typeof err?.code !== 'string') return null;
  switch (err.code) {
    case '23505': // unique_violation
      return conflict('That value is already in use', { constraint: err.constraint });
    case '23503': // foreign_key_violation
      return conflict('That record is referenced elsewhere or refers to something that does not exist', { constraint: err.constraint });
    case '23514': // check_violation (includes our non-negative stock trigger)
      return badRequest(err.message);
    case 'P0001': // raise_exception from our append-only triggers
      return new AppError(409, 'immutable', err.message);
    default:
      return null;
  }
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const appErr = err instanceof AppError ? err : fromPostgres(err);
  if (appErr) {
    res.status(appErr.status).json({ error: { code: appErr.code, message: appErr.message, details: appErr.details } });
    return;
  }
  if (err?.type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'too_large', message: 'Upload is too large' } });
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'bad_json', message: 'Request body is not valid JSON' } });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: 'internal', message: 'Something went wrong on the server' } });
};
