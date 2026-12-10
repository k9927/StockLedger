# Submission

## Links

- **GitHub repository:** https://github.com/k9927/StockLedger
- **Live application:** https://stock-ledger-five-alpha.vercel.app

## Notes for the reviewer

- **The first request after a quiet spell is a little slower.** The API is a Vercel
  serverless function, which cold-starts in about a second. The database (Neon free tier)
  suspends when idle and also takes about a second to wake. The page shows "Starting up…"
  while it waits.
- **The demo data is a simulated ten weeks** ending at the moment the database was first
  seeded:
  - about 4,500 movements across a warehouse, two stores and a project site
  - a few items with a "supplier delay" that drains them into the low-stock alerts
  - one alert already dismissed
  - edited items and staff notes in the timelines (try `PLB-VLV-15`, `PPE-GLV-L`, `TL-KNF`,
    `ELE-TIE-200`)
  - one archived item (`FAS-SCR-4X35`, visible with the "Archived items" filter)

  The dashboard's "today" and "this week" figures are relative to the seed date, so they thin
  out the longer the deployment runs untouched.
- **To see the role rules:**
  - Sign in as **Priya** (staff). She is assigned to City Centre and Northside. She can
    record receipts, issues and transfers there and nowhere else. She has no Adjustment
    option and no manager screens.
  - The server enforces the same rules. Try `fetch('/api/users')` from the browser console
    as Priya: it returns 403.
  - **Sam** is assigned to the warehouse only.
  - **Morgan** (manager) can do everything, including reassigning staff on "Users &
    assignments".
- **To run it locally** (Node 20+; no database install needed, it uses an embedded Postgres):
  ```
  npm install
  npm test          # 61 API tests against a fresh in-memory Postgres per file
  npm run dev       # http://localhost:5173, seeded on first start
  ```
  Production build: `npm run build && npm start` on http://localhost:3001. Set
  `DATABASE_URL` to use a real Postgres instead. See `.env.example`.
- **How this was built:** with heavy AI assistance. `docs/ai-prompts.md` records exactly how,
  including what went wrong.

## Demo credentials

All demo accounts use the password `demo1234`. These are demo accounts only; real secrets
live in environment variables.

| Role | Email | Password | Assigned locations |
|------|-------|----------|--------------------|
| Inventory manager | manager@example.com | demo1234 | all (managers act everywhere) |
| Warehouse staff | priya@example.com | demo1234 | City Centre Store, Northside Store |
| Warehouse staff | sam@example.com | demo1234 | Main Warehouse |
| Warehouse staff | lee@example.com | demo1234 | Northside Store, Harbour Project Site |

## Stack

| Layer | What you used | Why |
|-------|---------------|-----|
| Frontend | React 19 + React Router 7, built with Vite, plain CSS, hand-written SVG charts | Mainstream and fast to build with. Only two simple charts, so no chart library |
| Backend | Node + Express 5 + TypeScript, zod for validation, bcryptjs, server-side sessions | Express 5 forwards async errors natively. zod gives per-field messages from one schema per input |
| Database | PostgreSQL, through hand-written SQL (`pg`). PGlite (Postgres in WASM) for local dev and tests | The rules live partly in the database (triggers, CHECKs, views), which needs real Postgres. PGlite lets tests run that exact schema with no install (`decisions.md` #6) |
| Hosting | Vercel: static SPA plus the Express API as one serverless function, on one origin. Neon free Postgres | One origin keeps session cookies first-party and avoids CORS. No sleeping server to wake. Neon free does not expire (`decisions.md` #7, reversed from Render) |

## Goal checklist

| # | Goal | Status | Notes |
|---|------|--------|-------|
| 1 | Accounts and roles | Done | Email + password (bcrypt). Server-side sessions in an httpOnly SameSite=Lax cookie. `manager` and `staff` roles enforced by middleware and in the ledger service. Tests in `roles.test.ts`. Managers can also create users. |
| 2 | Items | Done | SKU, name, description, unit, reorder level and category. Categories are a managed list: create, rename, delete-if-unused. Archive blocks new movements and hides the item from default lists; history is kept. Restore brings it back. |
| 3 | Stock movements | Done | One row per movement: kind, quantity, location, recorded by. Transfers carry source and destination. The item page shows the full history in order, with a running total. |
| 4 | Stock ledger | Done | Append-only, enforced by triggers as well as by having no route. On-hand is a view summing the ledger. A transfer is a single row, so it is atomic. It is refused if the source would go negative: service check under a row lock, plus a database trigger. An adjustment without a reason gets a 400. |
| 5 | Location assignment | Done | Many-to-many with `location_assignments`; only managers change it. Staff may act only at assigned locations; for transfers, that is the source location (`decisions.md` #5). |
| 6 | Finding items | Done | Text search on name and SKU. Filters: category, location, archived status, at or below reorder level. Sort by name, SKU, on-hand or reorder level. Paginated with a total count. All in SQL; the filters live in the URL. |
| 7 | Bulk import and export | Done | Item CSV and receipt CSV. Per-row reports give each failed line number and reason, and valid rows are still imported. The export has one row per item with a column per location plus a total, and defuses spreadsheet formulas. |
| 8 | Dashboard | Done | Active items, items at or below reorder level, movements today, distinct items moved this week (all in the viewer's time zone). On-hand by category and by location. Received vs issued for the last 8 weeks, with a table view. |
| 9 | History you cannot rewrite | Done | Timeline of created, each field change (old → new, who, when), archive/restore, and notes. Immutable at the database level, managers included. A category change stores names, so it survives a later rename. |
| 10 | Low-stock alerts | Done | Total across all locations ≤ reorder level. Nav badge with the count. Managers dismiss. Recovering above the level and falling back makes the alert reappear (`decisions.md` #4, `alerts.test.ts`). |

## How much time did you actually spend?

Far less than the 12-hour budget. The commit times show where it went:

| When | What | Time |
|---|---|---|
| 7 Dec 2026, evening | AI build session: the code, tests and first drafts of all docs, from a one-line prompt (commits 22:29–23:03) | about 1 hour |
| 10 Dec 2026, afternoon | Pushed to GitHub and created the Neon database. Moved the deployment from Render to Vercel with the AI, which also found and fixed the weekday seed bug (commits 16:23–17:00) | about 40 minutes |
| 10 Dec 2026, evening | Created the Vercel project. The first deploy had no `DATABASE_URL`; I added it and redeployed. Then signed in and checked the live app (commits 23:26–23:29) | not timed |

I did not time my own setup work in the Vercel and Neon dashboards precisely. What I did
myself, and the prompts I used, are in `docs/ai-prompts.md` §3. See also `docs/plan.md`
§ Actuals.

## What would you do next, with another 12 hours?

1. **A derived balance table** (`stock_balances`), updated in the same transaction as each
   movement, plus a nightly job that re-sums the ledger and reports any drift. This is the
   first thing that breaks at scale (`schema.md`). The non-negative trigger would then be
   O(1).
2. **A real concurrency test** against multi-connection Postgres (for example, a GitHub
   Actions service container): fire 20 simultaneous issues at a location holding 10 and
   assert that exactly 10 succeed.
3. **Browser end-to-end tests** (Playwright) for the two role journeys.
4. **Cycle counts:** enter counted quantities per location, get a variance report against the
   ledger, and post the variances as adjustments with the count as the reason. That is the
   honest version of the "someone types a new number" problem from the brief.
5. **Reorder suggestions:** an order quantity from the trailing 4-week issue rate and a
   target cover.
6. **Import speed:** a single transaction with savepoints per row and set-based lookups, plus
   a downloadable error report.

## What are you least happy with in this codebase, and why?

- **The row-lock concurrency claim is argued, not tested.** Decision 3 is sound Postgres
  practice, but PGlite runs one connection at a time, so no test actually races two
  transactions. For the one rule that most protects the stock figures, I would want a test
  that proves it.
- **Every on-hand figure re-aggregates the whole ledger.** That is correct and simple now, and
  it is what the brief asks for, but the item list, the alert badge (refreshed on every page
  navigation) and the dashboard each run a full `GROUP BY` over all movements. It will be
  the first thing to slow down.
- **The client is untested,** and the data fetching is a small hand-written hook. It keeps
  stale data while reloading but has no caching or deduplication. The item page fires three
  requests and refetches all three after each movement.
- **Small things:**
  - the login rate limiter is in memory, so it resets on restart and is per instance
  - the movement history on an item page is unpaginated
  - dashboard units add boxes to metres. The UI says so and shows item counts alongside, but
    it is still a slightly meaningless number. The brief asks for it, though.
