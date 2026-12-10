# Plan

> Written before any code, then updated at the end with what actually happened (see "Actuals").
> The build was done with heavy AI assistance (Claude Code); see `ai-prompts.md` for exactly how.

## How the work is broken into sessions

The ten goals are not independent. Goals 3, 4, 5 and 10 all hang off one thing — the stock ledger
and the rule for who may write to it — so the ledger is designed first and everything else reads
from it. The sessions are ordered so that each one ends with something that runs and is committed.

| # | Session | Goals | Estimate |
|---|---------|-------|----------|
| 1 | Read the brief, pick the stack, write the schema on paper, list the hard rules | — | 1.0 h |
| 2 | Project skeleton: Express + React + Postgres (PGlite locally), migrations, sessions/login, role middleware | 1 | 1.5 h |
| 3 | Schema + ledger service: movements, transfers, non-negative rule, append-only triggers, location assignment checks. Tests for the rules first. | 3, 4, 5 | 2.0 h |
| 4 | Items, categories, locations, item timeline (field changes + notes), archive/restore | 2, 9 | 1.5 h |
| 5 | Server-side item search/filter/sort/pagination; low-stock alerts with dismissal | 6, 10 | 1.5 h |
| 6 | CSV import (items, receipts) with per-row reports; stock-position export | 7 | 1.0 h |
| 7 | Dashboard queries + charts; seed data that tells a story | 8 | 1.0 h |
| 8 | UI pass across all screens, end-to-end check as each role | all | 1.5 h |
| 9 | Deploy (Render + Neon), docs, SUBMISSION.md | — | 1.0 h |
|   | **Total** | | **12.0 h** |

## Build order, and why

1. **Ledger rules before screens.** The parts of the brief that are easy to get subtly wrong are
   the rules, not the pages: transfers must be atomic and never drive a location negative,
   adjustments need a reason, history can never change, staff can only act where they are
   assigned, a dismissed alert must come back after a recovery. These are written as server code
   with tests before there is any UI, so the UI is just a client of rules that are already proven.
2. **Items before search.** Search, filters and the dashboard are queries over items + ledger, so
   they come after both exist.
3. **Import after the ledger service.** Bulk receipts must go through exactly the same code path as
   a single receipt (same permission and validation rules), so the import is built on top of that
   service rather than as a separate bulk insert.
4. **Dashboard and seed late.** They only make sense once there is realistic data flowing through
   the ledger.
5. **Deploy last but not at the very end** — leave a buffer, because free hosting is where
   unplanned time goes.

## What gets cut first if time runs short

In order: stretch ideas (none planned), polish on charts, the movements browse page (the item page
already shows history), user creation UI (seeded users are enough to demo roles).

## Actuals

The estimates above are for a person working alone, about 12 hours over a week. That is not
what happened. The whole build was done by an AI coding agent (Claude Code) in **one session
of roughly an hour of wall-clock time** on 7 December 2026, from a single prompt (see
`ai-prompts.md`). The git history is that session's real, incremental history, at its real
timestamps. It has not been rewritten to look like a week.

What the actual order was, and how it compared to the plan:

| Planned session | What actually happened |
|---|---|
| 1. Brief → stack → schema | As planned. A short probe confirmed that PGlite supports plpgsql triggers, `FOR UPDATE`, transactions and time-zone names before committing to it. |
| 2. Skeleton + auth | As planned. |
| 3. Ledger + tests | As planned, and the most valuable step: the first test run found the PGlite `rowCount` bug that broke all staff permissions (`ai-prompts.md` #1). |
| 4–7. Items, timeline, search, alerts, import/export, dashboard, seed | Done largely in one pass, before their tests were written. The tests then passed first time (57/57). That is less test-first than planned for this stretch. |
| 8. UI pass | Took proportionally longer than estimated. The checks in a real browser found the layout overflow, a too-uniform seed, and a button that should not stretch. |
| 9. Deploy + docs | Deployment configuration was done in the first session. The deploy itself happened on 10 December on my own GitHub, Neon and Vercel accounts, and the host changed from Render to Vercel at that point (`decisions.md` #7, `ai-prompts.md` §2). The first deploy was missing `DATABASE_URL` and served 500s until I added it (`ai-prompts.md` §3). |

**Where the estimate was most wrong, relative to the work itself:** the UI. The plan gave it
1.5 h out of 12 (12%). In practice the screens, especially the movement form's per-role and
per-kind behaviour, took a larger share than the server rules. The rules were smaller than
expected once the ledger shape was settled.

## What was cut

- **Nothing from the ten goals.**
- **Stretch ideas:** only the cheapest one (a scanner-friendly SKU + Enter in the item
  picker). Reorder suggestions, cycle counts, suppliers and the others were not attempted.
- **No browser end-to-end tests.** The client has no automated tests; it was checked by
  hand.
- **No concurrency test against a real multi-connection Postgres** for the row-lock in
  decision 3.
- **No dark mode, no mobile-specific layout** beyond a single-column fallback.
