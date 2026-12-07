import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  t = await setup();
});
afterAll(() => t.db.close());

const csv = (agent: any, path: string, body: string) => agent.post(path).set('Content-Type', 'text/csv').send(body);

describe('bulk import (goal 7)', () => {
  it('imports every valid item row and names each failed row and why', async () => {
    const file = [
      'SKU,Name,Description,Unit,Reorder Level,Category',
      'bolt-1,Bolt,"Zinc, M8",each,5,parts', //               line 2: ok (category match is case-insensitive)
      'BOLT-2,,,each,5,Parts', //                              line 3: no name
      'BOLT-3,Bolt 3,,each,-1,Parts', //                       line 4: negative reorder level
      'BOLT-4,Bolt 4,,each,5,Gadgets', //                      line 5: unknown category
      'WIDGET,Dup of existing,,each,5,Parts', //               line 6: SKU exists already
      'BOLT-1,Dup in file,,each,5,Parts', //                   line 7: duplicate within the file
      'BOLT-5,Bolt 5,,box,10,Parts', //                        line 8: ok
      '', //                                                   blank line: skipped
      'BOLT-6,Bolt 6,a,b,c,each,5,Parts', //                   line 10: too many cells
    ].join('\n');
    const res = await csv(t.manager, '/api/import/items', file).expect(200);
    expect(res.body).toMatchObject({ total_rows: 8, imported: 2, failed: 6 });
    const byLine = Object.fromEntries(res.body.rows.map((r: any) => [r.line, [r.status, r.message]]));
    expect(byLine[2][0]).toBe('imported');
    expect(byLine[3]).toEqual(['failed', expect.stringMatching(/name/i)]);
    expect(byLine[4]).toEqual(['failed', expect.stringMatching(/negative/)]);
    expect(byLine[5]).toEqual(['failed', expect.stringMatching(/Unknown category "Gadgets"/)]);
    expect(byLine[6]).toEqual(['failed', expect.stringMatching(/already used/)]);
    expect(byLine[7]).toEqual(['failed', expect.stringMatching(/earlier in this file \(line 2\)/)]);
    expect(byLine[8][0]).toBe('imported');
    expect(byLine[10]).toEqual(['failed', expect.stringMatching(/more cell/)]);

    const bolt = (await t.manager.get('/api/items?q=BOLT-1').expect(200)).body.items[0];
    expect(bolt).toMatchObject({ sku: 'BOLT-1', name: 'Bolt' });
  });

  it('rejects the whole file only when it cannot be read or columns are missing', async () => {
    const res = await csv(t.manager, '/api/import/items', 'sku,name\nA,B').expect(400);
    expect(res.body.error.message).toMatch(/Missing required column\(s\): unit, reorder_level, category/);
  });

  it('is manager-only for items', async () => {
    await csv(t.whStaff, '/api/import/items', 'sku,name,unit,reorder_level,category\nX,X,each,1,Parts').expect(403);
  });

  it('imports receipts row by row through the same rules as a single receipt', async () => {
    const file = [
      'sku,location,quantity,reference',
      'WIDGET,WH,10,PO-1', //           ok, by location code
      'widget,warehouse,5,PO-2', //     ok, by location name, lower-case sku
      'WIDGET,STORE,5,PO-3', //         staff not assigned to STORE
      'NOPE,WH,5,', //                  unknown SKU
      'WIDGET,MARS,5,', //              unknown location
      'WIDGET,WH,0,', //                zero quantity
      'WIDGET,WH,two,', //              not a number
    ].join('\n');
    const res = await csv(t.whStaff, '/api/import/receipts', file).expect(200);
    expect(res.body).toMatchObject({ total_rows: 7, imported: 2, failed: 5 });
    expect(res.body.rows.map((r: any) => r.status)).toEqual(['imported', 'imported', 'failed', 'failed', 'failed', 'failed', 'failed']);
    expect(res.body.rows[2].message).toMatch(/not assigned to Store/);
    expect(res.body.rows[3].message).toMatch(/No item with SKU NOPE/);
    expect(res.body.rows[4].message).toMatch(/Unknown location/);
    expect(await t.onHand(t.ids.WH)).toBe(15);
  });

  it('refuses receipts for an archived item, per row', async () => {
    await t.manager.post(`/api/items/${t.ids.itemId}/archive`).expect(200);
    const res = await csv(t.manager, '/api/import/receipts', 'sku,location,quantity\nWIDGET,WH,1\nBOLT-5,WH,4').expect(200);
    expect(res.body.rows.map((r: any) => r.status)).toEqual(['failed', 'imported']);
    expect(res.body.rows[0].message).toMatch(/archived/);
    await t.manager.post(`/api/items/${t.ids.itemId}/restore`).expect(200);
  });
});

describe('stock position export (goal 7)', () => {
  it('exports every item with on-hand per location and a total', async () => {
    await t.move({ kind: 'transfer', location_id: t.ids.WH, to_location_id: t.ids.STORE, quantity: 6 }).expect(201);
    const res = await t.manager.get('/api/export/stock-position.csv').expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="stock-position-/);
    const lines = res.text.trim().split('\r\n');
    expect(lines[0]).toBe('sku,name,category,unit,reorder_level,status,OTHER,STORE,WH,total');
    expect(lines).toContain('WIDGET,Widget,Parts,each,10,active,0,6,9,15');
    expect(lines).toContain('BOLT-1,Bolt,Parts,each,5,active,0,0,0,0');
  });

  it('defuses spreadsheet formulas in exported text', async () => {
    await t.manager.post('/api/items').send({ sku: 'EVIL', name: '=HYPERLINK("x")', unit: 'each', reorder_level: 0, category_id: t.ids.categoryId }).expect(201);
    const res = await t.manager.get('/api/export/stock-position.csv').expect(200);
    expect(res.text).toContain(`EVIL,"'=HYPERLINK(""x"")"`);
  });
});
