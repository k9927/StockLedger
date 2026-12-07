import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api, type Location } from '../api';
import { useUser } from '../auth';
import { useApi } from '../hooks';
import { ErrorBanner, Field, Loading, PageHeader, fmtNum } from '../components/ui';

export function LocationsPage() {
  const user = useUser();
  const { data, error, reload } = useApi<{ locations: Location[] }>('/locations');

  return (
    <>
      <PageHeader title="Locations" subtitle={user.role === 'manager' ? 'Assign staff to locations on the Users page.' : undefined} />
      <ErrorBanner error={error} />
      {user.role === 'manager' && <NewLocation onCreated={reload} />}
      <div className="card table-card">
        {!data ? (
          !error && <Loading />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th className="num">Items in stock</th>
                <th className="num">Units on hand</th>
                <th>Staff assigned</th>
              </tr>
            </thead>
            <tbody>
              {data.locations.map((l) => (
                <tr key={l.id} className={user.locationIds.includes(l.id) ? 'highlight' : ''}>
                  <td className="mono">{l.code}</td>
                  <td>
                    <Link to={`/items?location_id=${l.id}`}>{l.name}</Link>
                    {l.description && <div className="muted small">{l.description}</div>}
                  </td>
                  <td className="num">{fmtNum(l.items_in_stock)}</td>
                  <td className="num">{fmtNum(l.units_on_hand)}</td>
                  <td>{l.staff.length ? l.staff.map((s) => s.name).join(', ') : <span className="muted">None (managers only)</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {user.role === 'staff' && <p className="muted small">Highlighted rows are the locations you are assigned to and can record movements at.</p>}
    </>
  );
}

function NewLocation({ onCreated }: { onCreated: () => void }) {
  const [form, setForm] = useState({ code: '', name: '', description: '' });
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFields({});
    try {
      await api.post('/locations', form);
      setForm({ code: '', name: '', description: '' });
      onCreated();
    } catch (err) {
      setError((err as Error).message);
      if (err instanceof ApiError && err.details?.fields) setFields(err.details.fields);
    }
  };

  return (
    <form className="card inline-form" onSubmit={submit}>
      <h2>New location</h2>
      <div className="form-row">
        <Field label="Code" error={fields.code} hint="Short, used in CSV files">
          <input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required className="mono" placeholder="RT-EAST" />
        </Field>
        <Field label="Name" error={fields.name}>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required placeholder="Eastside Store" />
        </Field>
        <Field label="Description (optional)">
          <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <button className="btn btn-primary align-end">Add location</button>
      </div>
      <ErrorBanner error={error} />
    </form>
  );
}
