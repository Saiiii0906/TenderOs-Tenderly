import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { apiClient } from '../../services/apiClient';
import { getRoleHomePath } from '../../utilities/permissions';
import { formatUtcTimestamp } from '../../utilities/formatters';
import { PageTransition } from '../../components/motion/MotionPrimitives';
import { Button, Select, StatusBadge, TextInput } from '../../components/ui';
import { InlineAlert } from '../../components/feedback';
import type { OrgType } from '../../types/domain';

const DEV_PERSONAS = [
  { label: 'Procurement Officer (Elena Vance)', email: 'officer@northstar.dev', mfa: '123456' },
  { label: 'Org Admin Buyer (Clara Sterling)', email: 'org.admin@northstar.dev', mfa: '123456' },
  { label: 'Evaluator (Dr. Marcus Chen)', email: 'evaluator@northstar.dev', mfa: '' },
  { label: 'Vendor — Apex CleanGrid (Priya Nair)', email: 'vendor@apexcleangrid.dev', mfa: '' },
  {
    label: 'Platform Admin [Blind] (Jordan Hayes)',
    email: 'platform.admin@tenderly.dev',
    mfa: '123456',
  },
];

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { login } = useAuth();
  const [email, setEmail] = useState('officer@northstar.dev');
  const [password, setPassword] = useState(apiClient.isMockMode ? 'demo-only-pass' : '');
  const [totpCode, setTotpCode] = useState(apiClient.isMockMode ? '123456' : '');
  const [showReset, setShowReset] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      const membership = await login({ email, password, totpCode });
      const fallbackHome = getRoleHomePath(membership?.role ?? null, membership?.orgType ?? null);
      const returnTo = searchParams.get('returnTo');
      const canUseReturnTo =
        Boolean(returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//')) &&
        !(returnTo?.startsWith('/admin') && membership?.role !== 'PLATFORM_ADMIN') &&
        !(returnTo?.startsWith('/buyer') && membership?.orgType !== 'BUYER') &&
        !(returnTo?.startsWith('/vendor') && membership?.orgType !== 'VENDOR') &&
        !(returnTo?.startsWith('/evaluator') && membership?.role !== 'EVALUATOR') &&
        !(returnTo?.startsWith('/org/') && membership?.role !== 'ORG_ADMIN');
      navigate(canUseReturnTo && returnTo ? returnTo : fallbackHome, { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <PageTransition>
      <div
        style={{
          maxWidth: 1060,
          margin: '32px auto',
          padding: '0 20px',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: 24,
          alignItems: 'stretch',
        }}
      >
        <div
          className="card card-padded stack-md"
          style={{
            backgroundColor: 'var(--color-nav-bg)',
            color: '#F8FAFC',
            borderColor: 'var(--color-nav-border)',
          }}
        >
          <div className="row-wrap">
            <ShieldCheck size={24} color="#14B8A6" aria-hidden="true" />
            <span style={{ fontWeight: 700, fontSize: '1.125rem' }}>
              Tenderly Security Invariants
            </span>
          </div>
          <p style={{ fontSize: '0.875rem', color: '#CBD5E1' }}>
            {apiClient.isMockMode
              ? 'Development-only mock authentication simulates role-based access control.'
              : 'Live NestJS API authentication with Argon2id hashing, HttpOnly cookies, CSRF tokens, and strict tenant isolation.'}
          </p>
          <div className="stack-sm" style={{ marginTop: 8 }}>
            <div style={{ fontSize: '0.8125rem', fontWeight: 600, color: '#5EEAD4' }}>
              {apiClient.isMockMode
                ? 'Quick-Fill Development Persona:'
                : 'Seeded Workspace Accounts:'}
            </div>
            {DEV_PERSONAS.map((p) => (
              <button
                key={p.email}
                type="button"
                onClick={() => {
                  setEmail(p.email);
                  setPassword(apiClient.isMockMode ? 'demo-only-pass' : '');
                  setTotpCode(apiClient.isMockMode ? p.mfa : '');
                  setErrorMsg(null);
                }}
                style={{
                  textAlign: 'left',
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid #334155',
                  background: '#1E293B',
                  color: '#F8FAFC',
                  fontSize: '0.8125rem',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontWeight: 600 }}>{p.label}</div>
                <div className="mono" style={{ fontSize: '0.72rem', color: '#94A3B8' }}>
                  {p.email} {p.mfa ? '• MFA 123456' : '• No MFA'}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="card card-padded stack-md">
          <div>
            <h1 className="page-title">Sign In to Tenderly</h1>
            <p className="page-subtitle">
              Development-only mock sign-in (never enter real passwords).
            </p>
          </div>

          {errorMsg ? (
            <InlineAlert tone="error" title="Authentication Failed">
              {errorMsg}
            </InlineAlert>
          ) : null}

          {!showReset ? (
            <form onSubmit={handleSubmit} className="stack-md">
              <TextInput
                label="Work Email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <TextInput
                label="Password (Mock Placeholder)"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <TextInput
                label="6-Digit TOTP MFA Code (if enabled)"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="123456"
              />
              <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                <button
                  type="button"
                  onClick={() => {
                    setShowReset(true);
                    setResetSent(false);
                  }}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--color-primary)',
                    fontSize: '0.8125rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  Forgot Password?
                </button>
                <Link to="/register" style={{ fontSize: '0.8125rem', fontWeight: 600 }}>
                  Register Organization
                </Link>
              </div>
              <Button type="submit" loading={loading}>
                Sign In
              </Button>
            </form>
          ) : (
            <div className="stack-md">
              <TextInput
                label="Account Email for Password Reset"
                type="email"
                value={email}
                onChange={(e) => {
                  setErrorMsg(null);
                  setResetSent(false);
                  setEmail(e.target.value);
                }}
              />
              {errorMsg ? (
                <InlineAlert tone="error" title="Reset Request Failed">
                  {errorMsg}
                </InlineAlert>
              ) : null}
              {resetSent ? (
                <InlineAlert tone="success" title="Reset Instructions Dispatched">
                  {apiClient.isMockMode
                    ? 'Mock mode: in production, a short-lived reset link is sent via Amazon SES.'
                    : 'If an active account matches that email, reset instructions were sent to local Mailpit SMTP.'}
                </InlineAlert>
              ) : null}
              <div className="row-wrap">
                <Button
                  onClick={async () => {
                    setErrorMsg(null);
                    setResetSent(false);
                    try {
                      if (apiClient.requestPasswordReset) {
                        await apiClient.requestPasswordReset(email);
                      }
                      setResetSent(true);
                    } catch (err) {
                      setErrorMsg(
                        err instanceof Error ? err.message : 'Unable to send reset instructions.',
                      );
                    }
                  }}
                >
                  Send Reset Link
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setErrorMsg(null);
                    setShowReset(false);
                  }}
                >
                  Back to Sign In
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </PageTransition>
  );
}

export function RegisterOrgPage() {
  const [name, setName] = useState('');
  const [orgType, setOrgType] = useState<OrgType>('VENDOR');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [countryCode, setCountryCode] = useState('US');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminFullName, setAdminFullName] = useState('');
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      const res = await apiClient.registerOrganization({
        name,
        orgType,
        registrationNumber,
        countryCode,
        adminEmail,
        adminFullName,
      });
      setResultMsg(
        `${res.organization.name} created with status ${res.organization.status}. ${res.message}`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <PageTransition>
      <div style={{ maxWidth: 680, margin: '32px auto', padding: '0 20px' }}>
        <div className="card card-padded stack-md">
          <div>
            <h1 className="page-title">Organization Onboarding</h1>
            <p className="page-subtitle">
              Register a Buyer or Vendor organization. New organizations enter Pending Verification
              until Platform Admin approval.
            </p>
          </div>
          {errorMsg ? (
            <InlineAlert tone="error" title="Registration Error">
              {errorMsg}
            </InlineAlert>
          ) : null}
          {resultMsg ? (
            <InlineAlert tone="success" title="Application Submitted">
              {resultMsg}
            </InlineAlert>
          ) : null}
          <form onSubmit={onSubmit} className="stack-md">
            <Select
              label="Organization Type"
              value={orgType}
              onChange={(e) => setOrgType(e.target.value as OrgType)}
              options={[
                { value: 'VENDOR', label: 'Vendor / Supplier Organization' },
                { value: 'BUYER', label: 'Buyer / Procuring Entity' },
              ]}
            />
            <TextInput
              label="Legal Organization Name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <div className="grid-2">
              <TextInput
                label="Tax / Registration ID"
                required
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value)}
              />
              <TextInput
                label="Country Code (ISO-2)"
                required
                maxLength={2}
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
              />
            </div>
            <div className="grid-2">
              <TextInput
                label="Organization Admin Name"
                required
                value={adminFullName}
                onChange={(e) => setAdminFullName(e.target.value)}
              />
              <TextInput
                label="Organization Admin Email"
                type="email"
                required
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
              />
            </div>
            <div className="row-wrap">
              <Button type="submit" loading={loading}>
                Submit Onboarding Request
              </Button>
              <Link to="/login" className="t-btn t-btn--secondary">
                Back to Sign In
              </Link>
            </div>
          </form>
        </div>
      </div>
    </PageTransition>
  );
}

export function AccessDeniedPage() {
  const { activeRole, activeMembership } = useAuth();
  return (
    <PageTransition>
      <div style={{ maxWidth: 640, margin: '48px auto', padding: '0 20px' }}>
        <div className="card card-padded stack-md">
          <div className="row-wrap">
            <Lock size={22} color="#DC2626" aria-hidden="true" />
            <StatusBadge label="403 Forbidden" tone="error" />
          </div>
          <h1 className="page-title">Access Denied</h1>
          <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
            Your current role (<strong>{activeRole ?? 'Unauthenticated'}</strong>) does not have
            permission to view this workspace or resource.
          </p>
          <div className="row-wrap">
            <Link
              to={getRoleHomePath(activeRole, activeMembership?.orgType ?? null)}
              className="t-btn t-btn--primary"
            >
              Return to Authorized Workspace
            </Link>
            <Link to="/tenders" className="t-btn t-btn--secondary">
              Browse Public Tenders
            </Link>
          </div>
        </div>
      </div>
    </PageTransition>
  );
}

export function SessionsPage() {
  const queryClient = useQueryClient();
  const { notify } = useAuth();
  const { data: sessions = [], isLoading } = useQuery({
    queryKey: ['my-sessions'],
    queryFn: () => apiClient.getSessions(),
  });
  const revokeMutation = useMutation({
    mutationFn: (id: string) => apiClient.revokeSession(id),
    onSuccess: () => {
      notify('Session revoked.', 'info');
      void queryClient.invalidateQueries({ queryKey: ['my-sessions'] });
    },
  });

  return (
    <PageTransition>
      <div className="stack-md">
        <div>
          <h1 className="page-title">Active Sessions & Security</h1>
          <p className="page-subtitle">Manage active refresh sessions for your account.</p>
        </div>
        {isLoading ? null : (
          <div className="stack-sm">
            {sessions.map((s) => (
              <div
                key={s.id}
                className="card card-padded"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ fontWeight: 600 }}>{s.deviceLabel}</div>
                  <div
                    className="mono"
                    style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}
                  >
                    IP {s.ipMasked} • Expires {formatUtcTimestamp(s.expiresAt)}
                  </div>
                </div>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={s.current}
                  onClick={() => revokeMutation.mutate(s.id)}
                >
                  {s.current ? 'Current Session' : 'Revoke'}
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </PageTransition>
  );
}
