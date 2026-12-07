import { Link } from 'react-router-dom';
import { useApi } from '../hooks';
import { BreakdownBars, WeeklyVolumeChart, type BreakdownRow, type WeekPoint } from '../components/Charts';
import { ErrorBanner, Loading, PageHeader, fmtNum } from '../components/ui';

interface Dashboard {
  time_zone: string;
  active_items: number;
  low_stock_items: number;
  movements_today: number;
  items_moved_this_week: number;
  by_category: BreakdownRow[];
  by_location: BreakdownRow[];
  weekly: WeekPoint[];
}

// "Today" and "this week" are the viewer's, not the server's.
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function DashboardPage() {
  const { data, error } = useApi<Dashboard>(`/dashboard?tz=${encodeURIComponent(TZ)}`);

  return (
    <>
      <PageHeader title="Dashboard" subtitle={data ? `Figures for today and this week use your time zone (${data.time_zone}).` : undefined} />
      <ErrorBanner error={error} />
      {!data ? (
        !error && <Loading />
      ) : (
        <>
          <section className="stat-grid">
            <Stat label="Active items" value={data.active_items} to="/items" />
            <Stat
              label="At or below reorder level"
              value={data.low_stock_items}
              to="/items?low=true"
              tone={data.low_stock_items > 0 ? 'critical' : undefined}
            />
            <Stat label="Movements recorded today" value={data.movements_today} to="/movements" />
            <Stat label="Distinct items moved this week" value={data.items_moved_this_week} note="Since Monday" />
          </section>

          <section className="card">
            <h2>Received and issued, last eight weeks</h2>
            <p className="muted small">Units summed across all items and locations. Transfers and adjustments are not included.</p>
            <WeeklyVolumeChart data={data.weekly} />
          </section>

          <div className="two-col">
            <section className="card">
              <h2>On hand by location</h2>
              <BreakdownBars rows={data.by_location} label="Units on hand by location" />
            </section>
            <section className="card">
              <h2>On hand by category</h2>
              <BreakdownBars rows={data.by_category} label="Units on hand by category" />
            </section>
          </div>
          <p className="muted small">
            Unit totals add together different units of measure (boxes, metres, each), so compare them within an item rather than across
            categories; "items" counts distinct items with stock.
          </p>
        </>
      )}
    </>
  );
}

function Stat({ label, value, to, note, tone }: { label: string; value: number; to?: string; note?: string; tone?: 'critical' }) {
  const body = (
    <>
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${tone ? `stat-${tone}` : ''}`}>
        {tone === 'critical' && <span aria-hidden>▼ </span>}
        {fmtNum(value)}
      </div>
      {note && <div className="muted small">{note}</div>}
    </>
  );
  return to ? (
    <Link to={to} className="stat card card-link">
      {body}
    </Link>
  ) : (
    <div className="stat card">{body}</div>
  );
}
