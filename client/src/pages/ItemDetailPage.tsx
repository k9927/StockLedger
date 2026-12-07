import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, type ItemDetail, type Movement, type TimelineEvent } from '../api';
import { useAuth, useUser } from '../auth';
import { useApi } from '../hooks';
import { MovementForm } from '../components/MovementForm';
import { Empty, ErrorBanner, KindBadge, Loading, LowBadge, PageHeader, SignedQty, Where, fmtDateTime, fmtNum } from '../components/ui';

export function ItemDetailPage() {
  const { id } = useParams();
  const user = useUser();
  const { refreshAlerts } = useAuth();
  const item = useApi<ItemDetail>(`/items/${id}`);
  const movements = useApi<{ movements: Movement[] }>(`/items/${id}/movements`);
  const timeline = useApi<{ events: TimelineEvent[] }>(`/items/${id}/timeline`);
  const [tab, setTab] = useState<'movements' | 'timeline'>('movements');
  const [actionError, setActionError] = useState<string | null>(null);

  const reloadAll = () => {
    item.reload();
    movements.reload();
    timeline.reload();
    refreshAlerts();
  };

  const setArchived = async (archive: boolean) => {
    const verb = archive ? 'Archive' : 'Restore';
    if (archive && !confirm('Archive this item? It leaves day-to-day lists and no new movements can be recorded until it is restored. Its history is kept.')) return;
    setActionError(null);
    try {
      await api.post(`/items/${id}/${archive ? 'archive' : 'restore'}`);
      reloadAll();
    } catch (e) {
      setActionError(`${verb} failed: ${(e as Error).message}`);
    }
  };

  if (item.error) return <ErrorBanner error={item.error} />;
  const it = item.data;
  if (!it) return <Loading />;
  const isLow = !it.archived_at && it.on_hand <= it.reorder_level;

  return (
    <>
      <p className="breadcrumb">
        <Link to="/items">← Items</Link>
      </p>
      <PageHeader
        title={
          <>
            <span className="mono sku-title">{it.sku}</span> {it.name}
          </>
        }
        subtitle={
          <>
            {it.category_name} · unit: {it.unit}
            {it.archived_at && <span className="status status-muted"> Archived</span>}
          </>
        }
        actions={
          user.role === 'manager' && (
            <>
              <Link className="btn" to={`/items/${it.id}/edit`}>
                Edit
              </Link>
              {it.archived_at ? (
                <button className="btn" onClick={() => setArchived(false)}>
                  Restore
                </button>
              ) : (
                <button className="btn btn-danger-ghost" onClick={() => setArchived(true)}>
                  Archive
                </button>
              )}
            </>
          )
        }
      />
      <ErrorBanner error={actionError} />
      {it.description && <p className="description">{it.description}</p>}

      <div className="two-col">
        <section className="card">
          <div className="stock-headline">
            <div>
              <div className="stat-label">On hand, all locations</div>
              <div className={`stat-value ${isLow ? 'stat-critical' : ''}`}>
                {fmtNum(it.on_hand)} <span className="muted small">{it.unit}</span>
              </div>
            </div>
            <div>
              <div className="stat-label">Reorder level</div>
              <div className="stat-value">{fmtNum(it.reorder_level)}</div>
            </div>
            <div>{isLow && <LowBadge />}</div>
          </div>
          {isLow && it.alert_dismissed && (
            <p className="muted small">The low-stock alert for this item was dismissed. It returns if stock recovers above the reorder level and then drops again.</p>
          )}
          <table className="table compact">
            <thead>
              <tr>
                <th>Location</th>
                <th className="num">On hand</th>
              </tr>
            </thead>
            <tbody>
              {it.stock_by_location.map((s) => (
                <tr key={s.location_id} className={s.on_hand === 0 ? 'muted' : ''}>
                  <td>{s.name}</td>
                  <td className="num">{fmtNum(s.on_hand)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">Quantities are calculated from the movement ledger below; they are never typed in.</p>
        </section>

        <section className="card">
          <h2>Record a movement</h2>
          <MovementForm itemId={it.id} onRecorded={reloadAll} />
        </section>
      </div>

      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'movements'} className={tab === 'movements' ? 'active' : ''} onClick={() => setTab('movements')}>
          Movement history {movements.data && <span className="count">{movements.data.movements.length}</span>}
        </button>
        <button role="tab" aria-selected={tab === 'timeline'} className={tab === 'timeline' ? 'active' : ''} onClick={() => setTab('timeline')}>
          Timeline &amp; notes {timeline.data && <span className="count">{timeline.data.events.length}</span>}
        </button>
      </div>

      {tab === 'movements' ? (
        <MovementHistory movements={movements.data?.movements} error={movements.error} />
      ) : (
        <Timeline itemId={it.id} events={timeline.data?.events} error={timeline.error} onNote={timeline.reload} />
      )}
    </>
  );
}

/**
 * The full ledger for one item with the running total after each entry, so on-hand can be seen
 * being built up from movements. Oldest first by default (how a ledger reads); newest first is
 * one click away for long histories.
 */
function MovementHistory({ movements, error }: { movements?: Movement[]; error: string | null }) {
  const [newestFirst, setNewestFirst] = useState(false);
  if (error) return <ErrorBanner error={error} />;
  if (!movements) return <Loading />;
  if (movements.length === 0) return <Empty>No movements recorded yet.</Empty>;
  let running = 0;
  const rows = movements.map((m) => {
    running += m.kind === 'receipt' || m.kind === 'adjustment' ? m.quantity : m.kind === 'issue' ? -m.quantity : 0;
    return { m, running };
  });
  if (newestFirst) rows.reverse();
  return (
    <div className="card table-card">
      <div className="table-toolbar">
        <span className="muted small">{rows.length} movements</span>
        <label className="checkbox small">
          <input type="checkbox" checked={newestFirst} onChange={(e) => setNewestFirst(e.target.checked)} /> Newest first
        </label>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>When</th>
            <th>Kind</th>
            <th className="num">Qty</th>
            <th>Where</th>
            <th>Reason / reference</th>
            <th>Recorded by</th>
            <th className="num" title="Total across all locations after this movement">Total after</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ m, running }) => (
            <tr key={m.id}>
              <td className="nowrap">{fmtDateTime(m.recorded_at)}</td>
              <td>
                <KindBadge kind={m.kind} />
              </td>
              <td className="num">
                <SignedQty m={m} />
              </td>
              <td>
                <Where m={m} />
              </td>
              <td>
                {m.reason && <div>{m.reason}</div>}
                {m.reference && <div className="muted small">{m.reference}</div>}
              </td>
              <td>{m.recorded_by_name}</td>
              <td className="num">{fmtNum(running)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const FIELD_LABEL: Record<string, string> = {
  sku: 'SKU',
  name: 'name',
  description: 'description',
  unit: 'unit',
  reorder_level: 'reorder level',
  category: 'category',
};

function Timeline({ itemId, events, error, onNote }: { itemId: number; events?: TimelineEvent[]; error: string | null; onNote: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);

  const addNote = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNoteError(null);
    try {
      await api.post(`/items/${itemId}/notes`, { body: note });
      setNote('');
      onNote();
    } catch (err) {
      setNoteError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (error) return <ErrorBanner error={error} />;
  if (!events) return <Loading />;
  return (
    <div className="card">
      <ol className="timeline">
        {events.map((e) => (
          <li key={e.id} className={`timeline-event event-${e.kind}`}>
            <div className="timeline-meta">
              <strong>{e.actor_name}</strong> <span className="muted small">{e.actor_role === 'manager' ? 'manager' : 'staff'}</span>
              <span className="muted small"> · {fmtDateTime(e.created_at)}</span>
            </div>
            <div className="timeline-body">
              {e.kind === 'created' && 'Created the item'}
              {e.kind === 'archived' && 'Archived the item'}
              {e.kind === 'restored' && 'Restored the item'}
              {e.kind === 'updated' && (
                <>
                  Changed {FIELD_LABEL[e.field ?? ''] ?? e.field} from <del>{e.old_value || '(empty)'}</del> to <ins>{e.new_value || '(empty)'}</ins>
                </>
              )}
              {e.kind === 'note' && <blockquote>{e.body}</blockquote>}
            </div>
          </li>
        ))}
      </ol>
      <form className="note-form" onSubmit={addNote}>
        <label className="field">
          <span className="field-label">Add a note</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} placeholder="Anything the next person should know about this item" />
          <span className="field-hint">Notes become part of the permanent history and cannot be edited or deleted.</span>
        </label>
        <ErrorBanner error={noteError} />
        <button className="btn" disabled={busy || !note.trim()}>
          {busy ? 'Saving…' : 'Add note'}
        </button>
      </form>
    </div>
  );
}
