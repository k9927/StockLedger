-- Locations, categories, items, the stock ledger, item history and alert dismissals.

------------------------------------------------------------------------------------------------
-- Reference data
------------------------------------------------------------------------------------------------

CREATE TABLE locations (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        text        NOT NULL UNIQUE,   -- short code used in CSV files, e.g. WH-MAIN
  name        text        NOT NULL UNIQUE,
  description text        NOT NULL DEFAULT '',
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT locations_code_format CHECK (code ~ '^[A-Z0-9][A-Z0-9-]{1,19}$'),
  CONSTRAINT locations_name_present CHECK (length(btrim(name)) > 0)
);

-- Many-to-many: a staff member can cover several locations, a location can have several staff.
CREATE TABLE location_assignments (
  user_id     integer     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  location_id integer     NOT NULL REFERENCES locations (id) ON DELETE CASCADE,
  assigned_by integer     NOT NULL REFERENCES users (id),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, location_id)
);
CREATE INDEX location_assignments_location_idx ON location_assignments (location_id);

-- A short managed list, not free text per item.
CREATE TABLE categories (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT categories_name_present CHECK (length(btrim(name)) > 0)
);
CREATE UNIQUE INDEX categories_name_key ON categories (lower(name));

------------------------------------------------------------------------------------------------
-- Items. Note: there is no quantity column. On-hand stock is always derived from the ledger.
------------------------------------------------------------------------------------------------

CREATE TABLE items (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sku           text        NOT NULL UNIQUE,
  name          text        NOT NULL,
  description   text        NOT NULL DEFAULT '',
  unit          text        NOT NULL,               -- unit of measure: each, box, m, kg ...
  reorder_level integer     NOT NULL,
  category_id   integer     NOT NULL REFERENCES categories (id) ON DELETE RESTRICT,
  archived_at   timestamptz,                         -- NULL = active
  created_by    integer     NOT NULL REFERENCES users (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT items_sku_format CHECK (sku ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'),
  CONSTRAINT items_name_present CHECK (length(btrim(name)) > 0),
  CONSTRAINT items_unit_present CHECK (length(btrim(unit)) > 0),
  CONSTRAINT items_reorder_level_non_negative CHECK (reorder_level >= 0)
);
CREATE INDEX items_category_idx ON items (category_id);
CREATE INDEX items_name_idx ON items (lower(name));

------------------------------------------------------------------------------------------------
-- The stock ledger. One row per movement, append-only.
------------------------------------------------------------------------------------------------

CREATE TYPE movement_kind AS ENUM ('receipt', 'issue', 'transfer', 'adjustment');

CREATE TABLE stock_movements (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id        integer       NOT NULL REFERENCES items (id),
  kind           movement_kind NOT NULL,
  -- receipt/issue/transfer: a positive amount. adjustment: a signed correction (+ found, - lost).
  quantity       integer       NOT NULL,
  -- receipt: where it arrived. issue: where it left. adjustment: where it was corrected.
  -- transfer: the source location.
  location_id    integer       NOT NULL REFERENCES locations (id),
  to_location_id integer       REFERENCES locations (id),   -- transfer destination only
  reason         text,                                      -- required for adjustments
  reference      text,                                      -- optional: PO, delivery note, job no.
  recorded_by    integer       NOT NULL REFERENCES users (id),
  recorded_at    timestamptz   NOT NULL DEFAULT now(),
  CONSTRAINT movement_quantity_sign CHECK (
    CASE WHEN kind = 'adjustment' THEN quantity <> 0 ELSE quantity > 0 END),
  CONSTRAINT movement_transfer_has_destination CHECK ((kind = 'transfer') = (to_location_id IS NOT NULL)),
  CONSTRAINT movement_transfer_distinct_locations CHECK (to_location_id IS DISTINCT FROM location_id),
  CONSTRAINT movement_adjustment_has_reason CHECK (
    kind <> 'adjustment' OR (reason IS NOT NULL AND length(btrim(reason)) > 0))
);
CREATE INDEX stock_movements_item_time_idx ON stock_movements (item_id, recorded_at, id);
CREATE INDEX stock_movements_time_idx ON stock_movements (recorded_at);
CREATE INDEX stock_movements_location_idx ON stock_movements (location_id);
CREATE INDEX stock_movements_to_location_idx ON stock_movements (to_location_id) WHERE to_location_id IS NOT NULL;

-- Every movement expressed as signed per-location effects. A transfer is one row in the ledger but
-- two effects here: minus at the source, plus at the destination. All stock figures come from this.
CREATE VIEW stock_effects AS
  SELECT id AS movement_id, item_id, location_id, kind, recorded_at,
         CASE WHEN kind IN ('issue', 'transfer') THEN -quantity ELSE quantity END AS delta
    FROM stock_movements
  UNION ALL
  SELECT id, item_id, to_location_id, kind, recorded_at, quantity
    FROM stock_movements
   WHERE kind = 'transfer';

CREATE VIEW item_location_stock AS
  SELECT item_id, location_id, sum(delta)::int AS on_hand
    FROM stock_effects
   GROUP BY item_id, location_id;

CREATE VIEW item_stock AS
  SELECT item_id, sum(delta)::int AS on_hand
    FROM stock_effects
   GROUP BY item_id;

------------------------------------------------------------------------------------------------
-- Item history: creation, every field change, archive/restore, and staff notes. Append-only.
------------------------------------------------------------------------------------------------

CREATE TYPE item_event_kind AS ENUM ('created', 'updated', 'archived', 'restored', 'note');

CREATE TABLE item_events (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id    integer         NOT NULL REFERENCES items (id),
  kind       item_event_kind NOT NULL,
  field      text,   -- 'updated' only: which field changed
  old_value  text,   -- display values (e.g. the category *name*), so history reads correctly
  new_value  text,   -- even after a category is later renamed
  body       text,   -- 'note' only
  actor_id   integer         NOT NULL REFERENCES users (id),
  created_at timestamptz     NOT NULL DEFAULT now(),
  CONSTRAINT item_event_update_has_field CHECK ((kind = 'updated') = (field IS NOT NULL)),
  CONSTRAINT item_event_note_has_body CHECK (
    (kind = 'note') = (body IS NOT NULL) AND (body IS NULL OR length(btrim(body)) > 0))
);
CREATE INDEX item_events_item_idx ON item_events (item_id, created_at, id);

------------------------------------------------------------------------------------------------
-- Low-stock alert dismissals. Whether an item is low is computed live from the ledger; the only
-- stored state is "a manager dismissed this item's current low-stock episode". When the item's
-- on-hand rises back above its reorder level the dismissal is cleared, so the next dip re-alerts.
------------------------------------------------------------------------------------------------

CREATE TABLE alert_dismissals (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id      integer     NOT NULL REFERENCES items (id),
  dismissed_by integer     NOT NULL REFERENCES users (id),
  dismissed_at timestamptz NOT NULL DEFAULT now(),
  cleared_at   timestamptz
);
CREATE UNIQUE INDEX alert_dismissals_one_active ON alert_dismissals (item_id) WHERE cleared_at IS NULL;

------------------------------------------------------------------------------------------------
-- Database-level guarantees. The app enforces these too (with friendlier messages); these triggers
-- make them true even for a bug in the app or someone with a SQL console.
------------------------------------------------------------------------------------------------

CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END
$$;

CREATE TRIGGER stock_movements_append_only BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER stock_movements_no_truncate BEFORE TRUNCATE ON stock_movements
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER item_events_append_only BEFORE UPDATE OR DELETE ON item_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER item_events_no_truncate BEFORE TRUNCATE ON item_events
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

-- No location may ever hold a negative quantity of an item. Checked after the row is in, so the
-- new movement is included in the sum. (The app locks the item row first, so two concurrent
-- movements cannot both pass this check against the same starting balance.)
CREATE FUNCTION check_non_negative_stock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  balance integer;
BEGIN
  IF NEW.kind = 'receipt' OR (NEW.kind = 'adjustment' AND NEW.quantity > 0) THEN
    RETURN NULL; -- these only ever add stock
  END IF;
  SELECT coalesce(sum(delta), 0) INTO balance
    FROM stock_effects
   WHERE item_id = NEW.item_id AND location_id = NEW.location_id;
  IF balance < 0 THEN
    RAISE EXCEPTION 'Movement would leave item % at location % with % on hand', NEW.item_id, NEW.location_id, balance
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE TRIGGER stock_movements_non_negative AFTER INSERT ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION check_non_negative_stock();
