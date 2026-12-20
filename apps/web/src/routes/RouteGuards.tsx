import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../app/AuthContext';
import { Skeleton } from '../components/feedback';
import type { RoleType } from '../types/domain';
import { canRoleAccessRoute } from '../utilities/permissions';

export function ProtectedRoute() {
  const { user, isRestoringSession } = useAuth();
  const location = useLocation();
  if (isRestoringSession && !user) {
    return (
      <div
        style={{ padding: 24, display: 'grid', gap: 12 }}
        aria-busy="true"
        aria-label="Restoring session"
      >
        <Skeleton height={32} width="35%" />
        <Skeleton height={140} />
      </div>
    );
  }
  if (!user) {
    const returnTo = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/login?returnTo=${returnTo}`} replace />;
  }
  return <Outlet />;
}

export function RoleRoute({ allowedRoles }: { allowedRoles: RoleType[] }) {
  const { user, activeRole } = useAuth();
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (!canRoleAccessRoute(activeRole, allowedRoles)) {
    return <Navigate to="/access-denied" replace />;
  }
  return <Outlet />;
}
