import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react';
import { MOTION_DISTANCES, MOTION_DURATIONS, MOTION_EASING } from './motionTokens';
import type { AiJobStatus } from '../../types/domain';
import { AlertTriangle, Check, CheckCircle2, Clock, Loader2, Sparkles } from 'lucide-react';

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
      tone: 'var(--color-text-secondary)',
      bg: 'var(--color-surface-subtle)',
      border: 'var(--color-border-strong)',
      icon: <Clock size={16} aria-hidden="true" />,
    },
    PROCESSING: {
      label: 'Analyzing Document Pack',
      tone: 'var(--color-primary)',
      bg: 'var(--color-primary-subtle)',
      border: 'var(--color-success-border)',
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
      tone: 'var(--color-warning)',
      bg: 'var(--color-warning-bg)',
      border: 'var(--color-warning-border)',
      icon: <Sparkles size={16} aria-hidden="true" />,
    },
    COMPLETED: {
      label: 'Reviewed & Verified',
      tone: 'var(--color-success)',
      bg: 'var(--color-success-bg)',
      border: 'var(--color-success-border)',
      icon: <CheckCircle2 size={16} aria-hidden="true" />,
    },
    FAILED: {
      label: 'AI Job Failed',
      tone: 'var(--color-error)',
      bg: 'var(--color-error-bg)',
      border: 'var(--color-error-border)',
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
 * Animated dark-emerald & teal atmospheric hero backdrop with slow Ken Burns drift,
 * glowing aurora orbs, and animated SVG geometric flow lines.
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
        backgroundColor: '#031A15',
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
          opacity: 0.38,
          mixBlendMode: 'luminosity',
          willChange: 'transform',
        }}
        animate={
          prefersReduced
            ? undefined
            : {
                scale: [1, 1.06, 1],
                x: [0, -10, 0],
              }
        }
        transition={
          prefersReduced
            ? undefined
            : {
                repeat: Infinity,
                duration: 20,
                ease: 'easeInOut',
              }
        }
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(128deg, rgba(3, 26, 21, 0.94) 0%, rgba(6, 46, 37, 0.86) 52%, rgba(13, 148, 136, 0.42) 100%)',
        }}
      />
      {/* Animated Dark-Green Aurora Orbs */}
      <motion.div
        style={{
          position: 'absolute',
          top: '-18%',
          left: '-8%',
          width: 480,
          height: 480,
          borderRadius: '9999px',
          background:
            'radial-gradient(circle, rgba(16, 185, 129, 0.24) 0%, rgba(6, 78, 59, 0.06) 55%, transparent 72%)',
          filter: 'blur(24px)',
          pointerEvents: 'none',
        }}
        animate={
          prefersReduced
            ? undefined
            : {
                x: [0, 42, -16, 0],
                y: [0, 24, -12, 0],
                scale: [1, 1.12, 0.96, 1],
              }
        }
        transition={
          prefersReduced ? undefined : { repeat: Infinity, duration: 16, ease: 'easeInOut' }
        }
      />
      <motion.div
        style={{
          position: 'absolute',
          bottom: '-22%',
          right: '8%',
          width: 520,
          height: 520,
          borderRadius: '9999px',
          background:
            'radial-gradient(circle, rgba(20, 184, 166, 0.26) 0%, rgba(5, 150, 105, 0.08) 55%, transparent 72%)',
          filter: 'blur(28px)',
          pointerEvents: 'none',
        }}
        animate={
          prefersReduced
            ? undefined
            : {
                x: [0, -36, 18, 0],
                y: [0, -28, 10, 0],
                scale: [1, 1.1, 0.95, 1],
              }
        }
        transition={
          prefersReduced
            ? undefined
            : { repeat: Infinity, duration: 19, delay: 1.2, ease: 'easeInOut' }
        }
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
          opacity: 0.42,
          pointerEvents: 'none',
        }}
      >
        <motion.path
          d="M-40 360 C 220 260, 460 410, 740 240 C 940 120, 1090 190, 1240 90"
          stroke="#10B981"
          strokeOpacity="0.45"
          strokeWidth="1.5"
          strokeDasharray="10 8"
          animate={prefersReduced ? undefined : { strokeDashoffset: [0, -72] }}
          transition={
            prefersReduced ? undefined : { repeat: Infinity, duration: 6, ease: 'linear' }
          }
        />
        <motion.path
          d="M-20 420 C 260 340, 520 220, 820 310 C 980 360, 1120 270, 1240 220"
          stroke="#34D399"
          strokeOpacity="0.28"
          strokeWidth="1.25"
          strokeDasharray="6 10"
          animate={prefersReduced ? undefined : { strokeDashoffset: [0, 64] }}
          transition={
            prefersReduced ? undefined : { repeat: Infinity, duration: 8, ease: 'linear' }
          }
        />
        <motion.circle
          cx="220"
          cy="120"
          r="3.5"
          fill="#34D399"
          animate={prefersReduced ? undefined : { opacity: [0.35, 1, 0.35], r: [2.5, 4.5, 2.5] }}
          transition={{ repeat: Infinity, duration: 4.2, ease: 'easeInOut' }}
        />
        <motion.circle
          cx="610"
          cy="95"
          r="3.5"
          fill="#6EE7B7"
          animate={prefersReduced ? undefined : { opacity: [0.3, 0.95, 0.3], r: [2.5, 4.2, 2.5] }}
          transition={{ repeat: Infinity, duration: 5.2, delay: 1.1, ease: 'easeInOut' }}
        />
        <motion.circle
          cx="980"
          cy="370"
          r="4"
          fill="#10B981"
          animate={prefersReduced ? undefined : { opacity: [0.35, 1, 0.35], r: [2.5, 5, 2.5] }}
          transition={{ repeat: Infinity, duration: 5.8, delay: 0.6, ease: 'easeInOut' }}
        />
      </svg>
    </div>
  );
}

/**
 * Dynamic, step-by-step animated procurement pipeline for the Public Landing Page.
 * Cycles automatically through stages one after another and lets users click any stage.
 */
export function HeroWorkflowGraphic() {
  const prefersReduced = useReducedMotion();
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  const steps = [
    {
      step: '01',
      title: 'Tender Published',
      summary: 'Versioned RFP & Criteria Locked',
      detail: 'TND-2026-104 • Server-authoritative UTC deadline & 72h amendment rule.',
      badge: 'Published',
      badgeBg: '#ECFDF5',
      badgeFg: '#047857',
    },
    {
      step: '02',
      title: 'Vendor Proposals',
      summary: 'Two-Envelope Cryptographic Isolation',
      detail: 'Cover 1 technical & Cover 2 financial remain sealed in private S3 until opening.',
      badge: 'Sealed',
      badgeBg: '#F1F5F9',
      badgeFg: '#0F172A',
    },
    {
      step: '03',
      title: 'Evaluation',
      summary: 'COI Gate & Evidence Review',
      detail:
        'Evaluators clear COI before scoring Cover 1; financial quotes unlock only after qualification.',
      badge: 'Under Review',
      badgeBg: '#F0F9FF',
      badgeFg: '#0369A1',
    },
    {
      step: '04',
      title: 'Award',
      summary: 'Dual Approval & Public Notice',
      detail: 'Separation of duties enforced; immutable receipt & public award notice issued.',
      badge: 'Awarded',
      badgeBg: '#CCFBF1',
      badgeFg: '#0F766E',
    },
  ];

  useEffect(() => {
    if (prefersReduced || paused) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % steps.length);
    }, 2600);
    return () => window.clearInterval(timer);
  }, [prefersReduced, paused, steps.length]);

  const current = steps[activeIndex] ?? steps[0]!;

  return (
    <div
      className="card"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      style={{
        padding: '24px',
        background: 'var(--color-surface)',
        border: '1px solid var(--color-border)',
        boxShadow: 'var(--shadow-lg)',
      }}
      aria-label="End-to-End Sealed Procurement Pipeline"
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingBottom: '14px',
          marginBottom: '16px',
          borderBottom: '1px solid var(--color-border)',
          gap: 12,
        }}
      >
        <span
          style={{ fontWeight: 700, fontSize: '0.9375rem', color: 'var(--color-text-primary)' }}
        >
          End-to-End Sealed Procurement Pipeline
        </span>
        <span
          className="mono"
          style={{
            fontSize: '0.75rem',
            fontWeight: 600,
            color: '#047857',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <motion.span
            style={{
              width: 7,
              height: 7,
              borderRadius: '9999px',
              background: '#10B981',
              display: 'inline-block',
            }}
            animate={prefersReduced ? undefined : { scale: [1, 1.45, 1], opacity: [0.6, 1, 0.6] }}
            transition={{ repeat: Infinity, duration: 1.5, ease: 'easeInOut' }}
          />
          Step {current.step} / 04
        </span>
      </div>

      {/* Horizontal Dynamic Stepper Track */}
      <div
        style={{
          position: 'relative',
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: 8,
          marginBottom: 16,
        }}
      >
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: 18,
            left: '12%',
            right: '12%',
            height: 3,
            background: '#E2E8F0',
            borderRadius: 999,
            zIndex: 0,
          }}
        >
          <motion.div
            style={{
              height: '100%',
              background: 'linear-gradient(90deg, #059669, #14B8A6)',
              borderRadius: 999,
              transformOrigin: 'left',
            }}
            animate={{ width: `${(activeIndex / (steps.length - 1)) * 100}%` }}
            transition={{ duration: prefersReduced ? 0.01 : 0.45, ease: MOTION_EASING.standard }}
          />
        </div>

        {steps.map((item, idx) => {
          const isActive = idx === activeIndex;
          const isDone = idx < activeIndex;
          return (
            <button
              key={item.step}
              type="button"
              onClick={() => setActiveIndex(idx)}
              style={{
                position: 'relative',
                zIndex: 1,
                background: 'transparent',
                border: 'none',
                padding: '2px 4px',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 6,
                textAlign: 'center',
              }}
            >
              <motion.span
                animate={{
                  scale: isActive && !prefersReduced ? 1.12 : 1,
                  backgroundColor: isActive ? '#0F766E' : isDone ? '#059669' : '#FFFFFF',
                  color: isActive || isDone ? '#FFFFFF' : '#475569',
                  borderColor: isActive ? '#0F766E' : isDone ? '#059669' : '#CBD5E1',
                }}
                transition={{ duration: 0.22 }}
                className="mono"
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: '9999px',
                  border: '2px solid',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  boxShadow: isActive ? '0 0 0 4px rgba(20, 184, 166, 0.2)' : 'none',
                }}
              >
                {isDone ? <Check size={15} strokeWidth={2.5} aria-hidden="true" /> : item.step}
              </motion.span>
              <span
                style={{
                  fontSize: '0.72rem',
                  fontWeight: isActive ? 700 : 500,
                  color: isActive ? 'var(--color-text-primary)' : 'var(--color-text-muted)',
                  lineHeight: 1.2,
                }}
              >
                {item.title}
              </span>
            </button>
          );
        })}
      </div>

      {/* Animated Active Stage Spotlight */}
      <div style={{ minHeight: 124 }}>
        <AnimatePresence mode="wait">
          <motion.div
            key={current.step}
            initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -10 }}
            transition={{ duration: prefersReduced ? 0.01 : 0.28, ease: MOTION_EASING.standard }}
            style={{
              padding: '16px',
              borderRadius: 'var(--radius-md)',
              background: 'var(--color-surface-subtle)',
              border: '1px solid var(--color-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  className="mono"
                  style={{
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    color: '#0F766E',
                  }}
                >
                  STAGE {current.step}
                </span>
                <span
                  style={{
                    fontWeight: 700,
                    fontSize: '0.95rem',
                    color: 'var(--color-text-primary)',
                  }}
                >
                  {current.title}
                </span>
              </div>
              <span
                style={{
                  fontSize: '0.75rem',
                  fontWeight: 600,
                  padding: '3px 10px',
                  borderRadius: '9999px',
                  background: current.badgeBg,
                  color: current.badgeFg,
                }}
              >
                {current.badge}
              </span>
            </div>
            <div
              style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--color-text-primary)' }}
            >
              {current.summary}
            </div>
            <div
              style={{
                fontSize: '0.8125rem',
                color: 'var(--color-text-secondary)',
                lineHeight: 1.45,
              }}
            >
              {current.detail}
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
