# Architecture

## The moving pieces

```
 Browser                         Render (one free web service)                    Neon (free Postgres)
┌──────────────────────┐  HTTPS  ┌─────────────────────────────────────────────┐  TLS  ┌──────────────────────┐
│ React SPA (Vite)     │ ──────▶ │ Express 5 (Node)                            │ ────▶ │ Postgres 17          │
│ client/src           │ /api/*  │  /api/*  JSON API          server/src       │  pg   │ tables, views,       │
│                      │ ◀────── │  /*      built SPA files   client/dist      │ ◀──── │ triggers             │
└──────────────────────┘ cookie  └─────────────────────────────────────────────┘       └──────────────────────┘
```

There are three pieces:

1. **A React single-page app** (`client/`). Built by Vite into static files. It holds no
   business rules that matter. It hides buttons a user cannot use, but the server checks every
   rule again on every request.
2. **An Express API** (`server/src/`), written in TypeScript. It is layered:
   - `routes/*`: HTTP only. Parse and validate input with zod, call a service, and shape the
     response.
   - `services/*`: the rules. `ledger.ts` is the only code that writes stock movements.
     `alerts.ts` owns the low-stock and dismissal rule. `items.ts` owns item edits and their
     timeline events. `csv.ts` handles import parsing and export cells.
   - `auth/*`: sessions, password hashing, role middleware.
   - `db/*`: a small database interface with two implementations (see below), the
     migration runner, and the demo seed.
3. **Postgres.** It stores the data, and it also enforces the rules that must never break:
   - append-only ledger and history (triggers)
   - no negative stock at any location (trigger)
   - a reason on every adjustment, and a destination on every transfer (CHECK constraints)
   - on-hand stock is a view over the ledger, never a stored column

**How they talk.** The browser and the API use JSON over HTTPS on the same origin. CSV
uploads are the exception: they go as `text/csv` request bodies. Login sets an `httpOnly`,
`SameSite=Lax` session cookie. The server keeps only a SHA-256 hash of the session token, in
the `sessions` table. The API talks to Postgres through node-postgres (`pg`) with a small
connection pool.

**One database interface, two drivers.** `server/src/db/client.ts` defines
`query / exec / tx`. When `DATABASE_URL` is set, it uses node-postgres. When it is not set, it
uses PGlite, which is real Postgres compiled to WASM and running inside the Node process:

- Tests use PGlite in memory. Each test file gets a fresh database.
- Local development uses PGlite on disk, so the app runs with no Postgres install.

Both drivers run the same SQL, migrations and triggers. The production path (node-postgres)
was also checked against PGlite's wire-protocol server. See `ai-prompts.md` § Verification.

## Where each piece runs

| Piece | Production | Local development |
|---|---|---|
| React app | Built at deploy time. Express serves it from `client/dist` | Vite dev server on :5173, which proxies `/api` to :3001 |
| API | Render free web service (`render.yaml`): `npm ci --include=dev && npm run build`, then `npm start` | `tsx watch server/src/index.ts` on :3001 |
| Database | Neon free Postgres. The connection string lives in Render's `DATABASE_URL` environment variable | PGlite files in `./.data/pglite` |

On boot the server applies any pending migrations (`server/migrations/*.sql`, forward only).
If the database has no users, it then loads the demo seed. Free hosts give no shell for a
one-off seed command, so this happens on boot. The seed never runs against a database that
already has users.

## One request, end to end: a staff member records a transfer

Priya is assigned to City Centre Store. She moves 6 pairs of gloves to Northside Store.

1. **Browser.** On the item page, `MovementForm` (`client/src/components/MovementForm.tsx`)
   offers only the locations in `user.locationIds` as the source, and only the kinds her role
   allows (no Adjustment). She submits. The form sends
   `POST /api/movements {item_id, kind:"transfer", location_id, to_location_id, quantity}`
   with the session cookie.
2. **Express middleware** (`app.ts`):
   - `express.json` parses the body.
   - `cookieParser` reads `sid`.
   - `loadSession` looks up `sha256(sid)` in `sessions` (joined to `users`, not expired) and
     sets `req.user`.
   - `requireAuth` returns 401 when there is no user.
3. **Route** (`routes/movements.ts`). `parse(movementInput, body)` validates against a zod
   discriminated union keyed on `kind`. A transfer without `to_location_id`, a quantity of 0
   or 1.5, or an adjustment without a reason stops here with a 400 that names the field.
4. **Service** (`services/ledger.ts → recordMovement`) opens a transaction:
   1. Adjustment by a non-manager → 403.
   2. `SELECT … FROM items WHERE id = $1 FOR UPDATE` locks the item row. Every other movement
      for this item now waits until this transaction ends. That is why the balance check
      below cannot race.
   3. Archived item → 409.
   4. Load both locations. Same location → 400.
   5. `assertCanActAt`: staff must have a `location_assignments` row for the **source**
      location, otherwise 403 "You are not assigned to …".
   6. `onHandAt` sums `stock_effects` for (item, source). If that is less than 6 → 409
      `insufficient_stock` with `{available, requested}`.
   7. `INSERT INTO stock_movements …`. That is one row with both locations.
   8. The `stock_movements_non_negative` trigger re-checks the source balance inside the
      database, as a backstop.
   9. `clearDismissalIfRecovered`: a transfer does not change the item's total, so nothing
      changes here. After a receipt that lifts the item above its reorder level, this clears an
      active alert dismissal.
   10. `COMMIT`. Any error at any step rolls back everything, so a transfer never exists
       half-recorded.
5. **Response.** `201` with the movement and display names. The client reloads the item
   (per-location stock, history, running total) and calls `refreshAlerts()`, which updates
   the navigation badge from `GET /api/alerts/count`.

## What I decided not to build, and why

- **Separate hosts for the frontend and the API** (the Vercel + Render split the brief
  suggests). One origin means no CORS and no `SameSite=None` cookies. It also avoids Safari
  blocking third-party cookies, and leaves one deploy instead of two. See `decisions.md` #7.
- **A stored on-hand quantity, cache or materialised view.** The brief forbids storing
  on-hand quantities. At this scale, summing the ledger is fast enough.
  `schema.md` says where this breaks first and what replaces it.
- **Editing or reversing a movement.** There is deliberately no PUT or DELETE route, and the
  table refuses both. A mistake is corrected with a new movement, such as an adjustment with a
  reason. That is the point of a ledger.
- **User self-signup, password reset, deactivating users, archiving locations.** None of these
  is in the ten goals. Managers can create users with an initial password.
- **Fractional quantities and unit conversion.** Quantities are whole units of the item's
  unit of measure. See `decisions.md`.
- **An ORM.** The interesting parts are SQL features: views, `FOR UPDATE`, `FILTER`, partial
  unique indexes, triggers, `generate_series`. Hand-written SQL keeps them visible.
- **Stretch goals,** apart from one small one. The item picker accepts a scanned SKU followed
  by Enter, the way a USB barcode scanner types it.
- **A chart library.** The dashboard has two simple chart types, drawn as hand-written SVG
  (`client/src/components/Charts.tsx`). That saves a dependency of roughly 100 KB.
