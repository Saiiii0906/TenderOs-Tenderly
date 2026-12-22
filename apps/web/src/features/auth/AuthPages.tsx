import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Building2, CheckCircle2, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { apiClient } from '../../services/apiClient';
import { getRoleHomePath } from '../../utilities/permissions';
import { formatUtcTimestamp } from '../../utilities/formatters';
import { PageTransition } from '../../components/motion/MotionPrimitives';
import { Button, Select, StatusBadge, TextInput } from '../../components/ui';
import { InlineAlert } from '../../components/feedback';
import type { OrgType } from '../../types/domain';

function ArchitecturalAuthBackdrop({ prefersReduced }: { prefersReduced: boolean }) {
  return (
    <div
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 0,
        overflow: 'hidden',
      }}
    >
      {/* Subtle architectural dot grid */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage: 'radial-gradient(var(--color-border-strong) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
          opacity: 0.45,
        }}
      />
      <motion.div
        style={{
          position: 'absolute',
          top: '6%',
          left: '10%',
          width: 420,
          height: 420,
          borderRadius: '9999px',
          background:
            'radial-gradient(circle, rgba(13, 148, 136, 0.22) 0%, rgba(13, 148, 136, 0.04) 55%, transparent 72%)',
          filter: 'blur(20px)',
        }}
        animate={
          prefersReduced
            ? undefined
            : { x: [0, 40, -20, 0], y: [0, -24, 18, 0], scale: [1, 1.12, 0.96, 1] }
        }
        transition={{ repeat: Infinity, duration: 14, ease: 'easeInOut' }}
      />
      <motion.div
        style={{
          position: 'absolute',
          bottom: '4%',
          right: '10%',
          width: 460,
          height: 460,
          borderRadius: '9999px',
          background:
            'radial-gradient(circle, rgba(16, 185, 129, 0.20) 0%, rgba(16, 185, 129, 0.04) 55%, transparent 72%)',
          filter: 'blur(24px)',
        }}
        animate={
          prefersReduced
            ? undefined
            : { x: [0, -36, 22, 0], y: [0, 26, -16, 0], scale: [1, 1.1, 0.95, 1] }
        }
        transition={{ repeat: Infinity, duration: 17, delay: 0.8, ease: 'easeInOut' }}
      />
      <svg
        viewBox="0 0 1200 600"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          opacity: 0.72,
        }}
      >
        <motion.path
          d="M-60 440 C 260 320, 520 490, 820 300 C 990 190, 1120 240, 1260 120"
          stroke="#0D9488"
          strokeOpacity="0.45"
          strokeWidth="1.75"
          strokeDasharray="10 10"
          animate={prefersReduced ? undefined : { strokeDashoffset: [0, -80] }}
          transition={{ repeat: Infinity, duration: 6, ease: 'linear' }}
        />
        <motion.path
          d="M-40 170 C 240 260, 480 100, 790 215 C 980 285, 1110 205, 1260 315"
          stroke="#10B981"
          strokeOpacity="0.35"
          strokeWidth="1.5"
          strokeDasharray="6 10"
          animate={prefersReduced ? undefined : { strokeDashoffset: [0, 64] }}
          transition={{ repeat: Infinity, duration: 8, ease: 'linear' }}
        />
        <motion.circle
          cx="230"
          cy="205"
          r="4.5"
          fill="#0D9488"
          animate={prefersReduced ? undefined : { opacity: [0.4, 1, 0.4], r: [3.5, 6, 3.5] }}
          transition={{ repeat: Infinity, duration: 3.4, ease: 'easeInOut' }}
        />
        <motion.circle
          cx="610"
          cy="392"
          r="4"
          fill="#10B981"
          animate={prefersReduced ? undefined : { opacity: [0.35, 1, 0.35], r: [3, 5.5, 3] }}
          transition={{ repeat: Infinity, duration: 4.2, delay: 0.7, ease: 'easeInOut' }}
        />
        <motion.circle
          cx="960"
          cy="235"
          r="4.5"
          fill="#14B8A6"
          animate={prefersReduced ? undefined : { opacity: [0.4, 1, 0.4], r: [3.5, 6, 3.5] }}
          transition={{ repeat: Infinity, duration: 3.8, delay: 1.2, ease: 'easeInOut' }}
        />
      </svg>
    </div>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { login } = useAuth();
  const prefersReduced = useReducedMotion();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showReset, setShowReset] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      const membership = await login({ email, password });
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

  const statusLabel = loading
    ? 'Signing In'
    : email.includes('@') && password.length >= 4
      ? 'Ready'
      : 'Secure';

  return (
    <PageTransition>
      <div
        style={{
          position: 'relative',
          minHeight: 'calc(100vh - 140px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 'clamp(36px, 5vw, 64px) 20px',
          overflow: 'hidden',
        }}
      >
        {/* Minimal Architectural Background Motion (visible in both Light & Dark themes) */}
        <ArchitecturalAuthBackdrop prefersReduced={Boolean(prefersReduced)} />

        <motion.div
          initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 14, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: prefersReduced ? 0.01 : 0.35, ease: [0.22, 1, 0.36, 1] }}
          className="card"
          style={{
            position: 'relative',
            zIndex: 1,
            width: '100%',
            maxWidth: 480,
            overflow: 'hidden',
            boxShadow: 'var(--shadow-lg)',
          }}
        >
          {/* Precision Top Accent Beam */}
          <motion.div
            aria-hidden="true"
            initial={prefersReduced ? { scaleX: 1 } : { scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: prefersReduced ? 0.01 : 0.55, ease: [0.22, 1, 0.36, 1] }}
            style={{
              height: 3,
              transformOrigin: 'left',
              background: 'linear-gradient(90deg, var(--color-primary), var(--color-accent))',
            }}
          />

          <div className="stack-md" style={{ padding: 'clamp(24px, 4vw, 34px)' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div
                  style={{
                    position: 'relative',
                    width: 44,
                    height: 44,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <motion.svg
                    aria-hidden="true"
                    viewBox="0 0 44 44"
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
                    animate={prefersReduced ? undefined : { rotate: 360 }}
                    transition={{ repeat: Infinity, duration: 18, ease: 'linear' }}
                  >
                    <circle
                      cx="22"
                      cy="22"
                      r="20"
                      fill="none"
                      stroke="#0D9488"
                      strokeOpacity="0.75"
                      strokeWidth="1.75"
                      strokeDasharray="7 5"
                    />
                  </motion.svg>
                  <div
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 'var(--radius-full)',
                      background: 'var(--color-primary-subtle)',
                      border: '1px solid var(--color-border)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <ShieldCheck size={18} color="var(--color-primary)" aria-hidden="true" />
                  </div>
                </div>
                <div>
                  <h1 className="page-title" style={{ fontSize: '1.375rem' }}>
                    Sign In to Tenderly
                  </h1>
                  <p className="page-subtitle" style={{ marginTop: 2 }}>
                    Enter your organization credentials.
                  </p>
                </div>
              </div>

              <span
                className="mono"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: '0.7rem',
                  fontWeight: 600,
                  padding: '3px 9px',
                  borderRadius: 'var(--radius-full)',
                  background: 'var(--color-surface-subtle)',
                  border: '1px solid var(--color-border)',
                  color: 'var(--color-text-secondary)',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                <motion.span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: '9999px',
                    background: 'var(--color-accent)',
                    display: 'inline-block',
                  }}
                  animate={
                    prefersReduced ? undefined : { scale: [1, 1.45, 1], opacity: [0.6, 1, 0.6] }
                  }
                  transition={{ repeat: Infinity, duration: 2, ease: 'easeInOut' }}
                />
                <AnimatePresence mode="wait">
                  <motion.span
                    key={statusLabel}
                    initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 2 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -2 }}
                    transition={{ duration: 0.16 }}
                  >
                    {statusLabel}
                  </motion.span>
                </AnimatePresence>
              </span>
            </div>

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
                  initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  transition={{ duration: prefersReduced ? 0.01 : 0.2 }}
                >
                  <TextInput
                    label="Work Email"
                    type="email"
                    required
                    placeholder="name@organization.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                  <div style={{ position: 'relative' }}>
                    <TextInput
                      label="Password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      placeholder="Enter your password"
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
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <span>Sign In</span>
                      {!loading ? (
                        <ArrowRight size={15} className="t-btn__arrow" aria-hidden="true" />
                      ) : null}
                    </span>
                  </Button>
                </motion.form>
              ) : (
                <motion.div
                  key="reset-form"
                  className="stack-md"
                  initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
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
                            err instanceof Error
                              ? err.message
                              : 'Unable to send reset instructions.',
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

          <div
            style={{
              padding: '10px clamp(24px, 4vw, 34px)',
              background: 'var(--color-surface-subtle)',
              borderTop: '1px solid var(--color-border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '0.75rem',
              color: 'var(--color-text-muted)',
            }}
          >
            <span>Encrypted Session</span>
            <span>Role-Based Access</span>
          </div>
        </motion.div>
      </div>
    </PageTransition>
  );
}

export function RegisterOrgPage() {
  const prefersReduced = useReducedMotion();
  const [name, setName] = useState('');
  const [orgType, setOrgType] = useState<OrgType>('VENDOR');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [countryCode, setCountryCode] = useState('IN');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminFullName, setAdminFullName] = useState('');
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const isFormReady =
    name.trim().length > 1 &&
    registrationNumber.trim().length > 1 &&
    countryCode.trim().length === 2 &&
    adminFullName.trim().length > 1 &&
    adminEmail.includes('@');

  const statusLabel = loading
    ? 'Submitting'
    : resultMsg
      ? 'Submitted'
      : isFormReady
        ? 'Ready'
        : 'Onboarding';

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setResultMsg(null);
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
      <div
        style={{
          position: 'relative',
          minHeight: 'calc(100vh - 140px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 'clamp(32px, 5vw, 56px) 20px',
          overflow: 'hidden',
        }}
      >
        <ArchitecturalAuthBackdrop prefersReduced={Boolean(prefersReduced)} />

        <motion.div
          initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 14, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: prefersReduced ? 0.01 : 0.35, ease: [0.22, 1, 0.36, 1] }}
          className="card"
          style={{
            position: 'relative',
            zIndex: 1,
            width: '100%',
            maxWidth: 660,
            overflow: 'hidden',
            boxShadow: 'var(--shadow-lg)',
          }}
        >
          {/* Precision Top Accent Beam */}
          <motion.div
            aria-hidden="true"
            initial={prefersReduced ? { scaleX: 1 } : { scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: prefersReduced ? 0.01 : 0.55, ease: [0.22, 1, 0.36, 1] }}
            style={{
              height: 3,
              transformOrigin: 'left',
              background: 'linear-gradient(90deg, var(--color-primary), var(--color-accent))',
            }}
          />

          <div className="stack-md" style={{ padding: 'clamp(24px, 4vw, 34px)' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div
                  style={{
                    position: 'relative',
                    width: 44,
                    height: 44,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <motion.svg
                    aria-hidden="true"
                    viewBox="0 0 44 44"
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
                    animate={prefersReduced ? undefined : { rotate: 360 }}
                    transition={{ repeat: Infinity, duration: 18, ease: 'linear' }}
                  >
                    <circle
                      cx="22"
                      cy="22"
                      r="20"
                      fill="none"
                      stroke="#0D9488"
                      strokeOpacity="0.75"
                      strokeWidth="1.75"
                      strokeDasharray="7 5"
                    />
                  </motion.svg>
                  <div
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 'var(--radius-full)',
                      background: 'var(--color-primary-subtle)',
                      border: '1px solid var(--color-border)',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Building2 size={18} color="var(--color-primary)" aria-hidden="true" />
                  </div>
                </div>
                <div>
                  <h1 className="page-title" style={{ fontSize: '1.375rem' }}>
                    Organization Onboarding
                  </h1>
                  <p className="page-subtitle" style={{ marginTop: 2 }}>
                    Register a Buyer or Vendor workspace for Platform Admin verification.
                  </p>
                </div>
              </div>

              <span
                className="mono"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: '0.7rem',
                  fontWeight: 600,
                  padding: '3px 9px',
                  borderRadius: 'var(--radius-full)',
                  background: 'var(--color-surface-subtle)',
                  border: '1px solid var(--color-border)',
                  color: 'var(--color-text-secondary)',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                <motion.span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: '9999px',
                    background: resultMsg ? 'var(--color-success)' : 'var(--color-accent)',
                    display: 'inline-block',
                  }}
                  animate={
                    prefersReduced ? undefined : { scale: [1, 1.45, 1], opacity: [0.6, 1, 0.6] }
                  }
                  transition={{ repeat: Infinity, duration: 2, ease: 'easeInOut' }}
                />
                <AnimatePresence mode="wait">
                  <motion.span
                    key={statusLabel}
                    initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 2 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -2 }}
                    transition={{ duration: 0.16 }}
                  >
                    {statusLabel}
                  </motion.span>
                </AnimatePresence>
              </span>
            </div>

            <AnimatePresence mode="wait">
              {errorMsg ? (
                <motion.div
                  key="reg-error"
                  initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={{ duration: 0.18 }}
                >
                  <InlineAlert tone="error" title="Registration Error">
                    {errorMsg}
                  </InlineAlert>
                </motion.div>
              ) : null}
            </AnimatePresence>

            <AnimatePresence mode="wait">
              {resultMsg ? (
                <motion.div
                  key="reg-success"
                  initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={{ duration: 0.2 }}
                >
                  <InlineAlert tone="success" title="Application Submitted">
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <CheckCircle2 size={15} aria-hidden="true" />
                      <span>{resultMsg}</span>
                    </span>
                  </InlineAlert>
                </motion.div>
              ) : null}
            </AnimatePresence>

            <motion.form
              onSubmit={onSubmit}
              className="stack-md"
              initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: prefersReduced ? 0.01 : 0.25, delay: 0.05 }}
            >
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
                placeholder="e.g., Northstar Infrastructure Ltd."
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <div className="grid-2">
                <TextInput
                  label="Tax / Registration ID"
                  required
                  placeholder="e.g., GSTIN / CIN / EIN"
                  value={registrationNumber}
                  onChange={(e) => setRegistrationNumber(e.target.value)}
                />
                <TextInput
                  label="Country Code (ISO-2)"
                  required
                  maxLength={2}
                  placeholder="IN"
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value.toUpperCase())}
                />
              </div>
              <div className="grid-2">
                <TextInput
                  label="Organization Admin Name"
                  required
                  placeholder="Full name"
                  value={adminFullName}
                  onChange={(e) => setAdminFullName(e.target.value)}
                />
                <TextInput
                  label="Organization Admin Email"
                  type="email"
                  required
                  placeholder="admin@organization.com"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                />
              </div>
              <div className="row-wrap" style={{ paddingTop: 4 }}>
                <Button type="submit" loading={loading}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <span>Submit Onboarding Request</span>
                    {!loading ? (
                      <ArrowRight size={15} className="t-btn__arrow" aria-hidden="true" />
                    ) : null}
                  </span>
                </Button>
                <Link to="/login" className="t-btn t-btn--secondary">
                  Back to Sign In
                </Link>
              </div>
            </motion.form>
          </div>

          <div
            style={{
              padding: '10px clamp(24px, 4vw, 34px)',
              background: 'var(--color-surface-subtle)',
              borderTop: '1px solid var(--color-border)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '0.75rem',
              color: 'var(--color-text-muted)',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <span>Tenant Isolation</span>
            <span>Pending Platform Admin Verification</span>
          </div>
        </motion.div>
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
