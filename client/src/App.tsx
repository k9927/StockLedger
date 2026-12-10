import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import { Layout } from './components/Layout';
import { Loading } from './components/ui';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { ItemsPage } from './pages/ItemsPage';
import { ItemDetailPage } from './pages/ItemDetailPage';
import { ItemFormPage } from './pages/ItemFormPage';
import { MovementsPage } from './pages/MovementsPage';
import { AlertsPage } from './pages/AlertsPage';
import { ImportExportPage } from './pages/ImportExportPage';
import { LocationsPage } from './pages/LocationsPage';
import { CategoriesPage } from './pages/CategoriesPage';
import { UsersPage } from './pages/UsersPage';

/** Hides manager screens from staff. The server enforces the same rule on every request. */
function ManagerOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return user?.role === 'manager' ? <>{children}</> : <Navigate to="/" replace />;
}

export function App() {
  const { user, loading } = useAuth();
  if (loading) return <Loading what="Starting up (the first visit after a quiet spell takes a few seconds)" />;
  if (!user) return <LoginPage />;

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/items" element={<ItemsPage />} />
        <Route path="/items/new" element={<ManagerOnly><ItemFormPage /></ManagerOnly>} />
        <Route path="/items/:id" element={<ItemDetailPage />} />
        <Route path="/items/:id/edit" element={<ManagerOnly><ItemFormPage /></ManagerOnly>} />
        <Route path="/movements" element={<MovementsPage />} />
        <Route path="/alerts" element={<AlertsPage />} />
        <Route path="/import-export" element={<ImportExportPage />} />
        <Route path="/locations" element={<LocationsPage />} />
        <Route path="/categories" element={<ManagerOnly><CategoriesPage /></ManagerOnly>} />
        <Route path="/users" element={<ManagerOnly><UsersPage /></ManagerOnly>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
