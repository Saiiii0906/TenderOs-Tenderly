import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, FileCheck2, Lock, Sparkles } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { formatUtcTimestamp } from '../../utilities/formatters';
import {
  HeroWorkflowGraphic,
  PageTransition,
  StaggerContainer,
  StaggerItem,
} from '../../components/motion/MotionPrimitives';
import { StatusBadge, tenderStatusTone } from '../../components/ui';
import { Skeleton } from '../../components/feedback';

export function LandingPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['public-tenders-featured'],
    queryFn: () =>
      apiClient.listTenders({
        scope: 'public',
        limit: 4,
        sortBy: 'publishedAt',
        sortOrder: 'desc',
      }),
  });

  return (
    <PageTransition>
      <section
        style={{
          padding: '48px 20px 36px',
          maxWidth: 1320,
          margin: '0 auto',
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
            gap: 32,
            alignItems: 'center',
          }}
        >
          <div className="stack-md">
            <span
              className="mono"
              style={{
                alignSelf: 'flex-start',
                fontSize: '0.75rem',
                fontWeight: 600,
                padding: '4px 10px',
                borderRadius: '9999px',
                background: '#CCFBF1',
                color: '#0F766E',
              }}
            >
              Multi-Organization eProcurement • AI Assists, Humans Decide
            </span>
            <h1
              style={{
                fontSize: 'clamp(1.75rem, 3.2vw, 2.5rem)',
                lineHeight: 1.15,
                fontWeight: 700,
                color: 'var(--color-nav-bg)',
              }}
            >
              Transparent Enterprise & Public Procurement Without the Paperwork Hangover
            </h1>
            <p style={{ fontSize: '1rem', color: 'var(--color-text-secondary)', maxWidth: 600 }}>
              Publish versioned tenders, enforce server-authoritative deadlines, isolate
              Two-Envelope proposals until opening, and accelerate compliance checks with
              evidence-linked AI.
            </p>
            <div className="row-wrap" style={{ paddingTop: 4 }}>
              <Link to="/tenders" className="t-btn t-btn--primary">
                <span>Browse Open Tenders</span>
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <Link to="/register" className="t-btn t-btn--secondary">
                Register Organization
              </Link>
              <Link to="/login" className="t-btn t-btn--ghost">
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
          padding: '28px 20px',
          maxWidth: 1320,
          margin: '0 auto',
        }}
      >
        <h2 style={{ fontSize: '1.25rem', fontWeight: 600, marginBottom: 16 }}>
          How Tenderly Protects Procurement Integrity
        </h2>
        <StaggerContainer>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
              gap: 16,
            }}
          >
            {[
              {
                icon: <Lock size={20} color="#0F766E" aria-hidden="true" />,
                title: 'Two-Envelope Sealing',
                desc: 'Cover 1 technical proposals are evaluated before Cover 2 financial quotes unlock.',
              },
              {
                icon: <CheckCircle2 size={20} color="#0F766E" aria-hidden="true" />,
                title: 'COI & Separation of Duties',
                desc: 'Evaluators attest independence prior to viewing bids; Platform Admins remain blind.',
              },
              {
                icon: <Sparkles size={20} color="#0F766E" aria-hidden="true" />,
                title: 'Evidence-Linked AI',
                desc: 'Summarizes RFPs and extracts eligibility criteria with exact page citations & human review.',
              },
              {
                icon: <FileCheck2 size={20} color="#0F766E" aria-hidden="true" />,
                title: 'Immutable Audit & Receipts',
                desc: 'Every submission, 72h amendment, and award sign-off writes append-only audit proof.',
              },
            ].map((card) => (
              <StaggerItem key={card.title}>
                <div className="card card-padded stack-sm" style={{ height: '100%' }}>
                  {card.icon}
                  <h3 style={{ fontSize: '1rem', fontWeight: 600 }}>{card.title}</h3>
                  <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
                    {card.desc}
                  </p>
                </div>
              </StaggerItem>
            ))}
          </div>
        </StaggerContainer>
      </section>

      <section
        id="capabilities"
        style={{
          padding: '24px 20px',
          maxWidth: 1320,
          margin: '0 auto',
        }}
      >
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
          <Link to="/tenders" style={{ fontWeight: 600, fontSize: '0.875rem' }}>
            View All Tenders →
          </Link>
        </div>

        <div className="t-table-wrap">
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
                (data?.data ?? []).map((t) => (
                  <tr key={t.id}>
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
      </section>
    </PageTransition>
  );
}
