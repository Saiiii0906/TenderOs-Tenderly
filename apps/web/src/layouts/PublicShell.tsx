import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { Menu, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../app/AuthContext';
import { getRoleHomePath } from '../utilities/permissions';
import { IconButton } from '../components/ui';

export function PublicShell() {
  const { user, activeRole, activeMembership } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <a className="skip-link" href="#main-content">
        Skip to main content
      </a>

      <header
        style={{
          backgroundColor: 'var(--color-surface)',
          borderBottom: '1px solid var(--color-border)',
          position: 'sticky',
          top: 0,
          zIndex: 40,
        }}
      >
        <div
          style={{
            maxWidth: 1320,
            margin: '0 auto',
            padding: '12px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
            <Link
              to="/"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                textDecoration: 'none',
                color: 'var(--color-nav-bg)',
                fontWeight: 700,
                fontSize: '1.125rem',
              }}
            >
              <ShieldCheck size={24} color="#0D9488" aria-hidden="true" />
              <span>Tenderly</span>
            </Link>

            <nav aria-label="Public navigation" className="t-sidebar-desktop">
              <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
                <NavLink
                  to="/tenders"
                  style={({ isActive }) => ({
                    textDecoration: 'none',
                    fontSize: '0.875rem',
                    fontWeight: isActive ? 600 : 500,
                    color: isActive ? 'var(--color-primary)' : 'var(--color-text-secondary)',
                  })}
                >
                  Browse Tenders
                </NavLink>
                <a
                  href="/#workflow"
                  style={{
                    textDecoration: 'none',
                    fontSize: '0.875rem',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  How It Works
                </a>
                <a
                  href="/#capabilities"
                  style={{
                    textDecoration: 'none',
                    fontSize: '0.875rem',
                    color: 'var(--color-text-secondary)',
                  }}
                >
                  Capabilities
                </a>
              </div>
            </nav>
          </div>

          <div className="t-sidebar-desktop">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {user ? (
                <Link
                  to={getRoleHomePath(activeRole, activeMembership?.orgType ?? null)}
                  className="t-btn t-btn--primary"
                >
                  Go to Workspace
                </Link>
              ) : (
                <>
                  <Link to="/login" className="t-btn t-btn--secondary">
                    Sign In
                  </Link>
                  <Link to="/register" className="t-btn t-btn--primary">
                    Register Organization
                  </Link>
                </>
              )}
            </div>
          </div>

          <div className="mobile-menu-trigger">
            <IconButton
              label={mobileMenuOpen ? 'Close public menu' : 'Open public menu'}
              icon={mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
              onClick={() => setMobileMenuOpen((v) => !v)}
            />
          </div>
        </div>

        {mobileMenuOpen ? (
          <div
            style={{
              padding: '12px 20px 18px',
              borderTop: '1px solid var(--color-border)',
              background: '#FFFFFF',
            }}
          >
            <div className="stack-sm">
              <Link
                to="/tenders"
                onClick={() => setMobileMenuOpen(false)}
                style={{
                  padding: '10px 0',
                  textDecoration: 'none',
                  fontWeight: 600,
                  color: 'var(--color-text-primary)',
                }}
              >
                Browse Tenders
              </Link>
              <Link
                to="/login"
                onClick={() => setMobileMenuOpen(false)}
                className="t-btn t-btn--secondary"
              >
                Sign In
              </Link>
              <Link
                to="/register"
                onClick={() => setMobileMenuOpen(false)}
                className="t-btn t-btn--primary"
              >
                Register Organization
              </Link>
            </div>
          </div>
        ) : null}
      </header>

      <main id="main-content" style={{ flex: 1 }}>
        <Outlet />
      </main>

      <footer
        style={{
          background: 'var(--color-nav-bg)',
          color: '#CBD5E1',
          padding: '24px 20px',
          marginTop: 48,
          borderTop: '1px solid #1E293B',
        }}
      >
        <div
          style={{
            maxWidth: 1320,
            margin: '0 auto',
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 16,
          }}
        >
          <Link
            to="/"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              textDecoration: 'none',
              color: '#FFFFFF',
              fontFamily: 'var(--font-heading)',
              fontWeight: 700,
              fontSize: '1.125rem',
              letterSpacing: '-0.01em',
            }}
          >
            <ShieldCheck size={22} color="#14B8A6" aria-hidden="true" />
            <span>Tenderly</span>
          </Link>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 20,
              alignItems: 'center',
              fontSize: '0.875rem',
            }}
          >
            <Link to="/tenders" style={{ color: '#CBD5E1', textDecoration: 'none', fontWeight: 500 }}>
              Browse Tenders
            </Link>
            <Link to="/login" style={{ color: '#CBD5E1', textDecoration: 'none', fontWeight: 500 }}>
              Sign In
            </Link>
            <button
              type="button"
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              style={{
                minHeight: 36,
                padding: '6px 14px',
                borderRadius: 'var(--radius-md)',
                border: '1px solid #334155',
                background: '#1E293B',
                color: '#F8FAFC',
                fontSize: '0.8125rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Back to top
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
