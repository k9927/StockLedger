import { useState } from 'react';
import { Link } from 'react-router-dom';
import { qs, type Location, type Movement } from '../api';
import { useApi } from '../hooks';
import { MovementForm } from '../components/MovementForm';
import { Empty, ErrorBanner, KindBadge, Loading, PageHeader, Pagination, SignedQty, Where, fmtDateTime } from '../components/ui';

const PAGE_SIZE = 50;

export function MovementsPage() {
  const [locationId, setLocationId] = useState('');
  const [kind, setKind] = useState('');
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(true);
  const { data, error, loading, reload } = useApi<{ movements: Movement[]; total: number; page: number; page_size: number }>(
    `/movements${qs({ location_id: locationId, kind, page, page_size: PAGE_SIZE })}`,
  );
  const { data: locs } = useApi<{ locations: Location[] }>('/locations');

  return (
    <>
      <PageHeader
        title="Movements"
        subtitle="The stock ledger, newest first. Entries are permanent: a mistake is corrected with a new movement, never by editing an old one."
        actions={
          <button className="btn" onClick={() => setShowForm((v) => !v)}>
            {showForm ? 'Hide form' : 'Record a movement'}
          </button>
        }
      />

      {showForm && (
        <section className="card">
          <h2>Record a movement</h2>
          <MovementForm
            onRecorded={() => {
              setPage(1);
              reload();
            }}
          />
        </section>
      )}

      <div className="filters card">
        <select
          value={locationId}
          onChange={(e) => {
            setLocationId(e.target.value);
            setPage(1);
          }}
          aria-label="Location"
        >
          <option value="">All locations</option>
          {locs?.locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <select
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            setPage(1);
          }}
          aria-label="Kind"
        >
          <option value="">All kinds</option>
          <option value="receipt">Receipts</option>
          <option value="issue">Issues</option>
          <option value="transfer">Transfers</option>
          <option value="adjustment">Adjustments</option>
        </select>
      </div>

      <ErrorBanner error={error} />
      <div className={`card table-card ${loading ? 'is-loading' : ''}`}>
        {!data ? (
          !error && <Loading />
        ) : data.movements.length === 0 ? (
          <Empty>No movements match.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>Item</th>
                <th>Kind</th>
                <th className="num">Qty</th>
                <th>Where</th>
                <th>Reason / reference</th>
                <th>Recorded by</th>
              </tr>
            </thead>
            <tbody>
              {data.movements.map((m) => (
                <tr key={m.id}>
                  <td className="nowrap">{fmtDateTime(m.recorded_at)}</td>
                  <td>
                    <Link to={`/items/${m.item_id}`} className="mono">
                      {m.sku}
                    </Link>{' '}
                    <span className="muted small">{m.item_name}</span>
                  </td>
                  <td>
                    <KindBadge kind={m.kind} />
                  </td>
                  <td className="num">
                    <SignedQty m={m} /> <span className="muted small">{m.unit}</span>
                  </td>
                  <td>
                    <Where m={m} />
                  </td>
                  <td>
                    {m.reason && <div>{m.reason}</div>}
                    {m.reference && <div className="muted small">{m.reference}</div>}
                  </td>
                  <td>{m.recorded_by_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={setPage} />}
      </div>
    </>
  );
}
