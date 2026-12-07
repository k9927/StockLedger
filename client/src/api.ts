// Thin fetch wrapper plus the shapes the API returns. Field names are snake_case end to end,
// matching the database columns, so there is no mapping layer to keep in sync.

export type Role = 'manager' | 'staff';
export type MovementKind = 'receipt' | 'issue' | 'transfer' | 'adjustment';

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
  locationIds: number[];
}

export interface Category {
  id: number;
  name: string;
  item_count: number;
}

export interface Location {
  id: number;
  code: string;
  name: string;
  description: string;
  units_on_hand: number;
  items_in_stock: number;
  staff: { id: number; name: string }[];
}

export interface ItemRow {
  id: number;
  sku: string;
  name: string;
  unit: string;
  reorder_level: number;
  category_id: number;
  category_name: string;
  archived_at: string | null;
  on_hand: number;
  is_low: boolean;
  location_on_hand?: number;
}

export interface ItemDetail extends Omit<ItemRow, 'is_low' | 'location_on_hand'> {
  description: string;
  created_at: string;
  updated_at: string;
  created_by_name: string;
  alert_dismissed: boolean;
  stock_by_location: { location_id: number; code: string; name: string; on_hand: number }[];
}

export interface Movement {
  id: number;
  item_id: number;
  sku: string;
  item_name: string;
  unit: string;
  kind: MovementKind;
  quantity: number;
  location_id: number;
  location_name: string;
  to_location_id: number | null;
  to_location_name: string | null;
  reason: string | null;
  reference: string | null;
  recorded_by_name: string;
  recorded_at: string;
}

export interface TimelineEvent {
  id: number;
  kind: 'created' | 'updated' | 'archived' | 'restored' | 'note';
  field: string | null;
  old_value: string | null;
  new_value: string | null;
  body: string | null;
  created_at: string;
  actor_name: string;
  actor_role: Role;
}

export interface Alert {
  item_id: number;
  sku: string;
  name: string;
  unit: string;
  reorder_level: number;
  category_name: string;
  on_hand: number;
  dismissed_at: string | null;
  dismissed_by_name: string | null;
}

export interface ImportReport {
  total_rows: number;
  imported: number;
  failed: number;
  rows: { line: number; status: 'imported' | 'failed'; key: string; message: string }[];
}

export interface Page<T> {
  total: number;
  page: number;
  page_size: number;
  items: T[];
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: { fields?: Record<string, string>; [k: string]: unknown },
  ) {
    super(message);
  }
}

/** Called on any 401 so the app can drop back to the login screen. */
let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

async function request<T>(method: string, path: string, body?: unknown, contentType = 'application/json'): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': contentType },
    body: body === undefined ? undefined : contentType === 'application/json' ? JSON.stringify(body) : (body as string),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/login')) onUnauthorized();
    const err = data?.error ?? {};
    throw new ApiError(res.status, err.code ?? 'error', err.message ?? `Request failed (${res.status})`, err.details);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
  postCsv: <T>(path: string, csv: string) => request<T>('POST', path, csv, 'text/csv'),
};

/** Builds a query string, leaving out empty values. */
export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}
