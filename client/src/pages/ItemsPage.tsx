import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { qs, type Category, type ItemRow, type Location, type Page } from '../api';
import { useUser } from '../auth';
import { useApi } from '../hooks';
import { Empty, ErrorBanner, Loading, LowBadge, PageHeader, Pagination, fmtNum } from '../components/ui';

type SortKey = 'name' | 'sku' | 'on_hand' | 'reorder_level';
const PAGE_SIZE = 25;

/**
 * The filters live in the URL, so a filtered view can be bookmarked or linked to (the dashboard
 * links to ?low=true) and Back works. Every change is a new server query; nothing is filtered here.
 */
export function ItemsPage() {
  const user = useUser();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const filters = {
    q,
    category_id: params.get('category_id') ?? '',
    location_id: params.get('location_id') ?? '',
    status: params.get('status') ?? 'active',
    low: params.get('low') === 'true',
    sort: (params.get('sort') as SortKey) ?? 'name',
    dir: params.get('dir') ?? 'asc',
    page: Number(params.get('page') ?? 1),
  };

  // Type freely; the query only goes out once typing pauses.
  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);
  useEffect(() => {
    if (search === q) return;
    const t = setTimeout(() => update({ q: search }), 250);
    return () => clearTimeout(t);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (patch: Record<string, string | boolean | number>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === '' || v === false || (k === 'status' && v === 'active')) next.delete(k);
      else next.set(k, String(v));
    }
    if (!('page' in patch)) next.delete('page'); // any filter change goes back to page 1
    setParams(next, { replace: true });
  };

  // Clicking the current sort column flips direction; a new column starts ascending.
  const sortBy = (key: SortKey) => update({ sort: key, dir: filters.sort === key && filters.dir === 'asc' ? 'desc' : 'asc' });

  const { data, error, loading } = useApi<Page<ItemRow>>(
    `/items${qs({ ...filters, page_size: PAGE_SIZE })}`,
  );
  const { data: cats } = useApi<{ categories: Category[] }>('/categories');
  const { data: locs } = useApi<{ locations: Location[] }>('/locations');
  const locationName = locs?.locations.find((l) => String(l.id) === filters.location_id)?.name;

  const SortHeader = ({ k, children, num }: { k: SortKey; children: string; num?: boolean }) => (
    <th className={num ? 'num' : undefined} aria-sort={filters.sort === k ? (filters.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button className="sort-button" onClick={() => sortBy(k)}>
        {children}
        <span className="sort-arrow">{filters.sort === k ? (filters.dir === 'asc' ? '▲' : '▼') : ''}</span>
      </button>
    </th>
  );

  return (
    <>
      <PageHeader
        title="Items"
        actions={
          <>
            <a className="btn" href="/api/export/stock-position.csv">
              Export stock position
            </a>
            {user.role === 'manager' && (
              <Link className="btn btn-primary" to="/items/new">
                New item
              </Link>
            )}
          </>
        }
      />

      <div className="filters card">
        <input
          className="search"
          type="search"
          placeholder="Search name or SKU"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search items by name or SKU"
        />
        <select value={filters.category_id} onChange={(e) => update({ category_id: e.target.value })} aria-label="Category">
          <option value="">All categories</option>
          {cats?.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select value={filters.location_id} onChange={(e) => update({ location_id: e.target.value })} aria-label="Location">
          <option value="">All locations</option>
          {locs?.locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <select value={filters.status} onChange={(e) => update({ status: e.target.value })} aria-label="Archived status">
          <option value="active">Active items</option>
          <option value="archived">Archived items</option>
          <option value="all">Active and archived</option>
        </select>
        <label className="checkbox">
          <input type="checkbox" checked={filters.low} onChange={(e) => update({ low: e.target.checked })} />
          At or below reorder level
        </label>
      </div>

      <ErrorBanner error={error} />
      <div className={`card table-card ${loading ? 'is-loading' : ''}`}>
        {!data ? (
          !error && <Loading />
        ) : data.items.length === 0 ? (
          <Empty>No items match these filters.</Empty>
        ) : (
          <table className="table clickable">
            <thead>
              <tr>
                <SortHeader k="sku">SKU</SortHeader>
                <SortHeader k="name">Name</SortHeader>
                <th>Category</th>
                {filters.location_id && <th className="num">At {locationName ?? 'location'}</th>}
                <SortHeader k="on_hand" num>
                  On hand (all)
                </SortHeader>
                <SortHeader k="reorder_level" num>
                  Reorder level
                </SortHeader>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.id} onClick={() => navigate(`/items/${i.id}`)}>
                  <td className="mono">
                    <Link to={`/items/${i.id}`} onClick={(e) => e.stopPropagation()}>
                      {i.sku}
                    </Link>
                  </td>
                  <td>{i.name}</td>
                  <td className="muted">{i.category_name}</td>
                  {filters.location_id && <td className="num">{fmtNum(i.location_on_hand ?? 0)}</td>}
                  <td className="num">
                    {fmtNum(i.on_hand)} <span className="muted small">{i.unit}</span>
                  </td>
                  <td className="num">{fmtNum(i.reorder_level)}</td>
                  <td>
                    {i.archived_at ? <span className="status status-muted">Archived</span> : i.is_low ? <LowBadge /> : <span className="muted small">OK</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && (
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} onPage={(p) => update({ page: p })} />
        )}
      </div>
    </>
  );
}
