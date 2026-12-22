import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import {
  Bell,
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Menu,
  ShieldCheck,
  User as UserIcon,
  X,
} from 'lucide-react';
import type { Membership, RoleType, User } from '../../types/domain';
import { ThemeToggle } from '../../app/ThemeContext';
import { IconButton } from '../ui';

export interface TabItem {
  id: string;
  label: string;
  disabled?: boolean;
  count?: number;
}

export function Tabs({
  tabs,
  activeId,
  onChange,
  ariaLabel = 'Section tabs',
}: {
  tabs: TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  ariaLabel?: string;
}) {
  return (
    <div className="t-tabs" role="tablist" aria-label={ariaLabel}>
      {tabs.map((tab) => {
        const selected = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selected}
            disabled={tab.disabled}
            className="t-tab"
            onClick={() => onChange(tab.id)}
          >
            <span>{tab.label}</span>
            {typeof tab.count === 'number' ? (
              <span
                className="mono"
                style={{
                  fontSize: '0.7rem',
                  padding: '1px 6px',
                  borderRadius: '9999px',
                  background: 'var(--color-surface-subtle)',
                  color: 'var(--color-text-secondary)',
                }}
              >
                {tab.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

export function Breadcrumbs({ items }: { items: BreadcrumbItem[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol
        style={{
          listStyle: 'none',
          padding: 0,
          margin: 0,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 6,
          fontSize: '0.8125rem',
          color: 'var(--color-text-secondary)',
        }}
      >
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;
          return (
            <li key={item.label} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {item.to && !isLast ? (
                <Link
                  to={item.to}
                  style={{ color: 'var(--color-text-secondary)', textDecoration: 'none' }}
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  aria-current={isLast ? 'page' : undefined}
                  style={{
                    fontWeight: isLast ? 600 : 400,
                    color: isLast ? 'var(--color-text-primary)' : undefined,
                  }}
                >
                  {item.label}
                </span>
              )}
              {!isLast ? <span aria-hidden="true">/</span> : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export interface SidebarNavItem {
  to: string;
  label: string;
  icon: ReactNode;
}

export function Sidebar({
  items,
  workspaceLabel,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  isBlindAdmin = false,
}: {
  items: SidebarNavItem[];
  workspaceLabel: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  isBlindAdmin?: boolean;
}) {
  const navContent = (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        backgroundColor: 'var(--color-sidebar-bg)',
        color: 'var(--color-sidebar-text)',
        borderRight: '1px solid var(--color-sidebar-border)',
        padding: '16px 12px',
        transition: 'background-color 0.2s ease, color 0.2s ease, border-color 0.2s ease',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '4px 8px 16px',
          borderBottom: '1px solid var(--color-sidebar-border)',
        }}
      >
        <Link
          to="/"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            color: 'var(--color-sidebar-text)',
            textDecoration: 'none',
          }}
        >
          <ShieldCheck size={22} color="#14B8A6" aria-hidden="true" />
          {!collapsed ? (
            <div>
              <div style={{ fontWeight: 700, fontSize: '1rem', lineHeight: 1.1 }}>Tenderly</div>
              <div style={{ fontSize: '0.7rem', color: 'var(--color-sidebar-text-muted)' }}>
                {workspaceLabel}
              </div>
            </div>
          ) : null}
        </Link>
        {mobileOpen ? (
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={onCloseMobile}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--color-sidebar-text)',
              cursor: 'pointer',
              minWidth: 44,
              minHeight: 44,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <X size={20} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={onToggleCollapse}
            className="desktop-only-collapse"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--color-sidebar-text-muted)',
              cursor: 'pointer',
              padding: 4,
              borderRadius: 6,
            }}
          >
            {collapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
          </button>
        )}
      </div>

      <nav
        aria-label="Workspace navigation"
        style={{ flex: 1, marginTop: 14, display: 'flex', flexDirection: 'column', gap: 4 }}
      >
        {items.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            onClick={onCloseMobile}
            style={({ isActive }) => ({
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '10px 12px',
              minHeight: 42,
              borderRadius: 'var(--radius-md)',
              textDecoration: 'none',
              fontSize: '0.875rem',
              fontWeight: isActive ? 600 : 500,
              color: isActive
                ? 'var(--color-sidebar-active-text)'
                : 'var(--color-sidebar-text-muted)',
              backgroundColor: isActive ? 'var(--color-sidebar-surface)' : 'transparent',
              borderLeft: isActive ? '3px solid var(--color-accent)' : '3px solid transparent',
              transition: 'background-color 0.15s ease, color 0.15s ease',
            })}
          >
            {item.icon}
            {!collapsed ? <span>{item.label}</span> : null}
          </NavLink>
        ))}
      </nav>

      {!collapsed ? (
        <div
          style={{
            marginTop: 'auto',
            padding: '10px 12px',
            borderRadius: 'var(--radius-md)',
            background: 'var(--color-sidebar-footer-bg)',
            border: '1px solid var(--color-sidebar-border)',
            fontSize: '0.75rem',
            color: 'var(--color-sidebar-text-muted)',
          }}
        >
          <div style={{ fontWeight: 600, color: 'var(--color-primary)' }}>
            {isBlindAdmin ? 'Admin Privacy Mode' : 'Sealed Document Vault'}
          </div>
          <div style={{ color: 'var(--color-sidebar-text-muted)', marginTop: 2 }}>
            {isBlindAdmin
              ? 'Private bids and drafts are hidden'
              : 'Encrypted storage active'}
          </div>
        </div>
      ) : null}
    </div>
  );

  return (
    <>
      <aside
        className="t-sidebar-desktop"
        style={{
          width: collapsed ? 76 : 256,
          flexShrink: 0,
          transition: 'width var(--duration-base) var(--ease-standard)',
        }}
      >
        {navContent}
      </aside>

      {mobileOpen ? (
        <div
          className="t-drawer-backdrop"
          style={{ justifyContent: 'flex-start' }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onCloseMobile();
          }}
        >
          <aside style={{ width: 272, height: '100%' }} aria-label="Mobile workspace navigation">
            {navContent}
          </aside>
        </div>
      ) : null}
    </>
  );
}

export function OrgSwitcher({
  memberships,
  activeMembership,
  onSwitch,
}: {
  memberships: Membership[];
  activeMembership: Membership | null;
  onSwitch: (membershipId: string) => void;
}) {
  if (!activeMembership) return null;
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <Building2 size={16} color="#0F766E" aria-hidden="true" />
      <label htmlFor="org-switcher-select" className="sr-only">
        Switch active organization
      </label>
      <select
        id="org-switcher-select"
        aria-label="Active organization"
        value={activeMembership.id}
        onChange={(e) => onSwitch(e.target.value)}
        className="t-select"
        style={{
          minHeight: 38,
          minWidth: 220,
          width: 'auto',
          maxWidth: 'min(420px, 58vw)',
          fontSize: '0.8125rem',
        }}
      >
        {memberships.map((m) => (
          <option key={m.id} value={m.id}>
            {m.organizationName} ({m.role})
          </option>
        ))}
      </select>
    </div>
  );
}

export function UserMenu({
  user,
  role,
  onLogout,
}: {
  user: User;
  role: RoleType | null;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div style={{ position: 'relative' }}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          minHeight: 38,
          padding: '4px 10px',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--color-border)',
          background: 'var(--color-surface)',
          cursor: 'pointer',
          fontSize: '0.8125rem',
        }}
      >
        <UserIcon size={15} aria-hidden="true" />
        <span style={{ fontWeight: 600 }}>{user.fullName}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div
          role="menu"
          className="card"
          style={{
            position: 'absolute',
            right: 0,
            top: 'calc(100% + 6px)',
            minWidth: 220,
            padding: 8,
            boxShadow: 'var(--shadow-lg)',
            zIndex: 50,
          }}
        >
          <div
            style={{
              padding: '6px 10px',
              borderBottom: '1px solid var(--color-border)',
              marginBottom: 4,
            }}
          >
            <div style={{ fontWeight: 600, fontSize: '0.8125rem' }}>{user.email}</div>
            <div
              className="mono"
              style={{ fontSize: '0.72rem', color: 'var(--color-text-secondary)' }}
            >
              Role: {role ?? '—'}
            </div>
          </div>
          <Link
            role="menuitem"
            to="/settings/sessions"
            onClick={() => setOpen(false)}
            style={{
              display: 'block',
              padding: '8px 10px',
              borderRadius: 6,
              textDecoration: 'none',
              color: 'var(--color-text-primary)',
              fontSize: '0.8125rem',
            }}
          >
            Active Sessions & Security
          </Link>
          <button
            role="menuitem"
            type="button"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
            style={{
              width: '100%',
              textAlign: 'left',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 10px',
              borderRadius: 6,
              border: 'none',
              background: 'transparent',
              color: 'var(--color-error)',
              fontSize: '0.8125rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <LogOut size={14} aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function Topbar({
  user,
  role,
  memberships,
  activeMembership,
  unreadCount,
  onSwitchOrg,
  onOpenMobileNav,
  onLogout,
  extraAction,
}: {
  user: User;
  role: RoleType | null;
  memberships: Membership[];
  activeMembership: Membership | null;
  unreadCount: number;
  onSwitchOrg: (membershipId: string) => void;
  onOpenMobileNav: () => void;
  onLogout: () => void;
  extraAction?: ReactNode;
}) {
  return (
    <header
      style={{
        minHeight: 64,
        backgroundColor: 'var(--color-surface)',
        borderBottom: '1px solid var(--color-border)',
        padding: '10px 20px',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        position: 'sticky',
        top: 0,
        zIndex: 40,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div className="mobile-menu-trigger">
          <IconButton
            label="Open navigation menu"
            icon={<Menu size={20} aria-hidden="true" />}
            onClick={onOpenMobileNav}
          />
        </div>
        <OrgSwitcher
          memberships={memberships}
          activeMembership={activeMembership}
          onSwitch={onSwitchOrg}
        />
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {extraAction}
        <ThemeToggle />
        <Link
          to="/notifications"
          aria-label={`Notifications (${unreadCount} unread)`}
          className="t-icon-btn"
          style={{ position: 'relative', textDecoration: 'none' }}
        >
          <Bell size={18} aria-hidden="true" />
          {unreadCount > 0 ? (
            <span
              className="tabular-nums"
              style={{
                position: 'absolute',
                top: -4,
                right: -4,
                minWidth: 18,
                height: 18,
                padding: '0 4px',
                borderRadius: '9999px',
                background: 'var(--color-error)',
                color: '#FFFFFF',
                fontSize: '0.6875rem',
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {unreadCount}
            </span>
          ) : null}
        </Link>
        <UserMenu user={user} role={role} onLogout={onLogout} />
      </div>
    </header>
  );
}
