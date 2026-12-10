// Vercel serverless entry point. vercel.json rewrites every /api/* request here; everything else is the
// static React build. `npm run vercel-build` compiles server/ to server/dist before Vercel bundles this file.
//
// The default export is the Express app itself, not a (req, res) wrapper. Vercel's runtime then hands the
// untouched request to Express; for a plain handler it would pre-read the body with its own parsers, which
// leave a text/csv upload (CSV import) with no body. The app is built synchronously, so the database is
// connected, migrated and (if empty) seeded on the first query of each cold start instead of up front.
import { createApp } from '../server/dist/app.js';
import { createLazyDb } from '../server/dist/db/setup.js';

export default createApp(createLazyDb());
