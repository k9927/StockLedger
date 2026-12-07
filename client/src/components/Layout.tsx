import { useEffect, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth, useUser } from '../auth';

export function Layout({ children }: { children: ReactNode }) {
  const user = useUser();
  const { logout, alertCount, refreshAlerts } = useAuth();
  const { pathname } = useLocation();

  // Keep the badge honest as people move around the app.
  useEffect(() => refreshAlerts(), [pathname, refreshAlerts]);

  const link = (to: string, label: string, extra?: ReactNode) => (
    <NavLink to={to} end={to === '/'} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
      <span>{label}</span>
      {extra}
    </NavLink>
  );

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden>
            <rect x="4" y="14" width="10" height="14" rx="2" fill="currentColor" />
            <rect x="18" y="6" width="10" height="22" rx="2" fill="currentColor" />
          </svg>
          StockLedger
        </div>
        <nav>
          {link('/', 'Dashboard')}
          {link('/items', 'Items')}
          {link('/movements', 'Movements')}
          {link(
            '/alerts',
            'Low-stock alerts',
            alertCount > 0 ? (
              <span className="nav-badge" aria-label={`${alertCount} active alerts`}>
                {alertCount}
              </span>
            ) : null,
          )}
          {link('/import-export', 'Import & export')}
          {link('/locations', 'Locations')}
          {user.role === 'manager' && (
            <>
              <div className="nav-section">Manage</div>
              {link('/categories', 'Categories')}
              {link('/users', 'Users & assignments')}
            </>
          )}
        </nav>
        <div className="sidebar-user">
          <div className="sidebar-user-name">{user.name}</div>
          <div className="muted small">
            {user.role === 'manager' ? 'Inventory manager' : 'Warehouse staff'} · {user.email}
          </div>
          <button className="btn btn-ghost btn-small" onClick={logout}>
            Sign out
          </button>
        </div>
      </aside>
      <main className="content">{children}</main>
    </div>
  );
}
