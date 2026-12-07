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

## 2. My own review

> **To be completed by the candidate.** Add here the prompts you used, and what you checked
> yourself, while reviewing this code before submitting: questions you asked to understand
> parts of it, anything you changed, anything you disagreed with. The brief is explicit that
> "the AI wrote it" is not an answer in the follow-up call, so this section should show you
> have read and can explain the ledger service, the triggers, the alert-dismissal rule and
> the search query in particular.
