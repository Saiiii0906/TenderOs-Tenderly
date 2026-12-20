import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Plus } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../app/AuthContext';
import { formatCountdown, formatUtcTimestamp } from '../../utilities/formatters';
import {
  PageTransition,
  StaggerContainer,
  StaggerItem,
} from '../../components/motion/MotionPrimitives';
import { Button, SearchField, StatusBadge, Textarea, tenderStatusTone } from '../../components/ui';
import {
  DataTable,
  DeadlineIndicator,
  Timeline,
  type DataColumn,
} from '../../components/data-display';
import { ConfirmationDialog, InlineAlert } from '../../components/feedback';
import { Tabs } from '../../components/navigation';
import type { Tender } from '../../types/domain';

export function BuyerDashboardPage({ tableOnly = false }: { tableOnly?: boolean }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { activeMembership, activeRole, notify } = useAuth();
  const [statusTab, setStatusTab] = useState('ALL');
  const [q, setQ] = useState('');
  const [cancelTarget, setCancelTarget] = useState<Tender | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['buyer-tenders', activeMembership?.id, statusTab, q],
    queryFn: () =>
      apiClient.listTenders({
        scope: 'org',
        status: statusTab,
        q,
        limit: 25,
      }),
    enabled: Boolean(activeMembership),
  });

  const { data: allOrgTenders } = useQuery({
    queryKey: ['buyer-tenders-summary', activeMembership?.id],
    queryFn: () => apiClient.listTenders({ scope: 'org', limit: 50 }),
    enabled: Boolean(activeMembership) && !tableOnly,
  });

  const { data: auditEvents = [] } = useQuery({
    queryKey: ['buyer-audit-recent', activeMembership?.id],
    queryFn: () => apiClient.listAuditEvents(),
    enabled: Boolean(activeMembership) && !tableOnly,
  });

  const openBidsMutation = useMutation({
    mutationFn: (tender: Tender) =>
      tender.envelopeMode === 'SINGLE'
        ? apiClient.openCombinedEnvelope(tender.id)
        : apiClient.openTechnicalEnvelope(tender.id),
    onSuccess: (_res, tender) => {
      notify(`Bid opening executed for ${tender.referenceCode}.`, 'success');
      void queryClient.invalidateQueries({ queryKey: ['buyer-tenders'] });
      void queryClient.invalidateQueries({ queryKey: ['buyer-tenders-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['buyer-audit-recent'] });
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to open bids', 'error');
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => apiClient.cancelTender(cancelTarget!.id, cancelReason),
    onSuccess: () => {
      notify(`Tender ${cancelTarget?.referenceCode} cancelled.`, 'warning');
      setCancelTarget(null);
      setCancelReason('');
      void queryClient.invalidateQueries({ queryKey: ['buyer-tenders'] });
      void queryClient.invalidateQueries({ queryKey: ['buyer-tenders-summary'] });
      void queryClient.invalidateQueries({ queryKey: ['buyer-audit-recent'] });
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Cancellation failed', 'error');
    },
  });

  const allList = allOrgTenders?.data ?? data?.data ?? [];
  const rows = data?.data ?? [];

  const activeCount = allList.filter((t) => t.status === 'PUBLISHED').length;
  const draftCount = allList.filter((t) => t.status === 'DRAFT').length;
  const urgentList = allList.filter(
    (t) => t.status === 'PUBLISHED' && formatCountdown(t.submissionDeadlineUtc).isUrgent,
  );
  const evalCount = allList.filter((t) => t.status === 'EVALUATION').length;
  const closeSoonCount = urgentList.length;

  const columns: DataColumn<Tender>[] = [
    {
      key: 'referenceCode',
      header: 'Reference',
      render: (t) => (
        <Link
          to={`/tenders/${t.id}`}
          className="mono"
          style={{ fontWeight: 700, whiteSpace: 'nowrap' }}
        >
          {t.referenceCode}
        </Link>
      ),
    },
    {
      key: 'title',
      header: 'Tender Title',
      render: (t) => (
        <div>
          <div style={{ fontWeight: 600 }}>{t.title}</div>
          <div style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}>
            v{t.currentVersion} • {t.envelopeMode === 'TWO_ENVELOPE' ? 'Two-Envelope' : 'Single'} •{' '}
            {t.awardMethod}
          </div>
        </div>
      ),
    },
    {
      key: 'submissionDeadline',
      header: 'Deadline (UTC)',
      render: (t) => <DeadlineIndicator deadlineUtc={t.submissionDeadlineUtc} />,
    },
    {
      key: 'submittedCount',
      header: 'Submissions (Pre-Open Sealed)',
      render: (t) =>
        t.status === 'PUBLISHED' || t.status === 'SUBMISSION_CLOSED' ? (
          <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Lock size={13} aria-hidden="true" />
            <span>{t.submittedCount ?? 0} sealed</span>
          </span>
        ) : (
          <span className="mono">{t.submittedCount ?? 0} bids</span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (t) => <StatusBadge label={t.status} tone={tenderStatusTone(t.status)} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (t) => (
        <div className="row-wrap">
          {t.status === 'DRAFT' && activeRole === 'PROCUREMENT_OFFICER' ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => navigate(`/buyer/tenders/${t.id}/edit`)}
            >
              Edit Draft
            </Button>
          ) : null}
          {t.status === 'PUBLISHED' && activeRole === 'PROCUREMENT_OFFICER' ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => navigate(`/buyer/tenders/${t.id}/amend`)}
              >
                Amend
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => navigate(`/buyer/tenders/${t.id}/clarifications`)}
              >
                Q&A
              </Button>
            </>
          ) : null}
          {t.status === 'SUBMISSION_CLOSED' && activeRole === 'PROCUREMENT_OFFICER' ? (
            <Button size="sm" onClick={() => openBidsMutation.mutate(t)}>
              Open Bids
            </Button>
          ) : null}
          {t.status === 'EVALUATION' ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => navigate(`/evaluations/${t.id}`)}
              >
                Evaluate
              </Button>
              {activeRole === 'PROCUREMENT_OFFICER' ? (
                <Button size="sm" onClick={() => navigate(`/buyer/tenders/${t.id}/award`)}>
                  Award
                </Button>
              ) : null}
            </>
          ) : null}
          {t.status === 'AWARDED' ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => navigate(`/buyer/tenders/${t.id}/award`)}
            >
              View Award
            </Button>
          ) : null}
          {t.status !== 'AWARDED' &&
          t.status !== 'CANCELLED' &&
          activeRole === 'PROCUREMENT_OFFICER' ? (
            <Button size="sm" variant="ghost" onClick={() => setCancelTarget(t)}>
              Cancel
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <PageTransition>
      <div className="stack-lg">
        <div className="page-header" style={{ marginBottom: 0 }}>
          <div>
            <h1 className="page-title">
              {tableOnly ? 'Tender Management' : 'Procurement Operations Dashboard'}
            </h1>
            <p className="page-subtitle">
              {activeMembership?.organizationName} • Before bid opening, only aggregate sealed bid
              counts are visible.
            </p>
          </div>
          {activeRole === 'PROCUREMENT_OFFICER' ? (
            <Button
              icon={<Plus size={16} aria-hidden="true" />}
              onClick={() => navigate('/buyer/tenders/new')}
            >
              Create Tender
            </Button>
          ) : null}
        </div>

        {isError ? (
          <InlineAlert tone="warning" title="Tender workflows unavailable on Phase 5 backend">
            {error instanceof Error
              ? error.message
              : 'Tender listing endpoints will be delivered in Phase 6.'}
          </InlineAlert>
        ) : null}

        {!tableOnly ? (
          <StaggerContainer>
            <div className="grid-kpi">
              {[
                { label: 'Active Published', value: activeCount, tone: 'published' as const },
                { label: 'Draft Tenders', value: draftCount, tone: 'draft' as const },
                { label: 'Closing <72h', value: closeSoonCount, tone: 'warning' as const },
                { label: 'Pending Evaluation', value: evalCount, tone: 'evaluation' as const },
                { label: 'Total Org Tenders', value: allList.length, tone: 'info' as const },
              ].map((kpi) => (
                <StaggerItem key={kpi.label}>
                  <div className="card card-padded stack-sm">
                    <span
                      style={{
                        fontSize: '0.8125rem',
                        color: 'var(--color-text-secondary)',
                        fontWeight: 500,
                      }}
                    >
                      {kpi.label}
                    </span>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <span
                        className="tabular-nums"
                        style={{ fontSize: '1.5rem', fontWeight: 700 }}
                      >
                        {kpi.value}
                      </span>
                      <StatusBadge label={kpi.label.split(' ')[0] ?? ''} tone={kpi.tone} />
                    </div>
                  </div>
                </StaggerItem>
              ))}
            </div>
          </StaggerContainer>
        ) : null}

        {/* Full-width Tender Management table at 1440px (Phase 3 visual fix) */}
        <div className="card card-padded stack-md">
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <Tabs
              tabs={[
                { id: 'ALL', label: 'All' },
                { id: 'DRAFT', label: 'Draft' },
                { id: 'PUBLISHED', label: 'Published' },
                { id: 'SUBMISSION_CLOSED', label: 'Submission Closed' },
                { id: 'EVALUATION', label: 'Evaluation' },
                { id: 'AWARDED', label: 'Awarded' },
                { id: 'CANCELLED', label: 'Cancelled' },
              ]}
              activeId={statusTab}
              onChange={setStatusTab}
            />
            <div style={{ minWidth: 260 }}>
              <SearchField
                label="Search buyer tenders"
                value={q}
                onChange={setQ}
                placeholder="Search reference or title..."
              />
            </div>
          </div>

          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(t) => t.id}
            loading={isLoading}
            emptyTitle="No tenders in this state"
            emptyDescription="Create a new tender draft or switch status filters."
            caption="Buyer Tender Management"
          />
        </div>

        {isError ? (
          <InlineAlert tone="warning" title="Tender workflows unavailable on Phase 5 backend">
            {error instanceof Error
              ? error.message
              : 'Tender listing endpoints will be delivered in Phase 6.'}
          </InlineAlert>
        ) : null}

        {!tableOnly ? (
          <div className="grid-2">
            <div className="card card-padded stack-md">
              <h2 style={{ fontSize: '1rem', fontWeight: 600 }}>Upcoming Deadlines (&lt;72h)</h2>
              {urgentList.length === 0 ? (
                <InlineAlert tone="info" title="No urgent deadlines">
                  No published tenders close within the next 72 hours.
                </InlineAlert>
              ) : (
                <div className="stack-sm">
                  {urgentList.map((u) => (
                    <div
                      key={u.id}
                      style={{
                        padding: 10,
                        borderRadius: 'var(--radius-md)',
                        border: '1px solid var(--color-warning-border)',
                        background: 'var(--color-warning-bg)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 10,
                      }}
                    >
                      <div>
                        <span className="mono" style={{ fontWeight: 700 }}>
                          {u.referenceCode}
                        </span>
                        <div style={{ fontSize: '0.8125rem' }}>{u.title}</div>
                      </div>
                      <span className="mono" style={{ fontSize: '0.75rem' }}>
                        {formatUtcTimestamp(u.submissionDeadlineUtc)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="card card-padded stack-md">
              <div
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
              >
                <h2 style={{ fontSize: '1rem', fontWeight: 600 }}>Recent Audit Activity</h2>
                <Link to="/buyer/audit" style={{ fontSize: '0.8125rem', fontWeight: 600 }}>
                  Full Audit Trail →
                </Link>
              </div>
              <Timeline
                entries={auditEvents.slice(0, 4).map((e) => ({
                  id: e.id,
                  timestampUtc: e.timestampUtc,
                  title: e.summary,
                  actor: `${e.actorName} (${e.actorRole})`,
                  badge: e.action,
                }))}
              />
            </div>
          </div>
        ) : null}

        <ConfirmationDialog
          open={Boolean(cancelTarget)}
          title={`Cancel Tender ${cancelTarget?.referenceCode ?? ''}`}
          description="Cancelling a tender is terminal and notifies all participating vendors. Provide a formal audit reason (minimum 20 characters)."
          confirmLabel="Confirm Cancellation"
          destructive
          loading={cancelMutation.isPending}
          onCancel={() => {
            setCancelTarget(null);
            setCancelReason('');
          }}
          onConfirm={() => cancelMutation.mutate()}
        >
          <Textarea
            label="Mandatory Cancellation Reason"
            required
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Explain why this procurement is being cancelled..."
            error={
              cancelReason.length > 0 && cancelReason.trim().length < 20
                ? 'Minimum 20 characters required'
                : undefined
            }
          />
        </ConfirmationDialog>
      </div>
    </PageTransition>
  );
}
