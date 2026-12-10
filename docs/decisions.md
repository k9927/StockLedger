# Decisions

These are the decisions that shaped the codebase. Each one had a real alternative. Decisions 7
and 10 were later reversed.

## Decision 1: Ledger shape. One row per movement, with signed effects derived in a view

- **Chose:** a single `stock_movements` table, one row per business event. A transfer is
  *one* row with a source (`location_id`) and a destination (`to_location_id`). A view,
  `stock_effects`, expands each row into signed per-location deltas: a transfer becomes −q at
  the source and +q at the destination. On-hand is `sum(delta)`.
- **Rejected:**
  - **(a) Two rows per transfer** (an out-leg and an in-leg linked by a transfer id). Either
    leg can exist without the other. That is precisely the "logged at the sending end but
    never the receiving end" bug the business has today. It also breaks "every movement
    records a kind, a quantity, a location".
  - **(b) A balance table updated by the app.** The brief forbids storing on-hand. It is also
    a second source of truth that can drift.
- **Why:** with one row, a transfer is atomic by construction. There is nothing to half-write.
  The view keeps the arithmetic in one place, so every screen agrees. The cost is the
  aggregate on read; `schema.md` covers when that stops being acceptable.

## Decision 2: Enforce the ledger rules in the database *and* in the service

- **Chose:** the service (`services/ledger.ts`) checks every rule and returns a specific
  message, such as "Only 17 each of WIDGET on hand at Store; cannot remove 18". Postgres
  enforces the same invariants independently:
  - triggers refuse UPDATE, DELETE and TRUNCATE on the ledger and the timeline
  - a trigger refuses any insert that leaves a location negative
  - CHECK constraints require a reason on adjustments and a distinct destination on transfers
- **Rejected:**
  - **App-only checks.** One forgotten code path, or one `UPDATE` in a SQL console, and the
    history is no longer trustworthy. "History you cannot rewrite" has to be true even for
    managers and even for us.
  - **Database-only checks.** Trigger errors make poor user messages. A client can't easily
    get structured details like `available` / `requested` out of them.
- **Why:** the brief's central promise is that the number is the sum of what was recorded,
  and that what was recorded never changes. That deserves a guarantee that does not depend on
  every future endpoint being written correctly. Tests cover both layers: `ledger.test.ts`
  runs raw SQL against the triggers.

## Decision 3: Prevent races by locking the item row (`SELECT … FOR UPDATE`)

- **Chose:** `recordMovementTx` starts by locking the item row. Two concurrent issues of the
  last 5 units therefore run one after the other. The second one sees the first one's insert
  and is refused.
- **Rejected:**
  - **SERIALIZABLE isolation.** Correct, but the losing transaction fails with a
    serialization error that has to be caught and retried everywhere.
  - **Advisory locks keyed on item id.** Same effect, but less obvious to a reader, and they
    do not also protect against the item being archived mid-movement.
- **Why:** the item row is the natural thing to lock. The same lock also serialises with
  archive/restore and with alert dismissal, which both lock the same row. The cost is that
  movements for one item are serialised. For a small distributor that is no cost at all.
- **Caveat:** PGlite is single-connection, so the test suite cannot prove this under real
  concurrency. See SUBMISSION.md, "least happy with".

## Decision 4: Low-stock alerts are computed live; only the dismissal is stored

- **Chose:** "is this item low?" is always computed from the ledger:
  `on_hand <= reorder_level`, summed across all locations, active items only. The only stored
  state is an `alert_dismissals` row. When a manager dismisses an alert, a row is inserted.
  Whenever something could lift the item above its reorder level (any movement, or a lowered
  reorder level), the same transaction sets `cleared_at` if the item is now above it. The
  alert list is "low items without an active dismissal". So the alert reappears after a
  recovery followed by a new dip, exactly as the brief requires, and a transfer (total
  unchanged) does not clear a dismissal.
- **Rejected:**
  - **(a) A stored alert status** (`open / dismissed / resolved`) maintained on every
    movement. It is another stored number-like fact that can drift from the ledger.
  - **(b) Replaying history at read time** with window functions to find whether the item has
    been above its level since the dismissal. That is correct, but expensive, and it gets
    confusing once reorder levels change over time.
- **Why:** it is the smallest piece of state that can answer "has it recovered since the
  dismissal?". The alert itself can never disagree with the stock figure. `alerts.test.ts`
  walks through dismiss → dip further → transfer → recover → dip → reappear, and also the
  reorder-level variant.

## Decision 5: For a staff transfer, the staff member must be assigned to the *source* location

- **Chose:** staff can transfer stock *out of* a location they are assigned to, *to* any
  location.
- **Rejected:**
  - **Assigned to both ends.** The most common transfer (warehouse → store, recorded by
    warehouse staff) would be impossible unless everyone was assigned everywhere.
  - **Assigned to either end.** A store person could then pull stock out of a warehouse they
    are not responsible for.
- **Why:** responsibility follows the stock that leaves. The sender is the one who can vouch
  that it left. Because a transfer is one atomic row, the receiving end is recorded at the
  same moment, so nothing is gained by making the receiver record it too. A test covers both
  the allowed and the refused direction (`roles.test.ts`).

## Decision 6: Real Postgres everywhere, using PGlite for local development and tests

- **Chose:** a small `Db` interface (`query`, `exec`, `tx`) with two implementations:
  node-postgres when `DATABASE_URL` is set, otherwise PGlite (Postgres compiled to WASM,
  in-process).
- **Rejected:**
  - **SQLite for development and Postgres for production.** That means two SQL dialects. The
    triggers, `FOR UPDATE`, partial unique indexes, `FILTER` and `generate_series` all differ
    or are missing, so tests would not test what runs in production.
  - **Requiring Docker or a local Postgres.** No Docker on the build machine. It would also
    make every reviewer install something just to run the tests.
- **Why:** `npm install && npm test` runs the real schema with no setup, and every test file
  gets a fresh database in about a second. The risk is that the two drivers differ in small
  ways, and they did: PGlite reported `rowCount = 0` for SELECTs, which broke every staff
  permission check until a test caught it. The fix is in the interface (see
  `ai-prompts.md`). The production driver was then exercised end to end against PGlite's
  wire-protocol server.

## Decision 7: One origin for the app and the API, with Neon Postgres (host later changed from Render to Vercel)

- **Chose (first):** Express serves both `/api` and the built React files from one Render free
  web service. The database is Neon's free Postgres. This rejects the brief's suggested
  Vercel + Render + Supabase split.
- **Rejected:**
  - **The frontend on Vercel and the API on Render.** That means cross-origin requests, so
    CORS, and session cookies that must be `SameSite=None; Secure`. Third-party cookie
    blocking (Safari, and increasingly Chrome) then makes login flaky. It also doubles the
    deploys.
  - **Supabase or Render Postgres.** Supabase pauses free projects after a period of
    inactivity, and Render's free Postgres expires after a fixed period. Either could take
    the demo down while it is being reviewed. Neon suspends idle compute but wakes in about
    a second. (These are free-tier terms as I understood them at the time of writing. Check
    them before relying on them.)
- **Why:** the fewest moving parts that still meet "free tier, reachable by URL". It also
  allows the simplest secure session setup: a first-party `httpOnly`, `SameSite=Lax` cookie,
  which is the CSRF defence as well.
- **Later reversed (the host, at deploy time):** the app now runs entirely on Vercel.
  - **The setup:** the React build is served as static files, and the Express app runs as one
    serverless function (`api/index.js`) that `vercel.json` routes `/api/*` to. It is still
    one origin with the same cookie and the same Neon database, so the reasons above still
    hold.
  - **What changed the call:** Render's free web service sleeps after about 15 minutes idle
    and takes up to a minute to wake. A reviewer opening the link would very likely hit that.
    A Vercel function cold-starts in about a second. It is also one account fewer.
  - **The cost:** a serverless function has no startup step, so database setup moved from
    boot to the first query (`createLazyDb` in `db/setup.ts`). Cold starts can overlap, so it
    now takes an advisory lock.
  - **Two Vercel specifics** also shaped the code: the `vercel-build` script and exporting the
    Express app itself (see `architecture.md`, "Where each piece runs").
  - `render.yaml` was removed. `npm start` still works on any host that runs a long-lived
    Node process.

## Decision 8: Quantities are whole numbers of the item's unit of measure

- **Chose:** `integer` quantities. An item's unit says what one unit is: `box`, `drum`,
  `pair`, `each`, `length`.
- **Rejected:** `numeric(12,3)` to allow 2.5 kg or 12.75 m.
- **Why:** the seeded business sells countable things. Cable is sold by the 100 m drum, pipe
  by the 4 m length. Integers avoid rounding in sums, and they avoid node-postgres returning
  `numeric` as strings. If fractional units are needed later, it is one migration and a parse
  change. The stretch goal "multiple units of measure with conversion" would be the place to
  do it properly.

## Decision 9: The service writes item history in the same transaction, not database audit triggers

- **Chose:** `updateItem` compares the old and new values field by field. It writes one
  `updated` event per field that actually changed, with old/new display values and the
  actor, in the same transaction as the `UPDATE`. An edit that changes nothing writes
  nothing.
- **Rejected:** an `AFTER UPDATE` trigger on `items` that writes the audit rows.
- **Why:** a trigger does not know who is signed in. That would need `SET LOCAL app.user_id`
  plumbing on every connection. It also only sees `category_id`, not the category *name*
  that the timeline should show. Writes to `items` only happen in this one service, so the
  "something bypasses it" risk is small. The append-only part, which matters more, *is* a
  trigger (decision 2).

## Decision 10: The adjustment form's "reason" field (later reversed)

- **Chose (first):** leave the HTML `required` attribute off the adjustment reason field, so
  that submitting without a reason goes to the server and visibly comes back refused. That
  would demonstrate in the UI that the rule is enforced server-side.
- **Rejected (at first):** `required` on the input, because the browser would block the
  submit and the server rule would never be seen.
- **Later reversed:** the reason field now has `required`. Making users discover a rule by
  submitting and being refused is worse UX, and it was serving a demo instead of the user.
  Server-side enforcement is proven where it should be: in tests (`ledger.test.ts`: missing
  and whitespace-only reasons both return 400) and at the API (`curl` with no reason
  returns a 400 that names the field). The client check is a convenience, the server check
  is the control, and both now exist.

## Decision 11: "Today" and "this week" are in the viewer's time zone

- **Chose:** the dashboard sends the browser's IANA time zone (`?tz=Asia/Kolkata`). The
  server validates it against `pg_timezone_names`, falling back to UTC. It then computes day
  and week boundaries with `date_trunc(... now() AT TIME ZONE tz) AT TIME ZONE tz`. Weeks
  start on Monday (ISO).
- **Rejected:**
  - **Server time.** Hosted servers run in UTC, so "movements today" would roll over at 05:30
    for a user in India.
  - **A single company time-zone setting.** Better for a multi-site company in different
    zones, but it is one more setting to manage, and nothing in the brief asks for it.
- **Why:** the headline numbers should match what the person reading them means by "today".

## Decision 12: CSV import goes row by row through the normal service, and never invents categories

- **Chose:** each row is validated with the same zod schema as the single-record API. It
  then goes through the same service (`createItemTx` / `recordMovement`), in its own
  transaction. A failure is recorded with its line number and message, and the import
  continues. An unknown category fails that row; it is not created.
- **Rejected:**
  - **One transaction for the whole file.** One bad line would roll back everything, which
    the brief explicitly rules out.
  - **A fast bulk `INSERT … SELECT` for receipts.** It would bypass the per-location
    permission check, the archived check and the alert-dismissal update.
  - **Auto-creating categories.** A typo ("Fastners") would silently grow the managed list.
- **Why:** one code path means one set of rules. Staff importing receipts get exactly the
  same "not assigned to this location" refusal they would get in the form. The cost is speed
  on large files (`schema.md`, 100× section).
