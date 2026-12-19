import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../app/AuthContext';
import { PageTransition } from '../../components/motion/MotionPrimitives';
import { StatusBadge, tenderStatusTone } from '../../components/ui';
import { DataTable, DeadlineIndicator, type DataColumn } from '../../components/data-display';
import type { Tender } from '../../types/domain';

export function EvaluationQueuePage() {
  const { activeMembership } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ['evaluator-queue', activeMembership?.id],
    queryFn: () => apiClient.listTenders({ scope: 'org', limit: 25 }),
    enabled: Boolean(activeMembership),
  });

  const evalTenders = (data?.data ?? []).filter(
    (t) => t.status === 'EVALUATION' || t.status === 'SUBMISSION_CLOSED' || t.status === 'AWARDED',
  );

  const columns: DataColumn<Tender>[] = [
    {
      key: 'ref',
      header: 'Reference',
      render: (t) => (
        <span className="mono" style={{ fontWeight: 700 }}>
          {t.referenceCode}
        </span>
      ),
    },
    {
      key: 'title',
      header: 'Assigned Tender',
      render: (t) => (
        <div>
          <div style={{ fontWeight: 600 }}>{t.title}</div>
          <div style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}>
            {t.envelopeMode === 'TWO_ENVELOPE' ? 'Two-Envelope' : 'Single'} • {t.awardMethod}
          </div>
        </div>
      ),
    },
    {
      key: 'opening',
      header: 'Scheduled Opening (UTC)',
      render: (t) => <DeadlineIndicator deadlineUtc={t.openingScheduledUtc} />,
    },
    {
      key: 'status',
      header: 'Tender Status',
      render: (t) => <StatusBadge label={t.status} tone={tenderStatusTone(t.status)} />,
    },
    {
      key: 'action',
      header: 'Action',
      render: (t) => (
        <Link to={`/evaluations/${t.id}`} className="t-btn t-btn--primary t-btn--sm">
          Open Evaluation / COI Gate
        </Link>
      ),
    },
  ];

  return (
    <PageTransition>
      <div className="stack-md">
        <div>
          <h1 className="page-title">Assigned Evaluation Queue</h1>
          <p className="page-subtitle">
            Complete mandatory Conflict of Interest declarations before reviewing sealed proposals.
          </p>
        </div>

        <DataTable
          columns={columns}
          rows={evalTenders}
          rowKey={(t) => t.id}
          loading={isLoading}
          emptyTitle="No tenders assigned for evaluation"
          emptyDescription="Procurement Officers assign evaluators after bids close."
          caption="Evaluation Queue"
        />
      </div>
    </PageTransition>
  );
}
