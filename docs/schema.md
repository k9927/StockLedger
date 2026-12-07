# Schema

The source of truth is `server/migrations/001_users_and_sessions.sql` and `002_inventory.sql`.
Every id is `integer GENERATED ALWAYS AS IDENTITY`. Every timestamp is `timestamptz`.

## Tables

### `users`
| column | type | notes |
|---|---|---|
| id | integer PK | |
| email | text, unique | `CHECK (email = lower(btrim(email)))`, so the unique index is effectively case-insensitive |
| name | text | |
| role | enum `user_role` (`manager`, `staff`) | |
| password_hash | text | bcrypt, cost 10 |
| created_at | timestamptz | |

### `sessions`
| column | type | notes |
|---|---|---|
| token_hash | text PK | SHA-256 of the cookie token. The raw token is never stored |
| user_id | integer → users | `ON DELETE CASCADE` |
| created_at, expires_at | timestamptz | 7-day sessions |

### `locations`
| column | type | notes |
|---|---|---|
| id | integer PK | |
| code | text, unique | `CHECK` format `^[A-Z0-9][A-Z0-9-]{1,19}$`. Used in CSV files |
| name | text, unique | |
| description | text | default `''` |
| created_at | timestamptz | |

### `location_assignments` (join table)
| column | type | notes |
|---|---|---|
| user_id | integer → users | PK part 1, cascade |
| location_id | integer → locations | PK part 2, cascade, indexed |
| assigned_by | integer → users | the manager who made the assignment |
| assigned_at | timestamptz | |

### `categories`
| column | type | notes |
|---|---|---|
| id | integer PK | |
| name | text | unique on `lower(name)` |
| created_at | timestamptz | |

### `items`
| column | type | notes |
|---|---|---|
| id | integer PK | |
| sku | text, unique | stored upper case. `CHECK` format |
| name, description, unit | text | name and unit must be non-blank |
| reorder_level | integer | `CHECK (>= 0)` |
| category_id | integer → categories | `ON DELETE RESTRICT` |
| archived_at | timestamptz, null | null = active |
| created_by | integer → users | |
| created_at, updated_at | timestamptz | |

**There is no quantity column.**

### `stock_movements`: the ledger
| column | type | notes |
|---|---|---|
| id | integer PK | |
| item_id | integer → items | exactly one item per movement |
| kind | enum `movement_kind` (`receipt`, `issue`, `transfer`, `adjustment`) | |
| quantity | integer | `> 0` for receipt, issue and transfer. Signed and `≠ 0` for adjustment |
| location_id | integer → locations | receipt: destination. issue: source. adjustment: where. transfer: **source** |
| to_location_id | integer → locations, null | transfer destination. `CHECK ((kind='transfer') = (to_location_id IS NOT NULL))` and `≠ location_id` |
| reason | text, null | `CHECK (kind <> 'adjustment' OR reason is non-blank)` |
| reference | text, null | PO, delivery note or job number |
| recorded_by | integer → users | |
| recorded_at | timestamptz | default `now()` |

Indexes: `(item_id, recorded_at, id)`, `(recorded_at)`, `(location_id)`, and a partial index on
`(to_location_id)`.

### `item_events`: the item timeline
| column | type | notes |
|---|---|---|
| id | integer PK | |
| item_id | integer → items | |
| kind | enum `item_event_kind` (`created`, `updated`, `archived`, `restored`, `note`) | |
| field | text, null | required when, and only when, `kind = 'updated'` (`sku`, `name`, `description`, `unit`, `reorder_level`, `category`) |
| old_value, new_value | text, null | **display values** (see Denormalisation) |
| body | text, null | required when, and only when, `kind = 'note'`, and non-blank |
| actor_id | integer → users | |
| created_at | timestamptz | |

### `alert_dismissals`
| column | type | notes |
|---|---|---|
| id | integer PK | |
| item_id | integer → items | |
| dismissed_by | integer → users | |
| dismissed_at | timestamptz | |
| cleared_at | timestamptz, null | set when the item's on-hand rises above its reorder level |

Partial unique index `(item_id) WHERE cleared_at IS NULL`: at most one active dismissal per item.
Old dismissals stay as history.

### Views (derived, never stored)
- `stock_effects(movement_id, item_id, location_id, kind, recorded_at, delta)` turns each
  movement into signed per-location effects with a `UNION ALL`. A transfer contributes
  `-quantity` at the source and `+quantity` at the destination.
- `item_location_stock(item_id, location_id, on_hand)` = `sum(delta)` grouped by item and
  location.
- `item_stock(item_id, on_hand)` = `sum(delta)` grouped by item.

Every stock figure in the app comes from these views: item pages, search, alerts, the
dashboard and the export.

### `schema_migrations`
The migration runner's bookkeeping: `name text PK, applied_at`.

## One-to-many and many-to-many

- **One-to-many:**
  - category → items
  - item → stock_movements, item → item_events, item → alert_dismissals
  - location → stock_movements, through `location_id` and, for transfers, a second
    one-to-many through `to_location_id`
  - user → sessions, user → movements recorded, user → events authored
- **Many-to-many:** users ↔ locations, through `location_assignments`. A staff member can
  cover any number of locations, and a location can have any number of staff. In the seed,
  Priya covers two stores and Northside has two people.

## Which constraints live where, and why the line is there

**The rule for drawing the line:** a rule goes in the database when breaking it would corrupt
history or the stock figures, and when checking it needs no information about the user.
Everything else lives in the services.

| Rule | Database | Application | Why |
|---|---|---|---|
| Ledger and history are append-only | ✅ `BEFORE UPDATE/DELETE` and `BEFORE TRUNCATE` triggers on `stock_movements` and `item_events` | ✅ no route exists | The core promise. It must hold even for a bug, a future endpoint, or someone with a SQL console. It also holds for managers, as the brief requires |
| No location goes negative | ✅ `AFTER INSERT` trigger sums the affected (item, location) | ✅ `recordMovementTx` checks first, under a row lock | The database is the backstop. The service gives the user-friendly message with `available` / `requested` |
| Transfer has a distinct destination; adjustment has a reason; quantity sign per kind | ✅ CHECK constraints | ✅ zod schema | Cheap to state in both places. zod gives per-field error messages |
| SKU / code format, non-blank names, reorder level ≥ 0, unique SKU / email / category / location | ✅ CHECK and unique indexes | ✅ zod and explicit lookups | The database guarantees them. The app looks first so it can explain the problem |
| Category in use cannot be deleted | ✅ FK `ON DELETE RESTRICT` | ✅ friendly 409 | |
| One active dismissal per item | ✅ partial unique index | ✅ `ON CONFLICT DO NOTHING` → 409 | |
| Who may do what (manager vs staff, assigned locations) | ❌ | ✅ middleware and `assertCanActAt` | It needs the signed-in user, which the database does not know. Pushing that in (row-level security plus a session variable) would be more machinery than the problem needs |
| Archived items accept no movements | ❌ | ✅ checked under the same row lock | It needs a friendly message. It is also a state rule, not a data-integrity rule: archived rows legitimately keep their old movements |
| Dismissal is cleared when stock recovers | ❌ | ✅ `clearDismissalIfRecovered`, same transaction as the change | It is a workflow rule that reacts to two different events (a movement, or a reorder-level edit) |
| Timeline events written on every edit | ❌ | ✅ `updateItem` writes one event per changed field | The actor and the display names (category names) are known in the service. See `decisions.md` #9 |

## What I deliberately denormalised

- **`item_events.old_value` / `new_value` hold display values, not ids.** A category change
  stores `"Safety & PPE" → "Hand Tools"`, not `4 → 5`. History must read the way it happened.
  If "Hand Tools" is renamed later, the old event should still say "Hand Tools", not the new
  name. This is a snapshot, on purpose. A test (`items.test.ts`) asserts it.
- **`items.updated_at`** repeats what the latest event already says. It is kept for cheap
  "recently changed" queries and is not relied on for anything else.
- **What I deliberately did *not* denormalise:** on-hand quantity. That is the brief's central
  rule. It also means there is no second number that can drift away from the ledger, which is
  exactly the problem the business has today.

## What breaks first at 100× the data

Today the seed has about 35 items and 4,500 movements. At 100× that is about 3,500 items and
450,000 movements.

1. **Breaks first: every list that needs on-hand.** The item search, alerts, alert count (on
   every page navigation), dashboard and export each run `sum(delta)` over the *whole*
   `stock_effects` view, grouped by item. Postgres can push a filter on one item into the
   view, which helps the item page, but not the lists. At 450k rows each such query turns
   into a full aggregate taking hundreds of milliseconds, and the alert badge runs one per
   click.
   **Fix:** a `stock_balances(item_id, location_id, on_hand)` table updated in the same
   transaction as each insert. The item row is already locked there, so the update is safe.
   It would still be *derived* from the ledger, never typed in, with a reconciliation job that
   re-sums the ledger and flags any drift. Alternatively: periodic snapshots plus "sum of
   movements since the snapshot".
2. **The non-negative trigger** sums the full history of one (item, location) on every
   decrementing insert. Cost grows linearly per item. The balance table above makes it O(1).
3. **Text search** uses `ILIKE '%term%'`, which cannot use a B-tree index. Add `pg_trgm`
   with a GIN index on `name` and `sku`.
4. **Offset pagination** gets slower on deep pages. Keyset pagination on (sort key, id) would
   fix it, but nobody pages to page 140 of an item list, so it is low priority.
5. **Item movement history** returns every movement for an item, unpaginated. That is fine at
   a few hundred rows. At tens of thousands it needs paging or a date range.
6. **CSV import** runs one transaction and several round trips per row. A 5,000-row file over
   a network connection to the database takes noticeably long, and the request may hit the
   host's timeout. **Fix:** a single transaction with a savepoint per row, set-based
   lookups, and a background job for very large files.
