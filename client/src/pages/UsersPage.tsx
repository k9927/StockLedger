import { useState, type FormEvent } from 'react';
import { ApiError, api, type Location, type Role } from '../api';
import { useApi } from '../hooks';
import { ErrorBanner, Field, Loading, PageHeader } from '../components/ui';

interface UserRow {
  id: number;
  email: string;
  name: string;
  role: Role;
  location_ids: number[];
}

export function UsersPage() {
  const { data, error, reload } = useApi<{ users: UserRow[] }>('/users');
  const { data: locs } = useApi<{ locations: Location[] }>('/locations');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedFor, setSavedFor] = useState<number | null>(null);

  const toggle = async (u: UserRow, locationId: number) => {
    const next = u.location_ids.includes(locationId) ? u.location_ids.filter((id) => id !== locationId) : [...u.location_ids, locationId];
    setSaveError(null);
    try {
      await api.put(`/users/${u.id}/locations`, { location_ids: next });
      setSavedFor(u.id);
      reload();
    } catch (e) {
      setSaveError((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader
        title="Users & assignments"
        subtitle="Staff can record receipts, issues and transfers only at the locations ticked here. Managers act at every location."
      />
      <ErrorBanner error={error ?? saveError} />
      <div className="card table-card">
        {!data || !locs ? (
          <Loading />
        ) : (
          <table className="table assignment-table">
            <thead>
              <tr>
                <th>User</th>
                <th>Role</th>
                {locs.locations.map((l) => (
                  <th key={l.id} className="center" title={l.name}>
                    {l.code}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td>
                    {u.name}
                    <div className="muted small">{u.email}</div>
                  </td>
                  <td>{u.role === 'manager' ? 'Manager' : 'Staff'}</td>
                  {locs.locations.map((l) => (
                    <td key={l.id} className="center">
                      {u.role === 'manager' ? (
                        <span className="muted" title="Managers act at every location">
                          all
                        </span>
                      ) : (
                        <input
                          type="checkbox"
                          aria-label={`${u.name} assigned to ${l.name}`}
                          checked={u.location_ids.includes(l.id)}
                          onChange={() => toggle(u, l.id)}
                        />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {savedFor && <p className="muted small pad">Saved. Changes apply to the user's next request.</p>}
      </div>
      <NewUser onCreated={reload} />
    </>
  );
}

function NewUser({ onCreated }: { onCreated: () => void }) {
  const blank = { name: '', email: '', role: 'staff' as Role, password: '' };
  const [form, setForm] = useState(blank);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFields({});
    try {
      await api.post('/users', form);
      setForm(blank);
      onCreated();
    } catch (err) {
      setError((err as Error).message);
      if (err instanceof ApiError && err.details?.fields) setFields(err.details.fields);
    }
  };

  return (
    <form className="card inline-form" onSubmit={submit}>
      <h2>Add a user</h2>
      <div className="form-row">
        <Field label="Name" error={fields.name}>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        </Field>
        <Field label="Email" error={fields.email}>
          <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
        </Field>
        <Field label="Role">
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
            <option value="staff">Warehouse staff</option>
            <option value="manager">Inventory manager</option>
          </select>
        </Field>
        <Field label="Initial password" error={fields.password} hint="At least 8 characters; share it with them directly">
          <input type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={8} />
        </Field>
        <button className="btn btn-primary align-end">Add user</button>
      </div>
      <ErrorBanner error={error} />
    </form>
  );
}
