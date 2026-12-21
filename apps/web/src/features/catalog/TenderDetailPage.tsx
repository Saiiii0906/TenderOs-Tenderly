import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../app/AuthContext';
import { formatCurrencyDecimal, formatUtcTimestamp } from '../../utilities/formatters';
import { PageTransition } from '../../components/motion/MotionPrimitives';
import { Button, StatusBadge, Textarea, tenderStatusTone } from '../../components/ui';
import {
  AiEvidencePanel,
  DeadlineIndicator,
  DocumentList,
  Timeline,
} from '../../components/data-display';
import { InlineAlert, Skeleton } from '../../components/feedback';
import { Breadcrumbs, Tabs } from '../../components/navigation';
import { AiJobPanel } from '../ai/AiJobPanel';

export function TenderDetailPage() {
  const { tenderId = '' } = useParams();
  const { user, activeMembership, activeRole, notify } = useAuth();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState('overview');
  const [questionText, setQuestionText] = useState('');
  const [summaryJobIdOverride, setSummaryJobIdOverride] = useState<string | null>(null);

  const {
    data: tender,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['tender-detail', tenderId, activeMembership?.id],
    queryFn: () => apiClient.getTender(tenderId),
    enabled: Boolean(tenderId),
  });

  const latestVersion =
    tender?.versions.find((v) => v.versionNumber === tender.currentVersion) ?? tender?.versions[0];

  const { data: docs = [] } = useQuery({
    queryKey: ['tender-docs', tenderId, latestVersion?.documentIds],
    queryFn: () => apiClient.listDocumentsByIds(latestVersion?.documentIds ?? []),
    enabled: Boolean(latestVersion && latestVersion.documentIds.length > 0),
  });

  const { data: clarifications = [] } = useQuery({
    queryKey: ['tender-clarifications', tenderId, activeMembership?.id],
    queryFn: () => apiClient.listClarifications(tenderId),
    enabled: Boolean(tenderId && tender),
  });

  const { data: aiJobs = [] } = useQuery({
    queryKey: ['tender-ai-public', tenderId, activeMembership?.id],
    queryFn: async () => {
      try {
        return await apiClient.listAiJobsForTender(tenderId);
      } catch (err) {
        if ((err as { statusCode?: number })?.statusCode === 501) return [];
        throw err;
      }
    },
    retry: false,
    enabled: Boolean(tenderId && tender && activeRole !== 'PLATFORM_ADMIN'),
  });

  const { data: award } = useQuery({
    queryKey: ['tender-public-award', tenderId],
    queryFn: async () => {
      try {
        return await apiClient.getAward(tenderId);
      } catch (err) {
        if ((err as { statusCode?: number })?.statusCode === 501) return null;
        throw err;
      }
    },
    retry: false,
    enabled: Boolean(tenderId && tender?.status === 'AWARDED'),
  });

  const askMutation = useMutation({
    mutationFn: () => apiClient.submitClarification(tenderId, questionText),
    onSuccess: () => {
      setQuestionText('');
      notify('Clarification query submitted to Procurement Officer.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['tender-clarifications', tenderId] });
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to submit query', 'error');
    },
  });

  const requestSummaryAi = useMutation({
    mutationFn: () =>
      apiClient.requestAiJob({
        jobType: 'TENDER_SUMMARY',
        tenderId,
        tenderVersionNumber: tender!.currentVersion,
        idempotencyKey: `summary-${tenderId}-v${tender!.currentVersion}-${Date.now()}`,
      }),
    onSuccess: (created) => {
      setSummaryJobIdOverride(created.id);
      notify('AI Tender Summary job queued.', 'info');
      void queryClient.invalidateQueries({ queryKey: ['tender-ai-public', tenderId] });
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to queue AI summary', 'error');
    },
  });

  if (isLoading) {
    return (
      <div style={{ maxWidth: 1320, margin: '0 auto', padding: 24 }} className="stack-md">
        <Skeleton height={120} />
        <Skeleton height={300} />
      </div>
    );
  }

  if (isError || !tender || !latestVersion) {
    return (
      <div style={{ maxWidth: 900, margin: '32px auto', padding: '0 20px' }}>
        <InlineAlert tone="error" title="Tender unavailable">
          {error instanceof Error ? error.message : 'The requested tender was not found.'}
        </InlineAlert>
      </div>
    );
  }

  const approvedSummary = aiJobs.find(
    (j) =>
      j.jobType === 'TENDER_SUMMARY' &&
      j.status === 'COMPLETED' &&
      (j.result?.reviewStatus === 'APPROVED' || j.result?.reviewStatus === 'OVERRIDDEN') &&
      j.tenderVersionNumber === tender.currentVersion &&
      j.result?.summaryPayload,
  );

  const summaryJobsForVersion = aiJobs.filter(
    (j) =>
      j.jobType === 'TENDER_SUMMARY' &&
      j.tenderVersionNumber === tender.currentVersion &&
      !(
        j.status === 'COMPLETED' &&
        (j.result?.reviewStatus === 'APPROVED' || j.result?.reviewStatus === 'OVERRIDDEN')
      ),
  );
  const activeSummaryJob = approvedSummary
    ? undefined
    : ((summaryJobIdOverride
        ? summaryJobsForVersion.find((j) => j.id === summaryJobIdOverride)
        : undefined) ??
      summaryJobsForVersion.find((j) => j.status !== 'FAILED') ??
      summaryJobsForVersion[0]);

  const isOwningBuyerOfficer =
    activeMembership?.organizationId === tender.buyerOrgId && activeRole === 'PROCUREMENT_OFFICER';

  const isVendor = activeMembership?.orgType === 'VENDOR';
  const applyHref = isVendor ? `/vendor/tenders/${tender.id}/proposal` : '/login';

  return (
    <PageTransition>
      <div style={{ maxWidth: 1320, margin: '0 auto', padding: '24px 20px' }} className="stack-md">
        <Breadcrumbs
          items={[{ label: 'Public Catalog', to: '/tenders' }, { label: tender.referenceCode }]}
        />

        <div
          className="card card-padded"
          style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 16 }}
        >
          <div className="stack-sm" style={{ flex: '1 1 520px' }}>
            <div className="row-wrap">
              <span className="mono" style={{ fontWeight: 700, color: 'var(--color-primary)' }}>
                {tender.referenceCode}
              </span>
              <StatusBadge label={tender.status} tone={tenderStatusTone(tender.status)} />
              <StatusBadge
                label={tender.envelopeMode === 'TWO_ENVELOPE' ? 'Two-Envelope' : 'Single Envelope'}
                tone="info"
              />
              <StatusBadge
                label={`${tender.awardMethod} • v${tender.currentVersion}`}
                tone="draft"
              />
            </div>
            <h1 className="page-title">{tender.title}</h1>
            <div style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
              Issued by <strong>{tender.buyerOrgName}</strong> • Category: {tender.category}
              {tender.estimatedValue
                ? ` • Est. Value: ${formatCurrencyDecimal(tender.estimatedValue, tender.currency)}`
                : ''}
            </div>
          </div>

          <div className="stack-sm" style={{ alignItems: 'flex-end', minWidth: 230 }}>
            <DeadlineIndicator deadlineUtc={tender.submissionDeadlineUtc} />
            {tender.status === 'PUBLISHED' ? (
              <Link to={applyHref} className="t-btn t-btn--primary">
                {user && isVendor ? 'Open Proposal Workspace' : 'Sign In as Vendor to Apply'}
              </Link>
            ) : (
              <StatusBadge label={`Submissions ${tender.status}`} tone="locked" />
            )}
          </div>
        </div>

        {tender.status === 'CANCELLED' ? (
          <InlineAlert tone="error" title="Tender Cancelled">
            {tender.cancellationReason ??
              'This procurement has been cancelled by the issuing organization.'}
          </InlineAlert>
        ) : null}

        {tender.amendments.length > 0 ? (
          <InlineAlert tone="warning" title={`Amendment v${tender.currentVersion} Published`}>
            {tender.amendments[0]?.summary}
          </InlineAlert>
        ) : null}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 2fr) minmax(280px, 1fr)',
            gap: 20,
            alignItems: 'start',
          }}
        >
          <div className="stack-md">
            <Tabs
              tabs={[
                { id: 'overview', label: 'Overview & Eligibility' },
                { id: 'documents', label: 'Public Documents', count: docs.length },
                { id: 'clarifications', label: 'Clarifications Q&A', count: clarifications.length },
                { id: 'amendments', label: 'Amendments', count: tender.amendments.length },
                ...(tender.status === 'AWARDED' ? [{ id: 'award', label: 'Award Notice' }] : []),
              ]}
              activeId={activeTab}
              onChange={setActiveTab}
            />

            {activeTab === 'overview' ? (
              <div className="card card-padded stack-md">
                <div>
                  <h2 style={{ fontSize: '1.05rem', fontWeight: 600, marginBottom: 6 }}>
                    Scope of Work
                  </h2>
                  <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
                    {latestVersion.scopeSummary}
                  </p>
                </div>

                <div>
                  <h2 style={{ fontSize: '1.05rem', fontWeight: 600, marginBottom: 8 }}>
                    Published Eligibility Requirements
                  </h2>
                  {latestVersion.requirements.length === 0 ? (
                    <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
                      No separate eligibility checklist published.
                    </p>
                  ) : (
                    <div className="t-table-wrap">
                      <table className="t-table">
                        <thead>
                          <tr>
                            <th scope="col">Code</th>
                            <th scope="col">Category</th>
                            <th scope="col">Requirement</th>
                            <th scope="col">Type</th>
                          </tr>
                        </thead>
                        <tbody>
                          {latestVersion.requirements.map((r) => (
                            <tr key={r.id}>
                              <td className="mono">{r.code}</td>
                              <td>{r.category}</td>
                              <td>
                                <div style={{ fontWeight: 600 }}>{r.title}</div>
                                {r.requiredEvidence ? (
                                  <div
                                    style={{
                                      fontSize: '0.75rem',
                                      color: 'var(--color-text-secondary)',
                                    }}
                                  >
                                    Evidence: {r.requiredEvidence}
                                  </div>
                                ) : null}
                              </td>
                              <td>
                                <StatusBadge
                                  label={r.mandatory ? 'Mandatory' : 'Optional'}
                                  tone={r.mandatory ? 'warning' : 'info'}
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            ) : null}

            {activeTab === 'documents' ? (
              <div className="card card-padded stack-md">
                <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>Public Tender Documents</h2>
                <DocumentList
                  files={docs}
                  onDownload={async (file) => {
                    const win = !apiClient.isMockMode ? window.open('about:blank', '_blank') : null;
                    if (win) win.opener = null;
                    try {
                      const res = await apiClient.requestDownloadUrl(file.id, tender.id);
                      if (win) {
                        win.location.replace(res.downloadUrl);
                      }
                      notify(
                        `Short-lived presigned URL (${res.expiresInSeconds}s) ready for ${file.originalFilename}`,
                        'success',
                      );
                    } catch (err) {
                      win?.close();
                      notify(
                        err instanceof Error ? err.message : 'Document download blocked.',
                        'error',
                      );
                    }
                  }}
                />
              </div>
            ) : null}

            {activeTab === 'clarifications' ? (
              <div className="card card-padded stack-md">
                <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>
                  Official Clarifications Q&A
                </h2>
                {clarifications.length === 0 ? (
                  <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
                    No published Q&A entries yet.
                  </p>
                ) : (
                  <div className="stack-sm">
                    {clarifications.map((c) => (
                      <div
                        key={c.id}
                        style={{
                          padding: 12,
                          borderRadius: 'var(--radius-md)',
                          border: '1px solid var(--color-border)',
                          background: '#F8FAFC',
                        }}
                      >
                        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                          <span className="mono" style={{ fontWeight: 600, fontSize: '0.75rem' }}>
                            {c.anonymizedLabel}
                          </span>
                          <StatusBadge
                            label={c.status}
                            tone={c.status === 'ANSWERED' ? 'success' : 'warning'}
                          />
                        </div>
                        <p style={{ fontWeight: 600, marginTop: 6, fontSize: '0.875rem' }}>
                          {c.questionText}
                        </p>
                        {c.answerText ? (
                          <p
                            style={{
                              marginTop: 6,
                              fontSize: '0.875rem',
                              color: 'var(--color-text-secondary)',
                            }}
                          >
                            <strong>Official Answer:</strong> {c.answerText}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}

                {isVendor && tender.status === 'PUBLISHED' ? (
                  <div
                    className="stack-sm"
                    style={{ paddingTop: 8, borderTop: '1px solid var(--color-border)' }}
                  >
                    <Textarea
                      label="Submit Pre-Bid Clarification Question (Anonymized Publicly)"
                      value={questionText}
                      onChange={(e) => setQuestionText(e.target.value)}
                      placeholder="Ask a question prior to clarification cutoff..."
                    />
                    <div>
                      <Button
                        size="sm"
                        disabled={questionText.trim().length < 5}
                        loading={askMutation.isPending}
                        onClick={() => askMutation.mutate()}
                      >
                        Submit Clarification Query
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {activeTab === 'amendments' ? (
              <div className="card card-padded stack-md">
                <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>
                  Version & Amendment History
                </h2>
                {tender.amendments.length === 0 ? (
                  <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
                    No amendments issued; tender remains at v1.
                  </p>
                ) : (
                  <Timeline
                    entries={tender.amendments.map((a) => ({
                      id: a.id,
                      timestampUtc: a.createdAt,
                      title: `v${a.fromVersion} → v${a.toVersion}: ${a.summary}`,
                      badge: a.extensionApplied ? '72h Extension Applied' : a.amendmentType,
                      description: `Reason: ${a.reason} (New deadline: ${formatUtcTimestamp(a.newSubmissionDeadlineUtc)})`,
                    }))}
                  />
                )}
              </div>
            ) : null}

            {activeTab === 'award' && award?.publication ? (
              <div className="card card-padded stack-md" style={{ borderColor: '#99F6E4' }}>
                <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                  <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>Public Award Notice</h2>
                  <StatusBadge label="Awarded" tone="awarded" />
                </div>
                <div className="grid-2">
                  <div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}>
                      Winning Vendor
                    </div>
                    <div style={{ fontWeight: 700 }}>{award.publication.winningVendorName}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}>
                      Contract Value
                    </div>
                    <div className="mono" style={{ fontWeight: 700 }}>
                      {formatCurrencyDecimal(
                        award.publication.awardAmount,
                        award.publication.currency,
                      )}
                    </div>
                  </div>
                </div>
                <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
                  {award.publication.publicSummary}
                </p>
              </div>
            ) : null}
          </div>

          <aside className="stack-md">
            <div className="card card-padded stack-md">
              <h2 style={{ fontSize: '1rem', fontWeight: 600 }}>Procurement Timeline</h2>
              <Timeline
                entries={[
                  ...(tender.publishedAt
                    ? [
                        {
                          id: 'pub',
                          timestampUtc: tender.publishedAt,
                          title: 'Tender Published',
                          badge: `v${tender.currentVersion}`,
                        },
                      ]
                    : []),
                  {
                    id: 'clarif',
                    timestampUtc: tender.clarificationDeadlineUtc,
                    title: 'Clarification Cutoff',
                  },
                  {
                    id: 'sub',
                    timestampUtc: tender.submissionDeadlineUtc,
                    title: 'Submission Deadline',
                  },
                  {
                    id: 'open',
                    timestampUtc: tender.openingScheduledUtc,
                    title: 'Scheduled Bid Opening',
                  },
                ]}
              />
            </div>

            {isOwningBuyerOfficer &&
            !approvedSummary &&
            !activeSummaryJob &&
            tender.status !== 'CANCELLED' ? (
              <div className="card card-padded stack-sm">
                <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>
                  AI Tender Summarization (Advisory)
                </div>
                <p style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}>
                  Generate a cited scope, deadline, and ambiguity summary for human review before
                  publishing on the catalog.
                </p>
                <Button
                  size="sm"
                  icon={<Sparkles size={14} aria-hidden="true" />}
                  loading={requestSummaryAi.isPending}
                  onClick={() => requestSummaryAi.mutate()}
                >
                  Generate AI Summary
                </Button>
              </div>
            ) : null}

            {activeSummaryJob ? (
              <AiJobPanel
                jobId={activeSummaryJob.id}
                onRetryJobCreated={(nextJobId) => setSummaryJobIdOverride(nextJobId)}
              />
            ) : null}

            {approvedSummary?.result?.summaryPayload ? (
              <AiEvidencePanel
                title="AI-Generated Tender Summary (Advisory)"
                evidences={approvedSummary.result.evidences}
                footer={
                  <div className="stack-sm">
                    <p style={{ fontSize: '0.8125rem' }}>
                      {approvedSummary.result.summaryPayload.executiveOverview}
                    </p>
                    <ul
                      style={{
                        margin: 0,
                        paddingLeft: 18,
                        fontSize: '0.8125rem',
                        color: 'var(--color-text-secondary)',
                      }}
                    >
                      {approvedSummary.result.summaryPayload.scopeHighlights.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                    {approvedSummary.result.summaryPayload.ambiguities.map((amb) => (
                      <InlineAlert key={amb} tone="warning" title="Ambiguity / Missing Info">
                        {amb}
                      </InlineAlert>
                    ))}
                  </div>
                }
              />
            ) : null}
          </aside>
        </div>
      </div>
    </PageTransition>
  );
}
