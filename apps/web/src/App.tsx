import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './app/AuthContext';
import { ThemeProvider } from './app/ThemeContext';
import { ErrorBoundary } from './app/ErrorBoundary';
import { TenderlyMotionProvider } from './components/motion/MotionPrimitives';
import { Skeleton } from './components/feedback';
import { PublicShell } from './layouts/PublicShell';
import { WorkspaceShell } from './layouts/WorkspaceShell';
import { ProtectedRoute, RoleRoute } from './routes/RouteGuards';
import type { OrgType } from './types/domain';
import { LandingPage } from './features/catalog/LandingPage';

const CatalogPage = lazy(() =>
  import('./features/catalog/CatalogPage').then((m) => ({ default: m.CatalogPage })),
);
const TenderDetailPage = lazy(() =>
  import('./features/catalog/TenderDetailPage').then((m) => ({ default: m.TenderDetailPage })),
);
const LoginPage = lazy(() =>
  import('./features/auth/AuthPages').then((m) => ({ default: m.LoginPage })),
);
const RegisterOrgPage = lazy(() =>
  import('./features/auth/AuthPages').then((m) => ({ default: m.RegisterOrgPage })),
);
const AccessDeniedPage = lazy(() =>
  import('./features/auth/AuthPages').then((m) => ({ default: m.AccessDeniedPage })),
);
const SessionsPage = lazy(() =>
  import('./features/auth/AuthPages').then((m) => ({ default: m.SessionsPage })),
);
const NotificationsPage = lazy(() =>
  import('./features/notifications/NotificationsPage').then((m) => ({
    default: m.NotificationsPage,
  })),
);
const BuyerDashboardPage = lazy(() =>
  import('./features/buyer/BuyerDashboardPage').then((m) => ({ default: m.BuyerDashboardPage })),
);
const TenderWizardPage = lazy(() =>
  import('./features/buyer/TenderWizardPage').then((m) => ({ default: m.TenderWizardPage })),
);
const TenderAmendmentPage = lazy(() =>
  import('./features/buyer/TenderAmendmentPage').then((m) => ({
    default: m.TenderAmendmentPage,
  })),
);
const BuyerClarificationsOverviewPage = lazy(() =>
  import('./features/buyer/ClarificationsAuditPages').then((m) => ({
    default: m.BuyerClarificationsOverviewPage,
  })),
);
const TenderClarificationsPage = lazy(() =>
  import('./features/buyer/ClarificationsAuditPages').then((m) => ({
    default: m.TenderClarificationsPage,
  })),
);
const AuditTrailPage = lazy(() =>
  import('./features/buyer/ClarificationsAuditPages').then((m) => ({
    default: m.AuditTrailPage,
  })),
);
const VendorDashboardPage = lazy(() =>
  import('./features/vendor/VendorDashboardVaultPages').then((m) => ({
    default: m.VendorDashboardPage,
  })),
);
const VendorVaultAndProfilePage = lazy(() =>
  import('./features/vendor/VendorDashboardVaultPages').then((m) => ({
    default: m.VendorVaultAndProfilePage,
  })),
);
const VendorProposalsListPage = lazy(() =>
  import('./features/vendor/VendorProposalPage').then((m) => ({
    default: m.VendorProposalsListPage,
  })),
);
const VendorProposalWorkspacePage = lazy(() =>
  import('./features/vendor/VendorProposalPage').then((m) => ({
    default: m.VendorProposalWorkspacePage,
  })),
);
const EvaluationQueuePage = lazy(() =>
  import('./features/evaluation/EvaluationQueuePage').then((m) => ({
    default: m.EvaluationQueuePage,
  })),
);
const EvaluationWorkspacePage = lazy(() =>
  import('./features/evaluation/EvaluationWorkspacePage').then((m) => ({
    default: m.EvaluationWorkspacePage,
  })),
);
const BuyerAwardsOverviewPage = lazy(() =>
  import('./features/awards/AwardPages').then((m) => ({ default: m.BuyerAwardsOverviewPage })),
);
const AwardDetailPage = lazy(() =>
  import('./features/awards/AwardPages').then((m) => ({ default: m.AwardDetailPage })),
);
const OrgMembersGovernancePage = lazy(() =>
  import('./features/admin/AdminPages').then((m) => ({ default: m.OrgMembersGovernancePage })),
);
const PlatformAdminConsolePage = lazy(() =>
  import('./features/admin/AdminPages').then((m) => ({ default: m.PlatformAdminConsolePage })),
);

export function createAppQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: 1,
        staleTime: 15_000,
        refetchOnWindowFocus: false,
      },
    },
  });
}

function OrgTypeRoute({ allowedOrgTypes }: { allowedOrgTypes: OrgType[] }) {
  const { activeMembership } = useAuth();
  if (!activeMembership || !allowedOrgTypes.includes(activeMembership.orgType)) {
    return <Navigate to="/access-denied" replace />;
  }
  return <Outlet />;
}

function RouteLoadingFallback() {
  return (
    <div
      style={{ padding: 24, display: 'grid', gap: 12 }}
      aria-busy="true"
      aria-label="Loading view"
    >
      <Skeleton height="32px" width="38%" />
      <Skeleton height="120px" />
    </div>
  );
}

export function AppRoutes() {
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
        <Route element={<PublicShell />}>
          <Route path="/" element={<LandingPage />} />
          <Route path="/tenders" element={<CatalogPage />} />
          <Route path="/tenders/:tenderId" element={<TenderDetailPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterOrgPage />} />
          <Route path="/access-denied" element={<AccessDeniedPage />} />
        </Route>

        <Route element={<ProtectedRoute />}>
          <Route element={<WorkspaceShell />}>
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/settings/sessions" element={<SessionsPage />} />

            {/* Buyer workspace routes (ORG_ADMIN on BUYER org or PROCUREMENT_OFFICER) */}
            <Route element={<OrgTypeRoute allowedOrgTypes={['BUYER']} />}>
              <Route element={<RoleRoute allowedRoles={['ORG_ADMIN', 'PROCUREMENT_OFFICER']} />}>
                <Route path="/buyer/dashboard" element={<BuyerDashboardPage />} />
                <Route path="/buyer/tenders" element={<BuyerDashboardPage tableOnly />} />
                <Route path="/buyer/audit" element={<AuditTrailPage />} />
                <Route path="/buyer/awards" element={<BuyerAwardsOverviewPage />} />
                <Route path="/buyer/tenders/:id/award" element={<AwardDetailPage />} />
              </Route>

              <Route element={<RoleRoute allowedRoles={['PROCUREMENT_OFFICER']} />}>
                <Route path="/buyer/tenders/new" element={<TenderWizardPage />} />
                <Route path="/buyer/tenders/:id/edit" element={<TenderWizardPage />} />
                <Route path="/buyer/tenders/:id/amend" element={<TenderAmendmentPage />} />
                <Route path="/buyer/clarifications" element={<BuyerClarificationsOverviewPage />} />
                <Route
                  path="/buyer/tenders/:id/clarifications"
                  element={<TenderClarificationsPage />}
                />
              </Route>

              <Route element={<RoleRoute allowedRoles={['EVALUATOR', 'PROCUREMENT_OFFICER']} />}>
                <Route path="/evaluations" element={<EvaluationQueuePage />} />
                <Route path="/evaluations/:tenderId" element={<EvaluationWorkspacePage />} />
              </Route>
            </Route>

            {/* Vendor workspace routes */}
            <Route element={<OrgTypeRoute allowedOrgTypes={['VENDOR']} />}>
              <Route element={<RoleRoute allowedRoles={['VENDOR', 'ORG_ADMIN']} />}>
                <Route path="/vendor/dashboard" element={<VendorDashboardPage />} />
                <Route
                  path="/vendor/vault"
                  element={<VendorVaultAndProfilePage defaultSection="vault" />}
                />
                <Route
                  path="/vendor/profile"
                  element={<VendorVaultAndProfilePage defaultSection="profile" />}
                />
                <Route path="/vendor/proposals" element={<VendorProposalsListPage />} />
                <Route
                  path="/vendor/tenders/:tenderId/proposal"
                  element={<VendorProposalWorkspacePage />}
                />
              </Route>
            </Route>

            {/* Organization governance (Buyer or Vendor ORG_ADMIN) */}
            <Route element={<RoleRoute allowedRoles={['ORG_ADMIN']} />}>
              <Route path="/org/members" element={<OrgMembersGovernancePage />} />
            </Route>

            {/* Platform Administrator (strictly blind to private procurement data) */}
            <Route element={<RoleRoute allowedRoles={['PLATFORM_ADMIN']} />}>
              <Route path="/admin" element={<PlatformAdminConsolePage section="overview" />} />
              <Route
                path="/admin/organizations"
                element={<PlatformAdminConsolePage section="orgs" />}
              />
              <Route
                path="/admin/telemetry"
                element={<PlatformAdminConsolePage section="telemetry" />}
              />
              <Route path="/admin/audit" element={<PlatformAdminConsolePage section="audit" />} />
            </Route>
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

export function AppProviders({
  children,
  queryClient,
}: {
  children: React.ReactNode;
  queryClient?: QueryClient;
}) {
  const client = queryClient ?? createAppQueryClient();
  return (
    <ErrorBoundary>
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <TenderlyMotionProvider>
            <AuthProvider>{children}</AuthProvider>
          </TenderlyMotionProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export function App() {
  return (
    <AppProviders>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AppProviders>
  );
}

export default App;
