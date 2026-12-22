import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../app/AuthContext';
import { formatUtcTimestamp } from '../../utilities/formatters';
import { PageTransition } from '../../components/motion/MotionPrimitives';
import { Button, Select, StatusBadge, Textarea } from '../../components/ui';
import { Timeline } from '../../components/data-display';
import { EmptyState, InlineAlert } from '../../components/feedback';

export function BuyerClarificationsOverviewPage() {
  const { activeMembership } = useAuth();
  const { data } = useQuery({
    queryKey: ['buyer-clarifications-overview', activeMembership?.id],
    queryFn: () => apiClient.listTenders({ scope: 'org', status: 'PUBLISHED', limit: 25 }),
  });

  const published = data?.data ?? [];

  return (
    <PageTransition>
      <div className="stack-md">
        <div>
          <h1 className="page-title">Pre-Bid Clarifications Queue</h1>
          <p className="page-subtitle">
            Review anonymized vendor questions and publish official Q&A visible to all prospective
            bidders.
          </p>
        </div>

        {published.length === 0 ? (
          <EmptyState
            title="No published tenders"
            description="Publish a tender to receive and respond to vendor clarification queries."
          />
        ) : (
          <div className="stack-sm">
            {published.map((t) => (
              <div
                key={t.id}
                className="card card-padded"
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <div>
                  <span className="mono" style={{ fontWeight: 700, color: 'var(--color-primary)' }}>
                    {t.referenceCode}
                  </span>
                  <div style={{ fontWeight: 600 }}>{t.title}</div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}>
                    Clarification cutoff: {formatUtcTimestamp(t.clarificationDeadlineUtc)} •{' '}
                    {t.clarifications.filter((c) => c.status === 'PENDING').length} pending queries
                  </div>
                </div>
                <Link
                  to={`/buyer/tenders/${t.id}/clarifications`}
                  className="t-btn t-btn--primary t-btn--sm"
                >
                  Manage Q&A
                </Link>
              </div>
            ))}
          </div>
        )}
      </div>
    </PageTransition>
  );
}

export function TenderClarificationsPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const { notify } = useAuth();
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({});

  const { data: tender } = useQuery({
    queryKey: ['clarif-tender', id],
    queryFn: () => apiClient.getTender(id),
    enabled: Boolean(id),
  });

  const { data: items = [] } = useQuery({
    queryKey: ['clarif-list', id],
    queryFn: () => apiClient.listClarifications(id),
    enabled: Boolean(id),
  });

  const publishAnswer = useMutation({
    mutationFn: ({ qid, answer }: { qid: string; answer: string }) =>
      apiClient.answerClarification(id, qid, answer),
    onSuccess: () => {
      notify('Official Q&A response published publicly.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['clarif-list', id] });
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to publish answer', 'error');
    },
  });

  return (
    <PageTransition>
      <div className="stack-md">
        <div>
          <h1 className="page-title">Clarifications — {tender?.referenceCode ?? id}</h1>
          <p className="page-subtitle">
            Vendor identities are anonymized publicly as Vendor Query #N. Official answers notify
            all prospective bidders.
          </p>
        </div>

        <InlineAlert tone="info" title="Public Visibility Notice">
          Publishing an answer makes both the anonymized question and your response visible to all
          visitors on the Public Tender Detail page.
        </InlineAlert>

        {items.length === 0 ? (
          <EmptyState
            title="No clarification queries yet"
            description="No vendor questions have been submitted."
          />
        ) : (
          <div className="stack-md">
            {items.map((c) => (
              <div key={c.id} className="card card-padded stack-sm">
                <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                  <span className="mono" style={{ fontWeight: 700 }}>
                    {c.anonymizedLabel}
                  </span>
                  <StatusBadge
                    label={c.status}
                    tone={c.status === 'ANSWERED' ? 'success' : 'warning'}
                  />
                </div>
                <p style={{ fontWeight: 600 }}>{c.questionText}</p>
                {c.status === 'ANSWERED' ? (
                  <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
                    <strong>Published Answer ({formatUtcTimestamp(c.publishedAt)}):</strong>{' '}
                    {c.answerText}
                  </p>
                ) : (
                  <div className="stack-sm">
                    <Textarea
                      label="Official Public Answer"
                      value={draftAnswers[c.id] ?? ''}
                      onChange={(e) => setDraftAnswers((p) => ({ ...p, [c.id]: e.target.value }))}
                    />
                    <div>
                      <Button
                        size="sm"
                        disabled={(draftAnswers[c.id] ?? '').trim().length < 5}
                        loading={publishAnswer.isPending}
                        onClick={() =>
                          publishAnswer.mutate({ qid: c.id, answer: draftAnswers[c.id] ?? '' })
                        }
                      >
                        Publish Official Answer
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </PageTransition>
  );
}

export function AuditTrailPage() {
  const { activeMembership, notify } = useAuth();
  const [actionFilter, setActionFilter] = useState('ALL');
  const { data: events = [], isLoading } = useQuery({
    queryKey: ['audit-events', activeMembership?.id, actionFilter],
    queryFn: () => apiClient.listAuditEvents({ action: actionFilter }),
  });

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(events, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tenderly-audit-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Exported audit timeline JSON (confidential bid contents excluded).', 'success');
  };

  return (
    <PageTransition>
      <div className="stack-md">
        <div className="page-header" style={{ marginBottom: 0 }}>
          <div>
            <h1 className="page-title">Audit Trail</h1>
            <p className="page-subtitle">
              Record of tender, proposal, and award activity.
            </p>
          </div>
          <Button
            variant="secondary"
            icon={<Download size={15} aria-hidden="true" />}
            onClick={exportJson}
          >
            Export JSON
          </Button>
        </div>

        <div style={{ maxWidth: 320 }}>
          <Select
            label="Filter by Action"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            options={[
              { value: 'ALL', label: 'All Actions' },
              { value: 'TENDER_PUBLISHED', label: 'Tender Published' },
              { value: 'TENDER_AMENDED', label: 'Tender Amended' },
              { value: 'BID_OPENING_TRIGGERED', label: 'Bid Opening Triggered' },
              { value: 'COI_DECLARED', label: 'COI Declared' },
              { value: 'AWARD_PUBLISHED', label: 'Award Published' },
            ]}
          />
        </div>

        <div className="card card-padded">
          {!isLoading && events.length === 0 ? (
            <EmptyState
              title="No matching audit events"
              description="No activity matches the selected filter."
              action={
                actionFilter !== 'ALL' ? (
                  <Button variant="secondary" size="sm" onClick={() => setActionFilter('ALL')}>
                    Show All Actions
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <Timeline
              entries={events.map((e) => ({
                id: e.id,
                timestampUtc: e.timestampUtc,
                title: e.summary,
                actor: `${e.actorName} (${e.actorRole}) • ${e.resourceType} ${e.resourceId}`,
                badge: e.action,
              }))}
            />
          )}
        </div>
      </div>
    </PageTransition>
  );
}
