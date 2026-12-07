import { Router } from 'express';
import type { Db } from '../db/client.js';
import { badRequest, parse } from '../lib/errors.js';
import { currentUser, requireManager } from '../auth/middleware.js';
import { createItemTx, itemFields } from '../services/items.js';
import { movementInput, recordMovement } from '../services/ledger.js';
import { csvLine, readCsv, rowErrorMessage, summarise, type RowResult } from '../services/csv.js';

export function importExportRoutes(db: Db) {
  const r = Router();

  /**
   * Items CSV: sku,name,description,unit,reorder_level,category  (description optional)
   * Category is matched by name against the managed list; unknown categories fail the row rather
   * than being created, so a typo cannot quietly add a new category.
   */
  r.post('/import/items', requireManager, async (req, res) => {
    const rows = readCsv(req.body, ['sku', 'name', 'unit', 'reorder_level', 'category']);
    const actor = currentUser(req);
    const { rows: cats } = await db.query<{ id: number; name: string }>('SELECT id, name FROM categories');
    const categoryByName = new Map(cats.map((c) => [c.name.toLowerCase(), c.id]));
    const firstLineForSku = new Map<string, number>();
    const results: RowResult[] = [];

    for (const { line, values } of rows) {
      const key = values.sku?.trim().toUpperCase() ?? '';
      try {
        if (values.__extra) throw badRequest(`Row has ${values.__extra} more cell(s) than the header — is there an unquoted comma?`);
        const categoryId = categoryByName.get(values.category.trim().toLowerCase());
        if (values.category.trim() && !categoryId) {
          throw badRequest(`Unknown category "${values.category}". Create it first or use one of: ${cats.map((c) => c.name).join(', ')}`);
        }
        const input = parse(itemFields, { ...values, category_id: categoryId });
        const seenOn = firstLineForSku.get(input.sku);
        if (seenOn) throw badRequest(`SKU ${input.sku} appears earlier in this file (line ${seenOn})`);
        firstLineForSku.set(input.sku, line);
        // Each row is its own transaction: a failure rolls back that row only.
        await db.tx((tx) => createItemTx(tx, actor, input));
        results.push({ line, status: 'imported', key, message: `Created ${input.sku}` });
      } catch (err) {
        results.push({ line, status: 'failed', key, message: rowErrorMessage(err) });
      }
    }
    res.json(summarise(results));
  });

  /**
   * Receipts CSV: sku,location,quantity,reference  (reference optional; location = code or name)
   * Every row goes through recordMovement, so staff can import receipts only at their own
   * locations, archived items are refused, and so on, exactly as for a single receipt.
   */
  r.post('/import/receipts', async (req, res) => {
    const rows = readCsv(req.body, ['sku', 'location', 'quantity']);
    const actor = currentUser(req);
    const { rows: items } = await db.query<{ id: number; sku: string }>('SELECT id, sku FROM items');
    const { rows: locs } = await db.query<{ id: number; code: string; name: string }>('SELECT id, code, name FROM locations');
    const itemBySku = new Map(items.map((i) => [i.sku, i.id]));
    const locationByKey = new Map<string, number>();
    for (const l of locs) {
      locationByKey.set(l.code.toLowerCase(), l.id);
      locationByKey.set(l.name.toLowerCase(), l.id);
    }
    const results: RowResult[] = [];

    for (const { line, values } of rows) {
      const key = values.sku?.trim().toUpperCase() ?? '';
      try {
        if (values.__extra) throw badRequest(`Row has ${values.__extra} more cell(s) than the header — is there an unquoted comma?`);
        if (!key) throw badRequest('SKU is required');
        const itemId = itemBySku.get(key);
        if (!itemId) throw badRequest(`No item with SKU ${key}`);
        const locationId = locationByKey.get(values.location.trim().toLowerCase());
        if (!locationId) throw badRequest(`Unknown location "${values.location}"`);
        const input = parse(movementInput, {
          kind: 'receipt',
          item_id: itemId,
          location_id: locationId,
          quantity: values.quantity,
          reference: values.reference,
        });
        await recordMovement(db, actor, input);
        results.push({ line, status: 'imported', key, message: `Received ${input.quantity}` });
      } catch (err) {
        results.push({ line, status: 'failed', key, message: rowErrorMessage(err) });
      }
    }
    res.json(summarise(results));
  });

  /** Current stock position: one row per item, one column per location, plus a total. */
  r.get('/export/stock-position.csv', async (_req, res) => {
    const { rows: locs } = await db.query<{ id: number; code: string }>('SELECT id, code FROM locations ORDER BY name');
    const { rows: items } = await db.query<{
      id: number; sku: string; name: string; category: string; unit: string; reorder_level: number; archived: boolean;
    }>(
      `SELECT i.id, i.sku, i.name, c.name AS category, i.unit, i.reorder_level, (i.archived_at IS NOT NULL) AS archived
         FROM items i JOIN categories c ON c.id = i.category_id ORDER BY i.sku`,
    );
    const { rows: stock } = await db.query<{ item_id: number; location_id: number; on_hand: number }>(
      'SELECT item_id, location_id, on_hand FROM item_location_stock',
    );
    const qty = new Map(stock.map((s) => [`${s.item_id}:${s.location_id}`, s.on_hand]));

    const lines = [csvLine(['sku', 'name', 'category', 'unit', 'reorder_level', 'status', ...locs.map((l) => l.code), 'total'])];
    for (const i of items) {
      const perLocation = locs.map((l) => qty.get(`${i.id}:${l.id}`) ?? 0);
      const total = perLocation.reduce((a, b) => a + b, 0);
      lines.push(csvLine([i.sku, i.name, i.category, i.unit, i.reorder_level, i.archived ? 'archived' : 'active', ...perLocation, total]));
    }
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="stock-position-${stamp}.csv"`);
    res.send(lines.join('\r\n') + '\r\n');
  });

  return r;
}
