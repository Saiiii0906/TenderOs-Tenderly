import type { ReactNode } from 'react';
import { MotionConfig, motion, useReducedMotion } from 'motion/react';
import { MOTION_DISTANCES, MOTION_DURATIONS, MOTION_EASING } from './motionTokens';
import type { AiJobStatus } from '../../types/domain';
import { AlertTriangle, CheckCircle2, Clock, Loader2, Sparkles } from 'lucide-react';

export function TenderlyMotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

/**
 * Subtle route/tab transition that never delays navigation exit
 * and falls back to opacity-only under prefers-reduced-motion.
 */
export function PageTransition({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  const prefersReduced = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: MOTION_DISTANCES.pageY }}
      animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
      transition={{
        duration: prefersReduced ? 0.01 : MOTION_DURATIONS.page,
        ease: MOTION_EASING.standard,
      }}
    >
      {children}
    </motion.div>
  );
}

export function StaggerContainer({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  const prefersReduced = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: {
          transition: {
            staggerChildren: prefersReduced ? 0 : MOTION_DISTANCES.staggerStep,
          },
        },
      }}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  const prefersReduced = useReducedMotion();
  return (
    <motion.div
      className={className}
      variants={{
        hidden: prefersReduced ? { opacity: 0 } : { opacity: 0, y: MOTION_DISTANCES.cardY },
        visible: {
          opacity: 1,
          y: 0,
          transition: {
            duration: prefersReduced ? 0.01 : MOTION_DURATIONS.component,
            ease: MOTION_EASING.standard,
          },
        },
      }}
    >
      {children}
    </motion.div>
  );
}

/**
 * Reusable AI Processing Indicator.
 * Never fakes completion percentages when actual worker progress is unknown.
 */
export function AiProcessingIndicator({
  status,
  subtitle,
}: {
  status: AiJobStatus;
  subtitle?: string;
}) {
  const prefersReduced = useReducedMotion();

  const meta: Record<
    AiJobStatus,
    { label: string; tone: string; bg: string; border: string; icon: ReactNode }
  > = {
    QUEUED: {
      label: 'Queued for AI Worker',
      tone: '#475569',
      bg: '#F1F5F9',
      border: '#CBD5E1',
      icon: <Clock size={16} aria-hidden="true" />,
    },
    PROCESSING: {
      label: 'Analyzing Document Pack',
      tone: '#0F766E',
      bg: '#F0FDFA',
      border: '#99F6E4',
      icon: (
        <motion.span
          style={{ display: 'inline-flex' }}
          animate={prefersReduced ? undefined : { rotate: 360 }}
          transition={
            prefersReduced ? undefined : { repeat: Infinity, duration: 1.4, ease: 'linear' }
          }
        >
          <Loader2 size={16} aria-hidden="true" />
        </motion.span>
      ),
    },
    NEEDS_REVIEW: {
      label: 'Needs Human Review',
      tone: '#B45309',
      bg: '#FFFBEB',
      border: '#FDE68A',
      icon: <Sparkles size={16} aria-hidden="true" />,
    },
    COMPLETED: {
      label: 'Reviewed & Verified',
      tone: '#047857',
      bg: '#ECFDF5',
      border: '#A7F3D0',
      icon: <CheckCircle2 size={16} aria-hidden="true" />,
    },
    FAILED: {
      label: 'AI Job Failed',
      tone: '#DC2626',
      bg: '#FEF2F2',
      border: '#FECACA',
      icon: <AlertTriangle size={16} aria-hidden="true" />,
    },
  };

  const current = meta[status];

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        padding: '10px 14px',
        borderRadius: 'var(--radius-md)',
        backgroundColor: current.bg,
        border: `1px solid ${current.border}`,
        color: current.tone,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        {current.icon}
        <div>
          <div style={{ fontWeight: 600, fontSize: '0.875rem' }}>{current.label}</div>
          {subtitle ? (
            <div style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}>
              {subtitle}
            </div>
          ) : null}
        </div>
      </div>
      {status === 'PROCESSING' && !prefersReduced ? (
        <motion.span
          aria-hidden="true"
          style={{
            width: 10,
            height: 10,
            borderRadius: '9999px',
            backgroundColor: '#0D9488',
          }}
          animate={{ scale: [1, 1.35, 1], opacity: [0.65, 1, 0.65] }}
          transition={{ repeat: Infinity, duration: 1.6, ease: 'easeInOut' }}
        />
      ) : null}
    </div>
  );
}

/**
 * Scroll-triggered section reveal for landing and multi-section pages.
 */
export function ScrollReveal({
  children,
  className = '',
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const prefersReduced = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 14 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{
        duration: prefersReduced ? 0.01 : MOTION_DURATIONS.hero,
        delay: prefersReduced ? 0 : delay,
        ease: MOTION_EASING.standard,
      }}
    >
      {children}
    </motion.div>
  );
}

/**
 * Subtle elevation micro-interaction for cards and interactive panels.
 */
export function HoverCard({
  children,
  className = '',
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  const prefersReduced = useReducedMotion();
  return (
    <motion.div
      className={className}
      style={style}
      whileHover={prefersReduced ? undefined : { y: -3, transition: { duration: 0.18 } }}
      transition={{ duration: 0.18, ease: MOTION_EASING.standard }}
    >
      {children}
    </motion.div>
  );
}

/**
 * Animated atmospheric hero backdrop using generated /hero-bg.jpg,
 * slow Ken Burns drift, dark navy/teal scrim, and subtle pulsing SVG network nodes.
 */
export function HeroBackdropMotion() {
  const prefersReduced = useReducedMotion();
  return (
    <div
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        zIndex: 0,
        backgroundColor: '#0F172A',
      }}
    >
      <motion.img
        src="/hero-bg.jpg"
        alt=""
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          objectPosition: 'center right',
          opacity: 0.55,
          willChange: 'transform',
        }}
        animate={
          prefersReduced
            ? undefined
            : {
                scale: [1, 1.045, 1],
                x: [0, -8, 0],
              }
        }
        transition={
          prefersReduced
            ? undefined
            : {
                repeat: Infinity,
                duration: 22,
                ease: 'easeInOut',
              }
        }
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(125deg, rgba(15, 23, 42, 0.94) 0%, rgba(15, 23, 42, 0.82) 52%, rgba(15, 118, 110, 0.34) 100%)',
        }}
      />
      <svg
        viewBox="0 0 1200 500"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          opacity: 0.32,
          pointerEvents: 'none',
        }}
      >
        <motion.circle
          cx="220"
          cy="120"
          r="3"
          fill="#2DD4BF"
          animate={prefersReduced ? undefined : { opacity: [0.3, 1, 0.3], r: [2.5, 4, 2.5] }}
          transition={{ repeat: Infinity, duration: 4.5, ease: 'easeInOut' }}
        />
        <motion.circle
          cx="610"
          cy="85"
          r="3"
          fill="#5EEAD4"
          animate={prefersReduced ? undefined : { opacity: [0.25, 0.95, 0.25], r: [2, 3.8, 2] }}
          transition={{ repeat: Infinity, duration: 5.5, delay: 1.1, ease: 'easeInOut' }}
        />
        <motion.circle
          cx="980"
          cy="390"
          r="3.5"
          fill="#14B8A6"
          animate={prefersReduced ? undefined : { opacity: [0.3, 1, 0.3], r: [2.5, 4.5, 2.5] }}
          transition={{ repeat: Infinity, duration: 6, delay: 0.6, ease: 'easeInOut' }}
        />
        <motion.path
          d="M220 120 L610 85 L980 390"
          stroke="#14B8A6"
          strokeOpacity="0.28"
          strokeWidth="1"
          strokeDasharray="6 6"
          initial={prefersReduced ? undefined : { pathLength: 0.2 }}
          animate={prefersReduced ? undefined : { pathLength: 1 }}
          transition={{ duration: 2.2, ease: 'easeOut' }}
        />
      </svg>
    </div>
  );
}

/**
 * Lightweight animated SVG + Motion procurement workflow visual for the Public Landing Page.
 * Keeps all text crisp and readable, respects prefers-reduced-motion.
 */
export function HeroWorkflowGraphic() {
  const prefersReduced = useReducedMotion();

  const steps = [
    {
      step: '01',
      title: 'Tender Published',
      detail: 'TND-2026-104 • v2 Corrigendum',
      badge: 'Published',
      badgeBg: '#ECFDF5',
      badgeFg: '#047857',
    },
    {
      step: '02',
      title: 'Vendor Proposals',
      detail: 'Cover 1 & Cover 2 Sealed • SHA-256',
      badge: 'Sealed',
      badgeBg: '#F1F5F9',
      badgeFg: '#0F172A',
    },
    {
      step: '03',
      title: 'Evaluation',
      detail: 'COI Cleared • AI Evidence Assist',
      badge: 'Under Review',
      badgeBg: '#F0F9FF',
      badgeFg: '#0369A1',
    },
    {
      step: '04',
      title: 'Award',
      detail: 'Dual Approval • Public Notice',
      badge: 'Human Decision',
      badgeBg: '#CCFBF1',
      badgeFg: '#0F766E',
    },
  ];

  return (
    <div
      className="card"
      style={{
        padding: '20px',
        background: '#FFFFFF',
        border: '1px solid var(--color-border)',
        boxShadow: 'var(--shadow-md)',
      }}
      aria-label="Tenderly procurement lifecycle workflow preview"
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingBottom: '12px',
          marginBottom: '14px',
          borderBottom: '1px solid var(--color-border)',
        }}
      >
        <span style={{ fontWeight: 600, fontSize: '0.875rem', color: 'var(--color-nav-bg)' }}>
          End-to-End Sealed Procurement Pipeline
        </span>
        <span
          className="mono"
          style={{
            fontSize: '0.75rem',
            padding: '2px 8px',
            borderRadius: '9999px',
            background: '#F0FDFA',
            color: '#0F766E',
            border: '1px solid #99F6E4',
          }}
        >
          AI assists, humans decide
        </span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', position: 'relative' }}>
        {steps.map((item, idx) => (
          <div
            key={item.step}
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch' }}
          >
            <motion.div
              initial={prefersReduced ? { opacity: 1 } : { opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{
                duration: prefersReduced ? 0.01 : MOTION_DURATIONS.hero,
                delay: prefersReduced ? 0 : idx * 0.1,
                ease: MOTION_EASING.standard,
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                padding: '12px 14px',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--color-border)',
                background: '#F8FAFC',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <span
                  className="mono"
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: '9999px',
                    background: 'var(--color-nav-bg)',
                    color: '#FFFFFF',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    flexShrink: 0,
                  }}
                >
                  {item.step}
                </span>
                <div>
                  <div
                    style={{ fontWeight: 600, fontSize: '0.875rem', color: 'var(--color-nav-bg)' }}
                  >
                    {item.title}
                  </div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}>
                    {item.detail}
                  </div>
                </div>
              </div>
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  padding: '3px 10px',
                  borderRadius: '9999px',
                  background: item.badgeBg,
                  color: item.badgeFg,
                  whiteSpace: 'nowrap',
                }}
              >
                {item.badge}
              </span>
            </motion.div>

            {idx < steps.length - 1 ? (
              <div
                aria-hidden="true"
                style={{
                  display: 'flex',
                  justifyContent: 'center',
                  height: 16,
                  alignItems: 'center',
                }}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <motion.path
                    d="M8 1V13M8 13L4 9M8 13L12 9"
                    stroke="#0D9488"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    initial={prefersReduced ? { pathLength: 1 } : { pathLength: 0.2, opacity: 0.5 }}
                    animate={{ pathLength: 1, opacity: 1 }}
                    transition={{
                      duration: prefersReduced ? 0.01 : 0.45,
                      delay: prefersReduced ? 0 : idx * 0.14 + 0.15,
                    }}
                  />
                </svg>
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
