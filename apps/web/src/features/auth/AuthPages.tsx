import { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { apiClient } from '../../services/apiClient';
import { getRoleHomePath } from '../../utilities/permissions';
import { formatUtcTimestamp } from '../../utilities/formatters';
import { PageTransition } from '../../components/motion/MotionPrimitives';
import { Button, Select, StatusBadge, TextInput } from '../../components/ui';
import { InlineAlert } from '../../components/feedback';
import type { OrgType } from '../../types/domain';

const DEV_PERSONAS = [
  {
    label: 'Procurement Officer (Elena Vance)',
    roleTag: 'BUYER',
    email: 'officer@northstar.dev',
    mfa: '123456',
  },
  {
    label: 'Org Admin Buyer (Clara Sterling)',
    roleTag: 'ORG ADMIN',
    email: 'org.admin@northstar.dev',
    mfa: '123456',
  },
  {
    label: 'Evaluator (Dr. Marcus Chen)',
    roleTag: 'EVALUATOR',
    email: 'evaluator@northstar.dev',
    mfa: '',
  },
  {
    label: 'Vendor — Apex CleanGrid (Priya Nair)',
    roleTag: 'VENDOR',
    email: 'vendor@apexcleangrid.dev',
    mfa: '',
  },
  {
    label: 'Platform Admin (Jordan Hayes)',
    roleTag: 'PLATFORM',
    email: 'platform.admin@tenderly.dev',
    mfa: '123456',
  },
];

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { login } = useAuth();
  const prefersReduced = useReducedMotion();
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const [email, setEmail] = useState('officer@northstar.dev');
  const [password, setPassword] = useState(apiClient.isMockMode ? 'demo-only-pass' : '');
  const [showPassword, setShowPassword] = useState(false);
  const [totpCode, setTotpCode] = useState(apiClient.isMockMode ? '123456' : '');
  const [showReset, setShowReset] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const selectedPersona = DEV_PERSONAS.find((p) => p.email === email) ?? null;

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
          maxWidth: 1080,
          margin: '32px auto',
          padding: '0 20px',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))',
          gap: 24,
          alignItems: 'stretch',
        }}
      >
        <div
          className="card card-padded stack-md"
          style={{
            position: 'relative',
            overflow: 'hidden',
            background: 'linear-gradient(155deg, #06211c 0%, #0f172a 70%)',
            color: '#F8FAFC',
            borderColor: '#1e293b',
          }}
        >
          <motion.div
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: -60,
              right: -60,
              width: 220,
              height: 220,
              borderRadius: '9999px',
              background: 'radial-gradient(circle, rgba(20, 184, 166, 0.22) 0%, transparent 70%)',
              pointerEvents: 'none',
            }}
            animate={
              prefersReduced ? undefined : { scale: [1, 1.18, 1], opacity: [0.6, 0.95, 0.6] }
            }
            transition={{ repeat: Infinity, duration: 5.5, ease: 'easeInOut' }}
          />

          <div className="row-wrap" style={{ position: 'relative', zIndex: 1 }}>
            <motion.span
              animate={prefersReduced ? undefined : { rotate: [0, 4, -4, 0] }}
              transition={{ repeat: Infinity, duration: 6, ease: 'easeInOut' }}
              style={{ display: 'inline-flex' }}
            >
              <ShieldCheck size={24} color="#2DD4BF" aria-hidden="true" />
            </motion.span>
            <span style={{ fontWeight: 700, fontSize: '1.125rem' }}>
              Role-Based Workspace Access
            </span>
          </div>
          <p style={{ fontSize: '0.875rem', color: '#CBD5E1', position: 'relative', zIndex: 1 }}>
            Select a role below to sign in with tenant isolation and sealed bid protection.
          </p>
          <div className="stack-sm" style={{ marginTop: 4, position: 'relative', zIndex: 1 }}>
            <div style={{ fontSize: '0.8125rem', fontWeight: 600, color: '#5EEAD4' }}>
              Quick Sign-In Personas
            </div>
            {DEV_PERSONAS.map((p) => {
              const isSelected = email === p.email;
              return (
                <motion.button
                  key={p.email}
                  type="button"
                  whileHover={prefersReduced ? undefined : { x: 4 }}
                  whileTap={prefersReduced ? undefined : { scale: 0.99 }}
                  onClick={() => {
                    setEmail(p.email);
                    setPassword(apiClient.isMockMode ? 'demo-only-pass' : '');
                    setTotpCode(p.mfa);
                    setErrorMsg(null);
                    setShowReset(false);
                    passwordRef.current?.focus();
                  }}
                  style={{
                    position: 'relative',
                    textAlign: 'left',
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-md)',
                    border: isSelected ? '1px solid #14B8A6' : '1px solid #334155',
                    background: isSelected ? 'rgba(20, 184, 166, 0.14)' : 'rgba(30, 41, 59, 0.8)',
                    color: '#F8FAFC',
                    fontSize: '0.8125rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    transition: 'border-color 0.2s ease, background-color 0.2s ease',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{p.label}</div>
                    <div className="mono" style={{ fontSize: '0.72rem', color: '#94A3B8' }}>
                      {p.email} {p.mfa ? '• MFA 123456' : '• No MFA'}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                    <span
                      className="mono"
                      style={{
                        fontSize: '0.68rem',
                        fontWeight: 700,
                        padding: '2px 7px',
                        borderRadius: '9999px',
                        background: isSelected ? '#0F766E' : '#0F172A',
                        color: isSelected ? '#FFFFFF' : '#94A3B8',
                      }}
                    >
                      {p.roleTag}
                    </span>
                    {isSelected ? <Check size={15} color="#2DD4BF" aria-hidden="true" /> : null}
                  </div>
                </motion.button>
              );
            })}
          </div>
        </div>

        <div className="card card-padded stack-md">
          <div>
            <h1 className="page-title">Sign In to Tenderly</h1>
            <p className="page-subtitle">Sign in with your organization credentials.</p>
          </div>

          <AnimatePresence mode="wait">
            {selectedPersona && !showReset ? (
              <motion.div
                key={selectedPersona.email}
                initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
                transition={{ duration: prefersReduced ? 0.01 : 0.18 }}
                style={{
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--color-primary-subtle)',
                  border: '1px solid var(--color-success-border)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  fontSize: '0.8125rem',
                }}
              >
                <span style={{ fontWeight: 600, color: 'var(--color-primary)' }}>
                  {selectedPersona.label}
                </span>
                <span className="mono" style={{ fontSize: '0.72rem', color: 'var(--color-text-secondary)' }}>
                  {selectedPersona.roleTag}
                </span>
              </motion.div>
            ) : null}
          </AnimatePresence>

          {errorMsg ? (
            <InlineAlert tone="error" title="Authentication Failed">
              {errorMsg}
            </InlineAlert>
          ) : null}

          <AnimatePresence mode="wait">
            {!showReset ? (
              <motion.form
                key="login-form"
                onSubmit={handleSubmit}
                className="stack-md"
                initial={prefersReduced ? { opacity: 1 } : { opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={prefersReduced ? { opacity: 0 } : { opacity: 0, x: 6 }}
                transition={{ duration: prefersReduced ? 0.01 : 0.2 }}
              >
                <TextInput
                  label="Work Email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <div style={{ position: 'relative' }}>
                  <TextInput
                    ref={passwordRef}
                    label="Password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    style={{ paddingRight: 42 }}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    style={{
                      position: 'absolute',
                      right: 8,
                      bottom: 6,
                      width: 30,
                      height: 30,
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--color-text-muted)',
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {showPassword ? (
                      <EyeOff size={16} aria-hidden="true" />
                    ) : (
                      <Eye size={16} aria-hidden="true" />
                    )}
                  </button>
                </div>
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
              </motion.form>
            ) : (
              <motion.div
                key="reset-form"
                className="stack-md"
                initial={prefersReduced ? { opacity: 1 } : { opacity: 0, x: 6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={prefersReduced ? { opacity: 0 } : { opacity: 0, x: -6 }}
                transition={{ duration: prefersReduced ? 0.01 : 0.2 }}
              >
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
                {resetSent ? (
                  <InlineAlert tone="success" title="Reset Instructions Dispatched">
                    If an active account matches that email, password reset instructions have been
                    dispatched.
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
              </motion.div>
            )}
          </AnimatePresence>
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
