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

_To be filled in at the end._
