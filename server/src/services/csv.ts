import { parse as parseCsv } from 'csv-parse/sync';
import { AppError, badRequest } from '../lib/errors.js';

export const MAX_IMPORT_ROWS = 5000;

export interface CsvRow {
  /** Line number in the file as a spreadsheet would show it (header is line 1). */
  line: number;
  values: Record<string, string>;
}

export interface RowResult {
  line: number;
  status: 'imported' | 'failed';
  key: string; // what the row is about (SKU), so the report is readable without the file open
  message: string;
}

export interface ImportReport {
  total_rows: number;
  imported: number;
  failed: number;
  rows: RowResult[];
}

const normaliseHeader = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, '_');

/**
 * Reads a CSV upload into header-keyed rows. Only a file we cannot read at all (bad quoting, no
 * header, missing required columns) is rejected as a whole; everything else is left for per-row
 * validation so one bad line never sinks the rest.
 */
export function readCsv(text: unknown, requiredColumns: string[]): CsvRow[] {
  if (typeof text !== 'string' || text.trim() === '') throw badRequest('Upload a non-empty CSV file (Content-Type: text/csv)');

  let records: { record: string[]; info: { lines: number } }[];
  try {
    // With info: true each record comes back as { record, info }; the library's types miss that.
    records = parseCsv(text, { bom: true, info: true, relax_column_count: true, skip_empty_lines: true, trim: true }) as unknown as typeof records;
  } catch (err) {
    throw badRequest(`Could not read the CSV file: ${(err as Error).message}`);
  }
  if (records.length === 0) throw badRequest('The CSV file is empty');

  const header = records[0].record.map(normaliseHeader);
  const missing = requiredColumns.filter((c) => !header.includes(c));
  if (missing.length) {
    throw badRequest(`Missing required column(s): ${missing.join(', ')}. Expected header: ${requiredColumns.join(',')}`);
  }
  const body = records.slice(1);
  if (body.length > MAX_IMPORT_ROWS) throw badRequest(`Too many rows (${body.length}); the limit is ${MAX_IMPORT_ROWS} per file`);

  return body.map(({ record, info }) => {
    const values: Record<string, string> = {};
    header.forEach((h, i) => (values[h] = record[i] ?? ''));
    // A row with more cells than the header almost always means an unquoted comma in a value.
    if (record.length > header.length) values.__extra = String(record.length - header.length);
    return { line: info.lines, values };
  });
}

/** Turns an expected per-row failure into a message; anything unexpected is rethrown. */
export function rowErrorMessage(err: unknown): string {
  if (err instanceof AppError) return err.message;
  const code = (err as { code?: unknown })?.code;
  if (typeof code === 'string' && code.startsWith('23')) return (err as Error).message; // constraint violation
  throw err;
}

export function summarise(rows: RowResult[]): ImportReport {
  const imported = rows.filter((r) => r.status === 'imported').length;
  return { total_rows: rows.length, imported, failed: rows.length - imported, rows };
}

/** CSV cell for export. Text that a spreadsheet would run as a formula is defused with a quote. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csvLine = (cells: unknown[]) => cells.map(csvCell).join(',');
