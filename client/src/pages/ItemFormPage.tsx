import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError, api, type Category, type ItemDetail } from '../api';
import { useAuth } from '../auth';
import { useApi } from '../hooks';
import { ErrorBanner, Field, Loading, PageHeader } from '../components/ui';

const EMPTY = { sku: '', name: '', description: '', unit: 'each', reorder_level: '0', category_id: '' };

/** Create (no :id) or edit (with :id). On edit only changed fields are sent, so the timeline stays exact. */
export function ItemFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const { refreshAlerts } = useAuth();
  const { data: cats } = useApi<{ categories: Category[] }>('/categories');
  const { data: existing } = useApi<ItemDetail>(editing ? `/items/${id}` : null);

  const [form, setForm] = useState(EMPTY);
  const [original, setOriginal] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!existing) return;
    const v = {
      sku: existing.sku,
      name: existing.name,
      description: existing.description,
      unit: existing.unit,
      reorder_level: String(existing.reorder_level),
      category_id: String(existing.category_id),
    };
    setForm(v);
    setOriginal(v);
  }, [existing]);

  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    try {
      if (editing) {
        const changed = Object.fromEntries(Object.entries(form).filter(([k, v]) => v !== original[k as keyof typeof EMPTY]));
        if (Object.keys(changed).length) await api.patch(`/items/${id}`, changed);
        refreshAlerts();
        navigate(`/items/${id}`);
      } else {
        const created = await api.post<ItemDetail>('/items', form);
        refreshAlerts();
        navigate(`/items/${created.id}`);
      }
    } catch (err) {
      setError((err as Error).message);
      if (err instanceof ApiError && err.details?.fields) setFields(err.details.fields);
    } finally {
      setBusy(false);
    }
  };

  if (editing && !existing) return <Loading />;

  return (
    <>
      <p className="breadcrumb">
        <Link to={editing ? `/items/${id}` : '/items'}>← {editing ? 'Back to item' : 'Items'}</Link>
      </p>
      <PageHeader title={editing ? `Edit ${existing?.sku}` : 'New item'} subtitle={editing ? 'Every change is recorded in the item timeline with the old and new value.' : undefined} />
      <form className="card form-card" onSubmit={submit}>
        <ErrorBanner error={error} />
        <div className="form-row">
          <Field label="SKU" error={fields.sku} hint="Letters, digits and . _ / - ; stored in upper case">
            <input value={form.sku} onChange={set('sku')} required maxLength={40} className="mono" autoFocus={!editing} />
          </Field>
          <Field label="Category" error={fields.category_id} hint={<Link to="/categories">Manage categories</Link>}>
            <select value={form.category_id} onChange={set('category_id')} required>
              <option value="">Choose…</option>
              {cats?.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Name" error={fields.name}>
          <input value={form.name} onChange={set('name')} required maxLength={200} />
        </Field>
        <Field label="Description" error={fields.description}>
          <textarea value={form.description} onChange={set('description')} rows={3} maxLength={2000} />
        </Field>
        <div className="form-row">
          <Field label="Unit of measure" error={fields.unit} hint="e.g. each, box, pair, m">
            <input value={form.unit} onChange={set('unit')} required maxLength={30} />
          </Field>
          <Field label="Reorder level" error={fields.reorder_level} hint="Alert when total on hand is at or below this">
            <input type="number" min={0} step={1} value={form.reorder_level} onChange={set('reorder_level')} required />
          </Field>
        </div>
        <div className="actions">
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Create item'}
          </button>
          <Link className="btn btn-ghost" to={editing ? `/items/${id}` : '/items'}>
            Cancel
          </Link>
        </div>
      </form>
    </>
  );
}
