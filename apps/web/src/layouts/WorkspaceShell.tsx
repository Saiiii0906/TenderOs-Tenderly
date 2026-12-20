import { useMemo, useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Award,
  Bell,
  Building2,
  ClipboardCheck,
  FileText,
  FolderLock,
  LayoutDashboard,
  MessageSquare,
  Plus,
  Search,
  Settings,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { useAuth } from '../app/AuthContext';
import { apiClient } from '../services/apiClient';
import type { MockScenarioMode, RoleType } from '../types/domain';
import { getRoleHomePath } from '../utilities/permissions';
import { Sidebar, Topbar, type SidebarNavItem } from '../components/navigation';
import { InlineAlert, Skeleton } from '../components/feedback';
import { Button } from '../components/ui';

function getNavForRole(role: RoleType | null, orgType: string | undefined): SidebarNavItem[] {
  if (role === 'PLATFORM_ADMIN') {
    // Platform Admin Blindness: strictly zero links to private drafts, tenders, proposals, or files
    return [
      {
        to: '/admin',
        label: 'Platform Overview',
        icon: <LayoutDashboard size={18} aria-hidden="true" />,
      },
      {
        to: '/admin/organizations',
        label: 'Org Verification',
        icon: <Building2 size={18} aria-hidden="true" />,
      },
      {
        to: '/admin/telemetry',
        label: 'AI Telemetry',
        icon: <Activity size={18} aria-hidden="true" />,
      },
      {
        to: '/admin/audit',
        label: 'Security Audit',
        icon: <ShieldAlert size={18} aria-hidden="true" />,
      },
      { to: '/notifications', label: 'Notifications', icon: <Bell size={18} aria-hidden="true" /> },
    ];
  }
  if (role === 'EVALUATOR') {
    return [
      {
        to: '/evaluations',
        label: 'Evaluation Queue',
        icon: <ClipboardCheck size={18} aria-hidden="true" />,
      },
      { to: '/tenders', label: 'Public Catalog', icon: <Search size={18} aria-hidden="true" /> },
      { to: '/notifications', label: 'Notifications', icon: <Bell size={18} aria-hidden="true" /> },
    ];
  }
  if (role === 'VENDOR' || orgType === 'VENDOR') {
    return [
      {
        to: '/vendor/dashboard',
        label: 'Dashboard',
        icon: <LayoutDashboard size={18} aria-hidden="true" />,
      },
      { to: '/tenders', label: 'Browse Tenders', icon: <Search size={18} aria-hidden="true" /> },
      {
        to: '/vendor/proposals',
        label: 'My Proposals',
        icon: <FileText size={18} aria-hidden="true" />,
      },
      {
        to: '/vendor/vault',
        label: 'Compliance Vault',
        icon: <FolderLock size={18} aria-hidden="true" />,
      },
      {
        to: '/vendor/profile',
        label: 'Vendor Profile',
        icon: <Building2 size={18} aria-hidden="true" />,
      },
      ...(role === 'ORG_ADMIN'
        ? [
            {
              to: '/org/members',
              label: 'Org Members',
              icon: <Users size={18} aria-hidden="true" />,
            },
          ]
        : []),
      { to: '/notifications', label: 'Notifications', icon: <Bell size={18} aria-hidden="true" /> },
    ];
  }

  // Buyer Org Admin & Procurement Officer
  return [
    {
      to: '/buyer/dashboard',
      label: 'Dashboard',
      icon: <LayoutDashboard size={18} aria-hidden="true" />,
    },
    { to: '/buyer/tenders', label: 'Tenders', icon: <FileText size={18} aria-hidden="true" /> },
    ...(role === 'PROCUREMENT_OFFICER'
      ? [
          {
            to: '/buyer/clarifications',
            label: 'Clarifications',
            icon: <MessageSquare size={18} aria-hidden="true" />,
          },
          {
            to: '/evaluations',
            label: 'Evaluations',
            icon: <ClipboardCheck size={18} aria-hidden="true" />,
          },
        ]
      : []),
    { to: '/buyer/awards', label: 'Awards', icon: <Award size={18} aria-hidden="true" /> },
    {
      to: '/buyer/audit',
      label: 'Audit Trail',
      icon: <ShieldAlert size={18} aria-hidden="true" />,
    },
    ...(role === 'ORG_ADMIN'
      ? [
          {
            to: '/org/members',
            label: 'Org Governance',
            icon: <Settings size={18} aria-hidden="true" />,
          },
        ]
      : []),
    { to: '/notifications', label: 'Notifications', icon: <Bell size={18} aria-hidden="true" /> },
  ];
}

export function WorkspaceShell() {
  const navigate = useNavigate();
  const {
    user,
    memberships,
    activeMembership,
    activeRole,
    sessionExpired,
    isSwitchingOrg,
    scenarioMode,
    setScenarioMode,
    switchOrganization,
    logout,
  } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const { data: notifications = [] } = useQuery({
    queryKey: ['notifications', user?.id, activeMembership?.id],
    queryFn: () => apiClient.listNotifications(),
    enabled: Boolean(user),
  });

  const unreadCount = useMemo(() => notifications.filter((n) => !n.readAt).length, [notifications]);

  if (!user) return null;

  const navItems = getNavForRole(activeRole, activeMembership?.orgType);
  const workspaceLabel =
    activeRole === 'PLATFORM_ADMIN'
      ? 'Governance Console'
      : activeRole === 'EVALUATOR'
        ? 'Evaluator Workspace'
        : activeMembership?.orgType === 'VENDOR'
          ? 'Vendor Workspace'
          : 'Procurement Workspace';

  return (
    <div style={{ minHeight: '100vh', display: 'flex' }}>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <Sidebar
        items={navItems}
        workspaceLabel={workspaceLabel}
        collapsed={collapsed}
        onToggleCollapse={() => setCollapsed((c) => !c)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        isBlindAdmin={activeRole === 'PLATFORM_ADMIN'}
      />

      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <Topbar
          user={user}
          role={activeRole}
          memberships={memberships}
          activeMembership={activeMembership}
          unreadCount={unreadCount}
          onOpenMobileNav={() => setMobileOpen(true)}
          onSwitchOrg={async (membershipId) => {
            const next = await switchOrganization(membershipId);
            navigate(getRoleHomePath(next?.role ?? null, next?.orgType ?? null));
          }}
          onLogout={async () => {
            navigate('/login', { replace: true });
            await logout();
          }}
          extraAction={
            activeRole === 'PROCUREMENT_OFFICER' ? (
              <Button
                size="sm"
                icon={<Plus size={15} aria-hidden="true" />}
                onClick={() => navigate('/buyer/tenders/new')}
              >
                Create Tender
              </Button>
            ) : null
          }
        />

        {/* Adapter Status Ribbon (Mock Simulator vs Live Phase 5 Backend) */}
        <div
          style={{
            background: '#F1F5F9',
            borderBottom: '1px solid var(--color-border)',
            padding: '6px 20px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            fontSize: '0.75rem',
          }}
        >
          <span className="mono" style={{ color: 'var(--color-text-secondary)' }}>
            {apiClient.isMockMode
              ? 'DEV MOCK ADAPTER ACTIVE — Synthetic data only • Backend auth & S3 enforced in Phase 5+'
              : 'LIVE BACKEND CONNECTED (/api/v1) — Phase 7 Proposals, Sealed Bidding & Awards Active (Phase 8 AI deferred)'}
          </span>
          {apiClient.isMockMode ? (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontWeight: 600 }}>API Scenario:</span>
              <select
                aria-label="Simulated API scenario"
                value={scenarioMode}
                onChange={(e) => setScenarioMode(e.target.value as MockScenarioMode)}
                style={{
                  border: '1px solid var(--color-border-strong)',
                  borderRadius: 4,
                  padding: '2px 6px',
                  fontSize: '0.75rem',
                  background: '#FFFFFF',
                }}
              >
                <option value="SUCCESS">200 OK (Normal)</option>
                <option value="SLOW_RESPONSE">Slow Network</option>
                <option value="VALIDATION_ERROR">422 Validation Error</option>
                <option value="UNAUTHORIZED">401 Session Expired</option>
                <option value="FORBIDDEN">403 Forbidden</option>
                <option value="CONFLICT">409 Conflict</option>
                <option value="RATE_LIMITED">429 Rate Limited</option>
                <option value="SERVER_ERROR">500 Server Error</option>
              </select>
            </label>
          ) : null}
        </div>

        <main
          id="main-content"
          style={{ flex: 1, padding: '24px 20px', maxWidth: 1440, width: '100%', margin: '0 auto' }}
        >
          {sessionExpired ? (
            <div style={{ marginBottom: 16 }}>
              <InlineAlert
                tone="warning"
                title="Your session has expired"
                action={
                  <Button
                    size="sm"
                    onClick={async () => {
                      setScenarioMode('SUCCESS');
                      navigate('/login', { replace: true });
                      await logout();
                    }}
                  >
                    Sign In Again
                  </Button>
                }
              >
                Re-authenticate to continue making changes. Unsaved wizard inputs remain locally
                until refresh.
              </InlineAlert>
            </div>
          ) : null}

          {isSwitchingOrg ? (
            <div className="stack-md" aria-busy="true" aria-label="Switching organization">
              <Skeleton height={48} />
              <Skeleton height={180} />
            </div>
          ) : (
            <Outlet key={activeMembership?.id ?? 'no-org'} />
          )}
        </main>
      </div>
    </div>
  );
}
