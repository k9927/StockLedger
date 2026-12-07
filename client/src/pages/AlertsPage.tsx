import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type Alert } from '../api';
import { useAuth, useUser } from '../auth';
import { useApi } from '../hooks';
import { Empty, ErrorBanner, Loading, LowBadge, PageHeader, fmtDateTime, fmtNum } from '../components/ui';

export function AlertsPage() {
  const user = useUser();
  const { refreshAlerts } = useAuth();
  const [showDismissed, setShowDismissed] = useState(false);
  const { data, error, reload } = useApi<{ alerts: Alert[] }>(`/alerts?include_dismissed=${showDismissed}`);
  const [actionError, setActionError] = useState<string | null>(null);

  const dismiss = async (itemId: number) => {
    setActionError(null);
    try {
      await api.post(`/alerts/${itemId}/dismiss`);
      reload();
      refreshAlerts();
    } catch (e) {
      setActionError((e as Error).message);
    }
  };

  return (
    <>
      <PageHeader
        title="Low-stock alerts"
        subtitle="Items whose total on hand across every location is at or below their reorder level. A dismissed alert comes back if the item recovers above its reorder level and then falls again."
        actions={
          <label className="checkbox">
            <input type="checkbox" checked={showDismissed} onChange={(e) => setShowDismissed(e.target.checked)} />
            Show dismissed
          </label>
        }
      />
      <ErrorBanner error={error ?? actionError} />
      <div className="card table-card">
        {!data ? (
          !error && <Loading />
        ) : data.alerts.length === 0 ? (
          <Empty>Nothing is running low. 🎉</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Category</th>
                <th className="num">On hand</th>
                <th className="num">Reorder level</th>
                <th className="num">Short by</th>
                <th>Status</th>
                {user.role === 'manager' && <th />}
              </tr>
            </thead>
            <tbody>
              {data.alerts.map((a) => (
                <tr key={a.item_id} className={a.dismissed_at ? 'dimmed' : ''}>
                  <td>
                    <Link to={`/items/${a.item_id}`} className="mono">
                      {a.sku}
                    </Link>{' '}
                    {a.name}
                  </td>
                  <td className="muted">{a.category_name}</td>
                  <td className="num">
                    {fmtNum(a.on_hand)} <span className="muted small">{a.unit}</span>
                  </td>
                  <td className="num">{fmtNum(a.reorder_level)}</td>
                  <td className="num">{fmtNum(a.reorder_level - a.on_hand)}</td>
                  <td>
                    {a.dismissed_at ? (
                      <span className="muted small">
                        Dismissed by {a.dismissed_by_name}, {fmtDateTime(a.dismissed_at)}
                      </span>
                    ) : (
                      <LowBadge />
                    )}
                  </td>
                  {user.role === 'manager' && (
                    <td className="num">
                      {!a.dismissed_at && (
                        <button className="btn btn-ghost btn-small" onClick={() => dismiss(a.item_id)}>
                          Dismiss
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
