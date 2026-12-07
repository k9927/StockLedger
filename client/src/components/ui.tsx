import type { ReactNode } from 'react';
import type { Movement, MovementKind } from '../api';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const dateOnly = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
export const fmtDateTime = (iso: string) => dateTime.format(new Date(iso));
export const fmtDate = (iso: string) => dateOnly.format(new Date(iso));
export const fmtNum = (n: number) => n.toLocaleString();

export function ErrorBanner({ error }: { error: string | null | undefined }) {
  if (!error) return null;
  return (
    <div className="banner banner-error" role="alert">
      {error}
    </div>
  );
}

export function Loading({ what = 'Loading' }: { what?: string }) {
  return <div className="muted pad">{what}…</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </header>
  );
}

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className={`field ${error ? 'has-error' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

const KIND_LABEL: Record<MovementKind, string> = {
  receipt: 'Receipt',
  issue: 'Issue',
  transfer: 'Transfer',
  adjustment: 'Adjustment',
};
export function KindBadge({ kind }: { kind: MovementKind }) {
  return <span className={`kind kind-${kind}`}>{KIND_LABEL[kind]}</span>;
}

/** How a movement changes stock, written out: "+20", "−5", "12", "−2". */
export function SignedQty({ m }: { m: Pick<Movement, 'kind' | 'quantity'> }) {
  const sign = m.kind === 'receipt' || (m.kind === 'adjustment' && m.quantity > 0) ? '+' : m.kind === 'transfer' ? '' : '−';
  return (
    <span className={`qty qty-${m.kind === 'transfer' ? 'neutral' : sign === '+' ? 'in' : 'out'}`}>
      {sign}
      {fmtNum(Math.abs(m.quantity))}
    </span>
  );
}

export function Where({ m }: { m: Pick<Movement, 'kind' | 'location_name' | 'to_location_name'> }) {
  if (m.kind === 'transfer') {
    return (
      <span>
        {m.location_name} <span className="muted">→</span> {m.to_location_name}
      </span>
    );
  }
  return <span>{m.location_name}</span>;
}

export function LowBadge() {
  return (
    <span className="status status-critical" title="At or below reorder level">
      <span aria-hidden>▼</span> Low
    </span>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="pagination">
      <span className="muted">
        {total === 0 ? 'No matches' : `${fmtNum(from)}–${fmtNum(to)} of ${fmtNum(total)} ${total === 1 ? 'match' : 'matches'}`}
      </span>
      <div className="pagination-buttons">
        <button className="btn btn-ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          ← Previous
        </button>
        <span className="muted">
          Page {page} of {pages}
        </span>
        <button className="btn btn-ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Next →
        </button>
      </div>
    </div>
  );
}
