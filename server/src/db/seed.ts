import type { Db } from './client.js';
import { hashPassword } from '../auth/sessions.js';
import { lockSetup } from './migrate.js';

/*
 * Demo data: ten weeks of a small distributor's life, simulated day by day so the ledger is
 * internally consistent (no location ever goes negative, transfers only move what was there).
 * A handful of items have a "supplier delay" for the last three weeks, so they drain down into
 * the low-stock alerts. Deterministic: the same seed always produces the same story, shifted to
 * end at the moment the seed runs.
 */

export const DEMO_PASSWORD = 'demo1234';

const USERS = [
  { key: 'manager', email: 'manager@example.com', name: 'Morgan Reyes', role: 'manager' },
  { key: 'sam', email: 'sam@example.com', name: 'Sam Okafor', role: 'staff' },
  { key: 'priya', email: 'priya@example.com', name: 'Priya Nair', role: 'staff' },
  { key: 'lee', email: 'lee@example.com', name: 'Lee Chen', role: 'staff' },
] as const;
type UserKey = (typeof USERS)[number]['key'];

const LOCATIONS = [
  { key: 'WH', code: 'WH-MAIN', name: 'Main Warehouse', description: 'Receiving dock and bulk storage', share: 0 },
  { key: 'CITY', code: 'RT-CITY', name: 'City Centre Store', description: 'Retail counter, high footfall', share: 0.45 },
  { key: 'NORTH', code: 'RT-NORTH', name: 'Northside Store', description: 'Retail counter and trade desk', share: 0.35 },
  { key: 'SITE', code: 'SITE-HARBOUR', name: 'Harbour Project Site', description: 'Temporary store for the harbour fit-out', share: 0.2 },
] as const;
type LocKey = (typeof LOCATIONS)[number]['key'];

/** Who looks after where. Priya covers two stores; Northside has two people. */
const ASSIGNMENTS: [UserKey, LocKey][] = [
  ['sam', 'WH'],
  ['priya', 'CITY'],
  ['priya', 'NORTH'],
  ['lee', 'NORTH'],
  ['lee', 'SITE'],
];

/** Which staff member records issues at each outlet. */
const ISSUER: Record<Exclude<LocKey, 'WH'>, UserKey> = { CITY: 'priya', NORTH: 'priya', SITE: 'lee' };

const CATEGORIES = ['Fasteners', 'Electrical', 'Plumbing', 'Safety & PPE', 'Hand Tools', 'Adhesives & Sealants'];

// sku, name, unit, category, reorder level, typical weekly demand, supplier delay (weeks without deliveries, up to today)
const ITEMS: [string, string, string, string, number, number, number?][] = [
  ['FAS-M8-50', 'Hex bolt M8 x 50 mm, zinc (box of 100)', 'box', 'Fasteners', 15, 12],
  ['FAS-M8-NUT', 'Hex nut M8, zinc (box of 100)', 'box', 'Fasteners', 12, 10],
  ['FAS-WSH-M8', 'Flat washer M8 (box of 200)', 'box', 'Fasteners', 10, 8],
  ['FAS-SCR-4X40', 'Wood screw 4 x 40 mm (box of 200)', 'box', 'Fasteners', 25, 20],
  ['FAS-ANC-10', 'Masonry anchor 10 mm (box of 50)', 'box', 'Fasteners', 8, 6, 3],
  ['FAS-RIV-4', 'Pop rivet 4 mm, aluminium (box of 500)', 'box', 'Fasteners', 5, 4],
  ['ELE-CBL-2.5', 'Twin & earth cable 2.5 mm², 100 m drum', 'drum', 'Electrical', 5, 4],
  ['ELE-CBL-1.5', 'Twin & earth cable 1.5 mm², 100 m drum', 'drum', 'Electrical', 4, 3],
  ['ELE-SW-1G', 'One-gang light switch, white', 'each', 'Electrical', 30, 25],
  ['ELE-SKT-2G', 'Double socket outlet, white', 'each', 'Electrical', 35, 30],
  ['ELE-MCB-32', 'Circuit breaker 32 A, type B', 'each', 'Electrical', 10, 8, 2],
  ['ELE-TIE-200', 'Cable ties 200 mm (pack of 100)', 'pack', 'Electrical', 20, 15],
  ['ELE-LED-9W', 'LED bulb 9 W E27, warm white', 'each', 'Electrical', 50, 40],
  ['PLB-PPR-20', 'PPR pipe 20 mm x 4 m', 'length', 'Plumbing', 25, 20],
  ['PLB-ELB-20', 'PPR elbow 20 mm', 'each', 'Plumbing', 50, 40],
  ['PLB-VLV-15', 'Ball valve 15 mm, brass', 'each', 'Plumbing', 12, 10, 3],
  ['PLB-PTFE', 'PTFE thread tape 12 mm', 'roll', 'Plumbing', 40, 30],
  ['PLB-TRP-40', 'Sink trap 40 mm', 'each', 'Plumbing', 8, 6],
  ['PPE-GLV-L', 'Nitrile work gloves, size L', 'pair', 'Safety & PPE', 60, 50],
  ['PPE-GLV-M', 'Nitrile work gloves, size M', 'pair', 'Safety & PPE', 50, 40, 2],
  ['PPE-GOG', 'Safety goggles, anti-fog', 'each', 'Safety & PPE', 12, 10],
  ['PPE-HAT', 'Hard hat, white', 'each', 'Safety & PPE', 8, 5],
  ['PPE-VEST', 'Hi-vis vest, orange', 'each', 'Safety & PPE', 10, 8],
  ['PPE-EAR', 'Disposable ear plugs (box of 200)', 'box', 'Safety & PPE', 4, 3],
  ['TL-HAM-16', 'Claw hammer 16 oz', 'each', 'Hand Tools', 4, 3],
  ['TL-TAPE-5', 'Tape measure 5 m', 'each', 'Hand Tools', 6, 6],
  ['TL-SDR-SET', 'Screwdriver set, 6 piece', 'set', 'Hand Tools', 4, 3],
  ['TL-KNF', 'Utility knife with 10 blades', 'each', 'Hand Tools', 6, 5],
  ['TL-LVL-60', 'Spirit level 600 mm', 'each', 'Hand Tools', 3, 2],
  ['ADH-SIL-CLR', 'Silicone sealant, clear 300 ml', 'tube', 'Adhesives & Sealants', 30, 25],
  ['ADH-SIL-WHT', 'Silicone sealant, white 300 ml', 'tube', 'Adhesives & Sealants', 25, 20, 2],
  ['ADH-PU-FOAM', 'Expanding foam 750 ml', 'can', 'Adhesives & Sealants', 15, 12],
  ['ADH-EPX', 'Two-part epoxy 25 ml', 'each', 'Adhesives & Sealants', 8, 6],
  ['ADH-CA-20', 'Super glue 20 g', 'each', 'Adhesives & Sealants', 12, 10],
  ['FAS-SCR-4X35', 'Wood screw 4 x 35 mm (box of 200), discontinued', 'box', 'Fasteners', 10, 4],
];
const ARCHIVED_SKU = 'FAS-SCR-4X35';
const ARCHIVED_ON_DAY = 50;

const DAYS = 70;
const DAY_MS = 24 * 3600 * 1000;

/** Small deterministic PRNG (mulberry32), so every seed run tells the same story. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Movement {
  item: number;
  kind: 'receipt' | 'issue' | 'transfer' | 'adjustment';
  quantity: number;
  from: LocKey;
  to?: LocKey;
  reason?: string;
  reference?: string;
  by: UserKey;
  at: Date;
}

/** Day of the week (0 = Sunday) that today is in the simulated calendar; see the movement simulation. */
const SIM_TODAY_WEEKDAY = 1;

/** Loads the demo data only into a database with no users. Returns whether it did. Safe to call concurrently. */
export async function seedIfEmpty(db: Db): Promise<boolean> {
  const { rows } = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
  if (rows[0].n > 0) return false; // the common case, answered without taking the lock
  return seed(db, new Date(), { onlyIfEmpty: true });
}

export async function seed(db: Db, now = new Date(), opts: { onlyIfEmpty?: boolean } = {}): Promise<boolean> {
  const rand = rng(20261207);
  const startOfToday = new Date(now);
  startOfToday.setUTCHours(0, 0, 0, 0);
  const dayStart = (d: number) => new Date(startOfToday.getTime() - (DAYS - d) * DAY_MS);
  const at = (d: number, hour: number, minute = 0) => new Date(dayStart(d).getTime() + (hour * 60 + minute) * 60000);

  const passwordHash = await hashPassword(DEMO_PASSWORD);

  return db.tx(async (tx) => {
    if (opts.onlyIfEmpty) {
      // Another instance may be seeding right now: wait for it, then look again.
      await lockSetup(tx);
      const { rows } = await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
      if (rows[0].n > 0) return false;
    }

    // --- people, places, categories --------------------------------------------------------
    const userId = {} as Record<UserKey, number>;
    for (const u of USERS) {
      const { rows } = await tx.query<{ id: number }>(
        'INSERT INTO users (email, name, role, password_hash, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [u.email, u.name, u.role, passwordHash, at(0, 7)],
      );
      userId[u.key] = rows[0].id;
    }
    const locId = {} as Record<LocKey, number>;
    for (const l of LOCATIONS) {
      const { rows } = await tx.query<{ id: number }>(
        'INSERT INTO locations (code, name, description, created_at) VALUES ($1, $2, $3, $4) RETURNING id',
        [l.code, l.name, l.description, at(0, 7)],
      );
      locId[l.key] = rows[0].id;
    }
    for (const [u, l] of ASSIGNMENTS) {
      await tx.query('INSERT INTO location_assignments (user_id, location_id, assigned_by, assigned_at) VALUES ($1, $2, $3, $4)', [
        userId[u],
        locId[l],
        userId.manager,
        at(0, 7, 30),
      ]);
    }
    const catId = new Map<string, number>();
    for (const name of CATEGORIES) {
      const { rows } = await tx.query<{ id: number }>('INSERT INTO categories (name, created_at) VALUES ($1, $2) RETURNING id', [name, at(0, 7)]);
      catId.set(name, rows[0].id);
    }

    // --- items, each with its 'created' event ------------------------------------------------
    // A few items start with different values and are edited later in the story, so their
    // timelines show real field changes. ORIGINAL holds the starting values.
    const ORIGINAL: Record<string, { name?: string; reorder_level?: number; category?: string }> = {
      'ELE-TIE-200': { name: 'Cable ties 200 mm' },
      'PPE-GLV-L': { reorder_level: 40 },
      'TL-KNF': { category: 'Safety & PPE' },
      'PLB-VLV-15': { reorder_level: 8 },
    };
    const itemId: number[] = [];
    for (const [sku, name, unit, category, reorder] of ITEMS) {
      const o = ORIGINAL[sku] ?? {};
      const { rows } = await tx.query<{ id: number }>(
        `INSERT INTO items (sku, name, description, unit, reorder_level, category_id, created_by, created_at, updated_at)
         VALUES ($1, $2, '', $3, $4, $5, $6, $7, $7) RETURNING id`,
        [sku, o.name ?? name, unit, o.reorder_level ?? reorder, catId.get(o.category ?? category), userId.manager, at(0, 8)],
      );
      itemId.push(rows[0].id);
      await tx.query(`INSERT INTO item_events (item_id, kind, actor_id, created_at) VALUES ($1, 'created', $2, $3)`, [
        rows[0].id,
        userId.manager,
        at(0, 8),
      ]);
    }

    // --- simulate ten weeks of movements -----------------------------------------------------
    const stock = new Map<string, number>();
    const get = (i: number, l: LocKey) => stock.get(`${i}:${l}`) ?? 0;
    const add = (i: number, l: LocKey, q: number) => stock.set(`${i}:${l}`, get(i, l) + q);
    const moves: Movement[] = [];
    const outlets = LOCATIONS.filter((l) => l.share > 0);
    let po = 4100;

    const receive = (d: number, i: number, qty: number, reference: string) => {
      moves.push({ item: i, kind: 'receipt', quantity: qty, from: 'WH', reference, by: 'sam', at: at(d, 9, i % 50) });
      add(i, 'WH', qty);
    };
    const replenishOutlets = (d: number, hour: number) => {
      ITEMS.forEach(([sku, , , , , demand], i) => {
        if (sku === ARCHIVED_SKU && d > ARCHIVED_ON_DAY - 5) return;
        for (const o of outlets) {
          const target = Math.ceil(demand * o.share * 2);
          if (get(i, o.key) >= Math.ceil(target * 0.6)) continue;
          const qty = Math.min(get(i, 'WH'), target - get(i, o.key));
          if (qty <= 0) continue;
          moves.push({ item: i, kind: 'transfer', quantity: qty, from: 'WH', to: o.key, by: 'sam', at: at(d, hour, i % 50), reference: `TR-${d}` });
          add(i, 'WH', -qty);
          add(i, o.key, qty);
        }
      });
    };

    for (let d = 0; d < DAYS; d++) {
      // The weekly rhythm runs on a simulated calendar in which today is always a Monday, so the demo ends in the
      // same state whatever day it is seeded. On the real calendar, the delayed items went 22 to 28 days without a
      // delivery depending on the weekday, and a database seeded on a Tuesday had no low-stock alerts at all.
      const weekday = (((SIM_TODAY_WEEKDAY + d - DAYS) % 7) + 7) % 7; // 0 = Sunday
      if (d === 0) {
        ITEMS.forEach(([, , , , , demand], i) => receive(d, i, demand * 4, 'Opening stock count'));
        replenishOutlets(d, 11);
        continue;
      }
      if (weekday === 1) {
        // Monday delivery: top the warehouse up to about 3.5 weeks of demand.
        const ref = `PO-${po++}`;
        ITEMS.forEach(([sku, , , , , demand, delayWeeks], i) => {
          if (sku === ARCHIVED_SKU) return;
          if (delayWeeks && d >= DAYS - delayWeeks * 7) return; // supplier delay: nothing arrives
          const short = Math.ceil(demand * 3.5) - get(i, 'WH');
          if (short > demand) receive(d, i, Math.ceil(short / 5) * 5, ref);
        });
      }
      if (weekday === 2 || weekday === 5) replenishOutlets(d, 11);
      if (weekday === 0) continue; // closed on Sundays

      // Sales and site usage through the afternoon.
      for (const o of outlets) {
        if (o.key === 'SITE' && weekday === 6) continue;
        ITEMS.forEach(([sku, , , , , demand], i) => {
          if (sku === ARCHIVED_SKU && d >= ARCHIVED_ON_DAY) return; // archived items take no movements
          if (rand() > 0.55) return;
          const want = Math.max(1, Math.round(((demand * o.share) / 6) * (0.6 + rand() * 1.4) * 1.8));
          const qty = Math.min(want, get(i, o.key));
          if (qty <= 0) return;
          const job = o.key === 'SITE' ? `Job HB-${100 + (d % 9)}` : undefined;
          moves.push({ item: i, kind: 'issue', quantity: qty, from: o.key, by: ISSUER[o.key as keyof typeof ISSUER], at: at(d, 12 + Math.floor(rand() * 6), Math.floor(rand() * 60)), reference: job });
          add(i, o.key, -qty);
        });
      }
    }

    // A few cycle-count corrections, each with a reason.
    const adjust = (d: number, sku: string, loc: LocKey, qty: number, reason: string) => {
      const i = ITEMS.findIndex((it) => it[0] === sku);
      const q = qty < 0 ? -Math.min(-qty, get(i, loc)) : qty;
      if (q === 0) return;
      moves.push({ item: i, kind: 'adjustment', quantity: q, from: loc, reason, by: 'manager', at: at(d, 18, 15) });
      add(i, loc, q);
    };
    // Adjustments are appended after the day loop, so they must be dated after every simulated
    // movement for their item; day DAYS-1 at 18:15 is after that day's last issue.
    adjust(DAYS - 1, 'PPE-GOG', 'CITY', -2, 'Cycle count: two pairs found with cracked lenses, written off');
    adjust(DAYS - 1, 'FAS-M8-50', 'WH', 3, 'Cycle count: three boxes found on the wrong shelf');
    adjust(DAYS - 1, 'ADH-PU-FOAM', 'NORTH', -1, 'Can punctured in the stockroom');

    // Today: a morning of activity before "now", so the dashboard has something for today.
    const minutesSinceMidnight = Math.floor((now.getTime() - startOfToday.getTime()) / 60000);
    const window = Math.min(240, Math.max(30, minutesSinceMidnight - 5));
    const todays = [3, 9, 13, 18, 22, 29, 33, 0, 12, 19];
    todays.forEach((i, k) => {
      const o = outlets[k % outlets.length];
      const qty = Math.min(1 + (k % 3), get(i, o.key));
      if (qty <= 0) return;
      const when = new Date(now.getTime() - (window - Math.floor((window * k) / todays.length)) * 60000);
      moves.push({ item: i, kind: 'issue', quantity: qty, from: o.key, by: ISSUER[o.key as keyof typeof ISSUER], at: when });
      add(i, o.key, -qty);
    });

    // Insert in time order, in batches (one round trip per 400 rows instead of per row).
    moves.sort((a, b) => a.at.getTime() - b.at.getTime());
    for (let start = 0; start < moves.length; start += 400) {
      const batch = moves.slice(start, start + 400);
      const params: unknown[] = [];
      const tuples = batch.map((m) => {
        params.push(itemId[m.item], m.kind, m.quantity, locId[m.from], m.to ? locId[m.to] : null, m.reason ?? null, m.reference ?? null, userId[m.by], m.at);
        const n = params.length;
        return `(${Array.from({ length: 9 }, (_, k) => `$${n - 8 + k}`).join(', ')})`;
      });
      await tx.query(
        `INSERT INTO stock_movements (item_id, kind, quantity, location_id, to_location_id, reason, reference, recorded_by, recorded_at)
         VALUES ${tuples.join(', ')}`,
        params,
      );
    }

    // --- item history: edits, notes, an archived item ----------------------------------------
    const bySku = (sku: string) => itemId[ITEMS.findIndex((it) => it[0] === sku)];
    const event = (sku: string, d: number, hour: number, who: UserKey, fields: Record<string, unknown>) =>
      tx.query(
        `INSERT INTO item_events (item_id, kind, field, old_value, new_value, body, actor_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [bySku(sku), fields.kind, fields.field ?? null, fields.old ?? null, fields.new ?? null, fields.body ?? null, userId[who], at(d, hour)],
      );
    const edit = async (sku: string, d: number, field: string, column: string, oldV: string, newV: string, sqlValue: unknown) => {
      await tx.query(`UPDATE items SET ${column} = $2, updated_at = $3 WHERE id = $1`, [bySku(sku), sqlValue, at(d, 10)]);
      await event(sku, d, 10, 'manager', { kind: 'updated', field, old: oldV, new: newV });
    };

    await edit('ELE-TIE-200', 12, 'name', 'name', 'Cable ties 200 mm', 'Cable ties 200 mm (pack of 100)', 'Cable ties 200 mm (pack of 100)');
    await event('PPE-GLV-L', 20, 14, 'priya', { kind: 'note', body: 'Trade customers keep asking for size XL. Worth stocking?' });
    await edit('PPE-GLV-L', 23, 'reorder_level', 'reorder_level', '40', '60', 60);
    await edit('TL-KNF', 30, 'category', 'category_id', 'Safety & PPE', 'Hand Tools', catId.get('Hand Tools'));
    await event('ELE-CBL-2.5', 35, 9, 'sam', { kind: 'note', body: 'Supplier is moving cable deliveries to Mondays only from next month.' });
    await event('PLB-VLV-15', DAYS - 19, 9, 'manager', { kind: 'note', body: 'Supplier delay on brass valves: expecting stock back in about three weeks.' });
    await edit('PLB-VLV-15', DAYS - 19, 'reorder_level', 'reorder_level', '8', '12', 12);
    await event('PPE-GLV-M', DAYS - 3, 16, 'lee', { kind: 'note', body: 'Site crew used more than usual this week (new starters).' });

    await tx.query('UPDATE items SET archived_at = $2, updated_at = $2 WHERE id = $1', [bySku(ARCHIVED_SKU), at(ARCHIVED_ON_DAY, 9)]);
    await event(ARCHIVED_SKU, ARCHIVED_ON_DAY, 9, 'manager', { kind: 'note', body: 'Replaced by FAS-SCR-4X40. Selling through remaining stock is not worth it; archiving.' });
    await event(ARCHIVED_SKU, ARCHIVED_ON_DAY, 9, 'manager', { kind: 'archived' });

    // --- one dismissed alert, so the "dismissed" state is visible in the demo ---------------
    await tx.query(
      `INSERT INTO alert_dismissals (item_id, dismissed_by, dismissed_at)
       SELECT i.id, $2, $3 FROM items i LEFT JOIN item_stock s ON s.item_id = i.id
        WHERE i.id = $1 AND coalesce(s.on_hand, 0) <= i.reorder_level`,
      [bySku('FAS-ANC-10'), userId.manager, new Date(now.getTime() - 2 * 3600 * 1000)],
    );
    return true;
  });
}
