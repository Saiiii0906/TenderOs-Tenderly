import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Menu, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../app/AuthContext';
import { ThemeToggle } from '../app/ThemeContext';
import { getRoleHomePath } from '../utilities/permissions';
import { IconButton } from '../components/ui';

export function PublicShell() {
  const { user, activeRole, activeMembership } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const scrollToSection = (sectionId: string) => {
    setMobileMenuOpen(false);
    if (location.pathname !== '/') {
      navigate('/');
      window.setTimeout(() => {
        document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
      }, 120);
      return;
    }
    document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
  };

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
                color: 'var(--color-text-primary)',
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
                  className={({ isActive }) =>
                    `t-nav-link ${isActive ? 't-nav-link--active' : ''}`
                  }
                >
                  Browse Tenders
                </NavLink>
                <button
                  type="button"
                  onClick={() => scrollToSection('workflow')}
                  className="t-nav-link"
                >
                  How It Works
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('capabilities')}
                  className="t-nav-link"
                >
                  Capabilities
                </button>
              </div>
            </nav>
          </div>

          <div className="t-sidebar-desktop">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <ThemeToggle />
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

          <div className="mobile-menu-trigger" style={{ gap: 8, alignItems: 'center' }}>
            <ThemeToggle />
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
              background: 'var(--color-surface)',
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
              className="t-btn t-btn--sm"
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              style={{
                border: '1px solid #334155',
                background: '#1E293B',
                color: '#F8FAFC',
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
