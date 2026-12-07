import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, type Category } from '../api';
import { useApi } from '../hooks';
import { ErrorBanner, Loading, PageHeader } from '../components/ui';

export function CategoriesPage() {
  const { data, error, reload } = useApi<{ categories: Category[] }>('/categories');
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setActionError(null);
    try {
      await fn();
      reload();
      return true;
    } catch (e) {
      setActionError((e as Error).message);
      return false;
    }
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => api.post('/categories', { name }))) setName('');
  };
  const rename = async (e: FormEvent) => {
    e.preventDefault();
    if (editing && (await run(() => api.patch(`/categories/${editing.id}`, { name: editing.name })))) setEditing(null);
  };

  return (
    <>
      <PageHeader title="Categories" subtitle="The managed list items are filed under. Renaming is safe: item history keeps the name each change was made under." />
      <form className="card inline-form" onSubmit={add}>
        <div className="form-row">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New category name" required maxLength={60} aria-label="New category name" />
          <button className="btn btn-primary">Add category</button>
        </div>
      </form>
      <ErrorBanner error={error ?? actionError} />
      <div className="card table-card">
        {!data ? (
          <Loading />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th className="num">Items</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.categories.map((c) => (
                <tr key={c.id}>
                  <td>
                    {editing?.id === c.id ? (
                      <form className="form-row" onSubmit={rename}>
                        <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} autoFocus required maxLength={60} />
                        <button className="btn btn-small btn-primary">Save</button>
                        <button type="button" className="btn btn-small btn-ghost" onClick={() => setEditing(null)}>
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <Link to={`/items?category_id=${c.id}`}>{c.name}</Link>
                    )}
                  </td>
                  <td className="num">{c.item_count}</td>
                  <td className="num nowrap">
                    <button className="btn btn-ghost btn-small" onClick={() => setEditing({ id: c.id, name: c.name })}>
                      Rename
                    </button>
                    <button
                      className="btn btn-ghost btn-small"
                      disabled={c.item_count > 0}
                      title={c.item_count > 0 ? 'Only empty categories can be deleted' : undefined}
                      onClick={() => run(() => api.del(`/categories/${c.id}`))}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
