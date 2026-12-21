import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Clock,
  FileCheck2,
  Lock,
  Shield,
  Sparkles,
} from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { formatUtcTimestamp } from '../../utilities/formatters';
import {
  HeroBackdropMotion,
  HeroWorkflowGraphic,
  HoverCard,
  PageTransition,
  ScrollReveal,
  StaggerContainer,
  StaggerItem,
} from '../../components/motion/MotionPrimitives';
import { StatusBadge, tenderStatusTone } from '../../components/ui';
import { Skeleton } from '../../components/feedback';

export function LandingPage() {
  const prefersReduced = useReducedMotion();
  const tickerRef = useRef<HTMLDivElement | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const resumeTimerRef = useRef<number | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['public-tenders-featured'],
    queryFn: () =>
      apiClient.listTenders({
        scope: 'public',
        limit: 8,
        sortBy: 'publishedAt',
        sortOrder: 'desc',
      }),
  });

  const tenders = data?.data ?? [];
  const shouldAutoScroll = !prefersReduced && tenders.length > 2;
  const displayRows = shouldAutoScroll ? [...tenders, ...tenders] : tenders;

  useEffect(() => {
    if (!shouldAutoScroll) return;
    let rafId = 0;
    let lastTime = performance.now();

    const step = (now: number) => {
      const dt = Math.min(now - lastTime, 64);
      lastTime = now;
      const el = tickerRef.current;
      if (el && !isPaused) {
        const half = el.scrollHeight / 2;
        if (half > 0) {
          el.scrollTop += (dt / 1000) * 28;
          if (el.scrollTop >= half) {
            el.scrollTop -= half;
          }
        }
      }
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
      if (resumeTimerRef.current) {
        window.clearTimeout(resumeTimerRef.current);
      }
    };
  }, [shouldAutoScroll, isPaused]);

  const pauseTemporarily = () => {
    setIsPaused(true);
    if (resumeTimerRef.current) {
      window.clearTimeout(resumeTimerRef.current);
    }
    resumeTimerRef.current = window.setTimeout(() => {
      setIsPaused(false);
    }, 1800);
  };

  return (
    <PageTransition>
      <section
        style={{
          position: 'relative',
          overflow: 'hidden',
          padding: 'clamp(36px, 5vw, 64px) 20px clamp(32px, 4vw, 56px)',
          borderBottom: '1px solid #064E3B',
        }}
      >
        <HeroBackdropMotion />
        <div className="t-hero-grid">
          <div className="stack-md">
            <span
              className="mono"
              style={{
                alignSelf: 'flex-start',
                fontSize: '0.75rem',
                fontWeight: 600,
                padding: '5px 12px',
                borderRadius: '9999px',
                background: 'rgba(20, 184, 166, 0.16)',
                border: '1px solid rgba(94, 234, 212, 0.35)',
                color: '#5EEAD4',
              }}
            >
              Enterprise eProcurement Platform
            </span>
            <h1
              style={{
                fontSize: 'clamp(1.85rem, 3.4vw, 2.75rem)',
                lineHeight: 1.12,
                fontWeight: 700,
                color: '#FFFFFF',
                letterSpacing: '-0.02em',
              }}
            >
              Transparent Enterprise & Public Procurement
            </h1>
            <p style={{ fontSize: '1.05rem', color: '#CBD5E1', maxWidth: 580, lineHeight: 1.6 }}>
              Publish versioned tenders, enforce server-authoritative deadlines, isolate
              Two-Envelope proposals until opening, and accelerate compliance checks with
              evidence-linked AI.
            </p>
            <div className="row-wrap" style={{ paddingTop: 8 }}>
              <Link to="/tenders" className="t-btn t-btn--primary">
                <span>Browse Open Tenders</span>
                <ArrowRight size={16} className="t-btn__arrow" aria-hidden="true" />
              </Link>
              <Link to="/register" className="t-btn t-btn--hero-glass">
                Register Organization
              </Link>
              <Link to="/login" className="t-btn t-btn--hero-ghost">
                Sign In
              </Link>
            </div>
          </div>

          <HeroWorkflowGraphic />
        </div>
      </section>

      <section
        id="workflow"
        style={{
          padding: '44px 20px 28px',
          maxWidth: 1320,
          margin: '0 auto',
        }}
      >
        <ScrollReveal>
          <h2 style={{ fontSize: '1.375rem', fontWeight: 700, marginBottom: 18 }}>
            How Tenderly Protects Procurement Integrity
          </h2>
          <StaggerContainer>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
                gap: 20,
              }}
            >
              {[
                {
                  icon: <Lock size={22} aria-hidden="true" />,
                  title: 'Two-Envelope Sealing',
                  desc: 'Cover 1 technical proposals are evaluated before Cover 2 financial quotes unlock.',
                },
                {
                  icon: <CheckCircle2 size={22} aria-hidden="true" />,
                  title: 'COI & Separation of Duties',
                  desc: 'Evaluators attest independence prior to viewing bids; Platform Admins remain blind.',
                },
                {
                  icon: <Sparkles size={22} aria-hidden="true" />,
                  title: 'Evidence-Linked AI',
                  desc: 'Summarizes RFPs and extracts eligibility criteria with exact page citations & human review.',
                },
                {
                  icon: <FileCheck2 size={22} aria-hidden="true" />,
                  title: 'Immutable Audit & Receipts',
                  desc: 'Every submission, 72h amendment, and award sign-off writes append-only audit proof.',
                },
              ].map((card) => (
                <StaggerItem key={card.title}>
                  <HoverCard style={{ height: '100%' }}>
                    <div className="card t-feature-card" style={{ height: '100%' }}>
                      <div className="t-feature-card__icon">{card.icon}</div>
                      <h3 style={{ fontSize: '1.0625rem', fontWeight: 700 }}>{card.title}</h3>
                      <p
                        style={{
                          fontSize: '0.9rem',
                          color: 'var(--color-text-secondary)',
                          lineHeight: 1.55,
                        }}
                      >
                        {card.desc}
                      </p>
                    </div>
                  </HoverCard>
                </StaggerItem>
              ))}
            </div>
          </StaggerContainer>
        </ScrollReveal>
      </section>

      <section
        id="capabilities"
        style={{
          padding: '24px 20px 32px',
          maxWidth: 1320,
          margin: '0 auto',
        }}
      >
        <ScrollReveal delay={0.05}>
          <h2 style={{ fontSize: '1.375rem', fontWeight: 700, marginBottom: 18 }}>
            Core Platform Capabilities
          </h2>
          <StaggerContainer>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
                gap: 20,
              }}
            >
              {[
                {
                  icon: <BarChart3 size={22} aria-hidden="true" />,
                  title: 'L1 & QCBS Scoring',
                  desc: 'Configurable technical-financial weightings with deterministic decimal precision and tie handling.',
                },
                {
                  icon: <Clock size={22} aria-hidden="true" />,
                  title: '72h Auto-Extension',
                  desc: 'Substantive late-stage amendments automatically extend closing deadlines using database time.',
                },
                {
                  icon: <Shield size={22} aria-hidden="true" />,
                  title: 'Private S3 + Scan Vault',
                  desc: 'Every uploaded certificate and bid document is malware-scanned before entering clean storage.',
                },
                {
                  icon: <Sparkles size={22} aria-hidden="true" />,
                  title: 'Human-Verified Intelligence',
                  desc: 'Structured requirement extraction and proposal comparisons backed by mandatory human sign-off.',
                },
              ].map((item) => (
                <StaggerItem key={item.title}>
                  <HoverCard style={{ height: '100%' }}>
                    <div className="card t-feature-card" style={{ height: '100%' }}>
                      <div className="t-feature-card__icon">{item.icon}</div>
                      <h3 style={{ fontSize: '1.0625rem', fontWeight: 700 }}>{item.title}</h3>
                      <p
                        style={{
                          fontSize: '0.9rem',
                          color: 'var(--color-text-secondary)',
                          lineHeight: 1.55,
                        }}
                      >
                        {item.desc}
                      </p>
                    </div>
                  </HoverCard>
                </StaggerItem>
              ))}
            </div>
          </StaggerContainer>
        </ScrollReveal>
      </section>

      <section
        style={{
          padding: '20px 20px 24px',
          maxWidth: 1320,
          margin: '0 auto',
        }}
      >
        <ScrollReveal delay={0.08}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 14,
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <h2 style={{ fontSize: '1.25rem', fontWeight: 600 }}>Recent Public Opportunities</h2>
            <Link to="/tenders" className="t-btn t-btn--secondary t-btn--sm">
              <span>View All Tenders</span>
              <ArrowRight size={14} className="t-btn__arrow" aria-hidden="true" />
            </Link>
          </div>

          <div
            ref={tickerRef}
            className="t-table-wrap t-ticker-scroll"
            onMouseEnter={() => setIsPaused(true)}
            onMouseLeave={() => setIsPaused(false)}
            onWheel={pauseTemporarily}
            onTouchStart={pauseTemporarily}
            onFocus={() => setIsPaused(true)}
            onBlur={() => setIsPaused(false)}
            tabIndex={0}
            aria-label="Recent public opportunities, continuously scrolling; use mouse wheel or trackpad to scroll"
          >
            <table className="t-table">
              <thead>
                <tr>
                  <th scope="col">Reference</th>
                  <th scope="col">Title</th>
                  <th scope="col">Issuing Organization</th>
                  <th scope="col">Category</th>
                  <th scope="col">Deadline (UTC)</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <tr>
                    <td colSpan={6}>
                      <Skeleton height={36} />
                    </td>
                  </tr>
                ) : (
                  displayRows.map((t, index) => (
                    <tr key={`${t.id}-${index}`}>
                      <td className="mono">
                        <Link to={`/tenders/${t.id}`} style={{ fontWeight: 600 }}>
                          {t.referenceCode}
                        </Link>
                      </td>
                      <td style={{ fontWeight: 600 }}>{t.title}</td>
                      <td>{t.buyerOrgName}</td>
                      <td>{t.category}</td>
                      <td className="mono">{formatUtcTimestamp(t.submissionDeadlineUtc)}</td>
                      <td>
                        <StatusBadge label={t.status} tone={tenderStatusTone(t.status)} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </ScrollReveal>
      </section>
    </PageTransition>
  );
}
