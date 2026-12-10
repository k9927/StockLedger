# AI prompts

This project was built with heavy AI assistance: Claude Code (Anthropic's coding agent,
running the Claude Opus model) on Windows, in a single session on 7 December 2026. This file
records what was actually asked and what actually went wrong, in order.

## 1. Building the whole assignment

### Prompt

The only prompt, verbatim, sent with a screenshot of the ZIP's contents list (README,
SUBMISSION, the five `docs/` templates, `.gitignore`):

> complete this assignment given to me

There was no further steering during the build. The agent read `README.md` and the
templates and made the stack and design choices itself. Those choices are recorded in
`decisions.md`.

### What I got

An agent session that worked in this order, committing as it went (see `git log`):

1. Read the brief and wrote `docs/plan.md` with estimates *before* any code.
2. Set up the server skeleton: the database interface, migrations runner, and session login.
3. Wrote the schema and ledger service, with tests for the hard rules first (`ledger.test.ts`,
   `roles.test.ts`).
4. Built items, categories, locations, users and the timeline; then search; then import and
   export; then the dashboard and the seed, each with API tests.
5. Built the React client.
6. Checked the app by hand in a browser as both a manager and a staff member.
7. Ran the production database driver end to end (see Verification below).
8. Wrote these docs.

### What was wrong, and what was changed

None of these mistakes reached a commit unnoticed. Each was caught by a test, by re-reading
the code, or by using the app.

| # | What was wrong | How it was caught | What changed |
|---|---|---|---|
| 1 | **The PGlite driver reported `rowCount = 0` for every SELECT.** node-postgres reports the number of rows. `assertCanActAt` checks `rowCount === 0`, so *every staff movement was refused*, even at the staff member's own location. Duplicate-SKU pre-checks also silently passed (the unique index still caught them). | 3 failing tests in `roles.test.ts`. A debug test printed the 403 body next to `/me`, which showed the user *was* assigned. | `createPgliteDb` now returns `rows.length` for SELECTs (`server/src/db/client.ts`). The lesson is recorded in `decisions.md` #6: two drivers behind one interface can differ in small ways. |
| 2 | The item-edit schema was first derived as `itemFields.partial()`. In zod 4, a `.default('')` inside a partial still applies, so **every edit would have silently blanked the description** and logged a bogus "description changed" event. | Re-reading the code before running it. | The schema was split into a base schema (no defaults) used for edits, and a create schema that adds the default. The merge step now uses `patch.x ?? current.x` explicitly. |
| 3 | On a fresh clone, the server crashed at startup: PGlite will not create `./.data/pglite` if `./.data` does not exist. | Starting the built app for the first time. | `mkdirSync(dir, { recursive: true })` before opening the database. |
| 4 | The dashboard's "on hand by location" query filtered archived items in `WHERE`. A location holding only archived stock would have **disappeared from the breakdown** instead of showing 0. | Re-reading the query. | It became a parenthesised join, `LEFT JOIN (item_location_stock JOIN items … archived_at IS NULL)`, and categories with no active items now also show with 0. |
| 5 | The first version of the item list's sort-toggle expression was a convoluted chain of nested ternaries. | Reading it back. | Replaced with one line: the same column flips direction, a new column starts ascending. |
| 6 | The CSV import's per-row `catch` mixed plain `Error`s and `AppError`s with an unreadable type test. | Reading it back. | Row failures now throw `badRequest(...)`. A single `rowErrorMessage()` turns expected errors into report messages and rethrows anything unexpected. |
| 7 | At an 800 px wide window, a wide table pushed the whole page wider than the screen. | Screenshot during the browser check. | `.shell` grid column became `minmax(0, 1fr)`, so tables scroll inside their card. |
| 8 | The first seed gave every "supplier-delayed" item the same 3-week delay, so **all of them sat at exactly 0**. That is a less realistic and less useful demo than a mix. | Looking at the alerts page. | Delays are now 2 or 3 weeks per item. The seed ends with three items out, two running low, and one just above its level (about to alert). |
| 9 | A tooling slip: a probe command started with `cat > file` and no input, so it waited on stdin until it timed out. | It hung. | Probe scripts are written to a scratch file first. |
| 10 | The adjustment "reason" field was left optional in the form on purpose, so the server's refusal would be visible. | A product-judgement call on review. | The field is now `required`. See `decisions.md` #10, the reversed decision. |

### Verification beyond the unit tests

- **Automated tests: 57 tests** across 6 files (`server/test`), using a fresh in-memory
  Postgres per file. They cover every rule the brief spells out:
  - transfers atomic and never negative
  - adjustments need a reason
  - append-only at the SQL level
  - staff confined to their assigned locations
  - dismissed alerts come back only after a recovery
  - imports report per row and keep the good rows
  - search runs on the server with a total count
  - the timeline records old and new values and is immutable
- **The production driver:** the built server was run with `DATABASE_URL` pointing at
  PGlite's Postgres wire-protocol server (`@electric-sql/pglite-socket`), so every query went
  through node-postgres exactly as it will on Neon. Migrations, seed, login, dashboard,
  search, an over-sized issue (409), an adjustment with no reason (400), a receipt, the alert
  count, a mixed-validity item import, and the export all behaved identically to the
  embedded driver.
- **By hand in a browser:** signed in as manager and as staff (Priya). Recorded a receipt,
  which cleared an alert and decremented the badge. Was refused a transfer larger than the
  stock, with the server's message shown. A scanner-style SKU + Enter picked the item. As
  staff, `fetch` calls to `/api/users`, `POST /api/items`, and an issue at an unassigned
  location all returned 403, proving the server enforces roles and not just the UI.

## 2. Deploying to Vercel instead of Render

A follow-up session on 10 December 2026, at deploy time. The repository had been pushed, and
the plan was Render plus Neon (`decisions.md` #7). After creating the Neon database, I asked:

> can we use vercel?

The agent proposed running the whole app on Vercel instead of only the frontend: the static
build, plus the Express app as one serverless function, on one origin, with the same Neon
database. Its reasoning was that Render's free server sleeps and takes up to a minute to wake.
Then:

> ok do it

### What was wrong or surprising, and what was changed

| # | What | How it was caught | What changed |
|---|---|---|---|
| 1 | **Vercel builds functions before it runs the build command.** An `api/index.js` importing the compiled server from `server/dist` would have been bundled before `server/dist` existed. | The agent read Vercel's builder source (`@vercel/fs-detectors`, `@vercel/node`) rather than assuming the order. | A `vercel-build` script compiles the server. Vercel's Node builder runs that script before tracing the function. |
| 2 | **Vercel's request helpers would have broken CSV import.** For a plain `(req, res)` handler, Vercel reads the body itself and turns `text/csv` into `undefined`, so Express's text parser gets nothing. | Same source reading (`helpers.ts`). The helpers are skipped when the default export is the app itself. | `api/index.js` exports the Express app, built synchronously over a lazily set-up database. A test sends a `text/csv` import through that path. |
| 3 | **The demo seed depended on the real day of the week.** Deliveries ran on real Mondays, so how long the "supplier-delayed" items went without stock varied by up to a week. A database seeded on a Tuesday had **no low-stock alerts at all**; other days gave 2 to 5. Correction #8 above had only ever been checked on a Monday. | Two dashboard tests failed when re-run on a Thursday. A probe then seeded once for each weekday. | The weekly rhythm now runs on a simulated calendar in which today is always a Monday. Every weekday now gives the same 4 active alerts plus 1 dismissed. A test seeds on a Tuesday and a Thursday and compares. |
| 4 | Database setup ran once at boot, which a serverless function does not have, and nothing stopped two instances from migrating or seeding at the same moment. | Design review of the move. | `createLazyDb` sets up on the first query and retries after a failure. Migrations and the seed take a transaction-level advisory lock and re-check. |
| 5 | The `db:seed` npm script pointed at a file that was never created. | Noticed while adding a setup command. | Replaced by `npm run db:setup` (`server/src/db/setup-cli.ts`). |
| 6 | node-postgres's pool had no `error` listener. An idle connection dropped by the server (Neon suspends idle databases) would have crashed the process. | Review for serverless conditions. | The pool logs and carries on. |

### Verification

- **61 tests** across 7 files, including the new setup tests and the weekday test.
- **Vercel's CLI could not build on this Windows machine:** it needs symlinks, which Windows
  blocks without Developer Mode. Its two jobs were checked separately instead:
  - **The build:** `npm run vercel-build` from a clean checkout produces `server/dist`.
  - **The bundle:** Vercel's tracer, `@vercel/nft`, run on `api/index.js` with Linux-style
    paths. The migrations are traced in, and excluding PGlite takes the function from
    20.6 MB to 3.4 MB.
- **The function itself:** its default export was served over HTTP against PGlite's
  Postgres wire-protocol server, through node-postgres.
  - **First cold start:** it migrated and seeded, and login, the dashboard, alerts, a
    `text/csv` import, the export and a 404 all behaved correctly.
  - **Second cold start:** it did neither again, and answered in 43 ms.
- **The real deployment**, later the same day. The first deployment had no `DATABASE_URL`
  (§3). Pages loaded and the API answered "Please sign in", but `/api/health`, the only
  route that touches the database without a session, returned a bare 500. That could not be
  diagnosed from outside. The health check now returns 503 with the error's *code* only
  (`DATABASE_URL_MISSING`, a Postgres SQLSTATE, or a Node error such as `ENOTFOUND`), never
  the message, which can contain host or user names (commit `758b9c8`). Once the variable
  was set and the site redeployed, the health check passed about two minutes later. The
  first request had migrated and seeded the database.

## 3. My own review

What I did myself after the build, on 10 December 2026, and the main prompts I used.

- **Deployment.**
  - I created the public GitHub repository and gave the agent its URL to push to.
  - I set up the Neon database. When the agent recommended Neon, I first asked what it
    meant:
    > neon db u are saying?
  - I then asked whether we could use Vercel rather than Render, and agreed to the change
    (§2):
    > can we use vercel?
- **The first deploy failed, and why.**
  - I asked the agent to check the live URL. It found the pages loading and the API
    answering, but every database call failing. The likely cause, it said, was that
    `DATABASE_URL` had not reached the function.
  - It hadn't:
    > oh yes i forgot to add the database_url in env variables
  - I added the variable in Vercel and redeployed. A variable set after a deployment only
    applies to later deployments.
- **Checking the live app.**
  - I asked which demo account to sign in with:
    > what should i write in for sign in which email and password
  - I signed in on the live site as the manager. I checked the dashboard against what the
    seed should produce: 34 active items, and 5 at or below reorder level. The alerts badge
    showed 4, because the fifth alert is dismissed on purpose. There were 10 movements
    today, in my own time zone (Asia/Calcutta).
  - The chart's current week showed issues but no receipts. The agent explained why: the
    week had only just started, and the demo's weekly delivery had not landed yet.
