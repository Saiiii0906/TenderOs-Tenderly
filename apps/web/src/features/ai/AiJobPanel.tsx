import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../app/AuthContext';
import { formatUtcTimestamp } from '../../utilities/formatters';
import { AiProcessingIndicator } from '../../components/motion/MotionPrimitives';
import { Button, StatusBadge, TextInput } from '../../components/ui';
import { AiEvidencePanel } from '../../components/data-display';
import { InlineAlert } from '../../components/feedback';
import type { AiEvidence, Requirement } from '../../types/domain';

export function AiJobPanel({
  jobId,
  onAcceptExtracted,
  onRetryJobCreated,
}: {
  jobId: string;
  onAcceptExtracted?: (reqs: Requirement[]) => void;
  onRetryJobCreated?: (nextJobId: string) => void;
}) {
  const queryClient = useQueryClient();
  const { notify } = useAuth();
  const [reviewNotes, setReviewNotes] = useState('');
  const [inspectedEvidence, setInspectedEvidence] = useState<AiEvidence | null>(null);

  const { data: job, isLoading } = useQuery({
    queryKey: ['ai-job', jobId],
    queryFn: () => apiClient.getAiJob(jobId),
    enabled: Boolean(jobId),
    // Poll nonterminal states only (QUEUED, PROCESSING)
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      return status === 'QUEUED' || status === 'PROCESSING' ? 450 : false;
    },
  });

  const reviewMutation = useMutation({
    mutationFn: (status: 'APPROVED' | 'OVERRIDDEN') =>
      apiClient.reviewAiJob(jobId, status, reviewNotes || undefined),
    onSuccess: (_res, status) => {
      notify(`AI output marked ${status}.`, 'success');
      void queryClient.invalidateQueries({ queryKey: ['ai-job', jobId] });
      void queryClient.invalidateQueries({ queryKey: ['tender-ai-jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['tender-ai-public'] });
    },
  });

  const retryMutation = useMutation({
    mutationFn: () =>
      apiClient.requestAiJob({
        jobType: job!.jobType,
        tenderId: job!.tenderId,
        tenderVersionNumber: job!.tenderVersionNumber,
        idempotencyKey: `retry-${job!.id}-${Date.now()}`,
      }),
    onSuccess: (nextJob) => {
      notify(`Queued retry AI job (${nextJob.id}).`, 'info');
      void queryClient.invalidateQueries({ queryKey: ['tender-ai-jobs'] });
      void queryClient.invalidateQueries({ queryKey: ['tender-ai-public'] });
      onRetryJobCreated?.(nextJob.id);
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Retry blocked', 'error');
    },
  });

  if (isLoading || !job) return null;

  return (
    <div className="card card-padded stack-md" style={{ borderColor: '#99F6E4' }}>
      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <div>
          <div className="row-wrap">
            <h3 style={{ fontSize: '1rem', fontWeight: 600 }}>{job.jobType.replace(/_/g, ' ')}</h3>
            <StatusBadge label={`Model: ${job.modelName}`} tone="ai" />
          </div>
          <div
            className="mono"
            style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)', marginTop: 2 }}
          >
            v{job.tenderVersionNumber} • Prompt {job.promptVersion} • Created{' '}
            {formatUtcTimestamp(job.createdAt)}
            {job.completedAt ? ` • Completed ${formatUtcTimestamp(job.completedAt)}` : ''}
            {job.tokenInput + job.tokenOutput > 0
              ? ` • ${job.tokenInput + job.tokenOutput} tokens ($${job.estimatedCostUsd})`
              : ''}
          </div>
        </div>
        {job.result ? (
          <StatusBadge
            label={`Review: ${job.result.reviewStatus}`}
            tone={job.result.reviewStatus === 'APPROVED' ? 'success' : 'warning'}
          />
        ) : null}
      </div>

      <AiProcessingIndicator
        status={job.status}
        subtitle={
          job.status === 'FAILED'
            ? job.errorMessage
            : 'Advisory output only — requires explicit human verification'
        }
      />

      {job.status === 'FAILED' ? (
        <InlineAlert
          tone="error"
          title="AI Assistance Unavailable"
          action={
            <Button
              size="sm"
              variant="secondary"
              icon={<RefreshCw size={14} aria-hidden="true" />}
              loading={retryMutation.isPending}
              onClick={() => retryMutation.mutate()}
            >
              Retry Job
            </Button>
          }
        >
          {job.errorMessage ?? 'Proceed with manual procurement evaluation.'}
        </InlineAlert>
      ) : null}

      {job.result?.summaryPayload ? (
        <div className="stack-sm">
          <p style={{ fontSize: '0.875rem' }}>{job.result.summaryPayload.executiveOverview}</p>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.8125rem' }}>
            {job.result.summaryPayload.scopeHighlights.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          {job.result.summaryPayload.ambiguities.map((a) => (
            <InlineAlert key={a} tone="warning" title="Detected Ambiguity / Missing Info">
              {a}
            </InlineAlert>
          ))}
        </div>
      ) : null}

      {job.result?.extractedRequirements ? (
        <div className="stack-sm">
          <div className="t-table-wrap">
            <table className="t-table">
              <thead>
                <tr>
                  <th scope="col">ID</th>
                  <th scope="col">Category</th>
                  <th scope="col">Requirement</th>
                  <th scope="col">Citation</th>
                  <th scope="col">Uncertainty</th>
                </tr>
              </thead>
              <tbody>
                {job.result.extractedRequirements.map((req) => (
                  <tr key={req.id}>
                    <td className="mono">{req.code}</td>
                    <td>{req.category}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{req.title}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}>
                        “{req.evidenceExcerpt}”
                      </div>
                    </td>
                    <td className="mono">
                      v{req.documentVersion} • p.{req.pageNumber} ({req.sectionHeading})
                    </td>
                    <td>
                      <StatusBadge
                        label={req.uncertaintyStatus}
                        tone={req.uncertaintyStatus === 'CERTAIN' ? 'success' : 'warning'}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {onAcceptExtracted ? (
            <div>
              <Button
                size="sm"
                onClick={() => {
                  const confirmed = (job.result?.extractedRequirements ?? []).map((r) => ({
                    id: r.id,
                    code: r.code,
                    category: r.category,
                    title: r.title,
                    mandatory: r.mandatory,
                    confirmationStatus: 'HUMAN_CONFIRMED' as const,
                    sourceAiJobId: job.id,
                  }));
                  onAcceptExtracted(confirmed);
                  reviewMutation.mutate('APPROVED');
                }}
              >
                Confirm & Import Extracted Requirements
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {job.result?.comparisonRows ? (
        <div className="stack-sm">
          <InlineAlert tone="info" title="Confidentiality & Non-Autonomy Guard Active">
            Cover 2 financial content is excluded pre-opening. AI cannot auto-disqualify vendors or
            recommend awards.
          </InlineAlert>
          <div className="t-table-wrap">
            <table className="t-table">
              <thead>
                <tr>
                  <th scope="col">Published Criterion</th>
                  <th scope="col">Vendor Ref</th>
                  <th scope="col">Evidence Status</th>
                  <th scope="col">Observation / Source</th>
                  <th scope="col">Uncertainty</th>
                </tr>
              </thead>
              <tbody>
                {job.result.comparisonRows.map((row, idx) => (
                  <tr key={`${row.criterionId}-${row.vendorReference}-${idx}`}>
                    <td style={{ fontWeight: 600 }}>{row.criterionTitle}</td>
                    <td className="mono">{row.vendorReference}</td>
                    <td>
                      <StatusBadge
                        label={row.evidenceStatus}
                        tone={
                          row.evidenceStatus === 'FOUND'
                            ? 'success'
                            : row.evidenceStatus === 'MISSING_EVIDENCE' ||
                                row.evidenceStatus === 'CONFLICT'
                              ? 'warning'
                              : 'info'
                        }
                      />
                    </td>
                    <td>
                      <div>{row.observation}</div>
                      {row.missingEvidenceNote ? (
                        <div
                          style={{
                            fontSize: '0.75rem',
                            color: 'var(--color-warning)',
                            fontWeight: 600,
                          }}
                        >
                          [MISSING EVIDENCE] {row.missingEvidenceNote}
                        </div>
                      ) : null}
                      {row.evidence ? (
                        <button
                          type="button"
                          onClick={() => setInspectedEvidence(row.evidence ?? null)}
                          style={{
                            marginTop: 4,
                            border: 'none',
                            background: 'transparent',
                            color: 'var(--color-primary)',
                            fontSize: '0.75rem',
                            fontWeight: 600,
                            cursor: 'pointer',
                            padding: 0,
                          }}
                        >
                          {row.evidence.fileName} • p.{row.evidence.pageNumber} (
                          {row.evidence.sectionHeading})
                        </button>
                      ) : null}
                    </td>
                    <td>
                      <StatusBadge
                        label={row.uncertaintyStatus}
                        tone={row.uncertaintyStatus === 'LOW' ? 'success' : 'warning'}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {job.result && job.result.evidences.length > 0 ? (
        <AiEvidencePanel
          title="Linked Source Evidence"
          evidences={job.result.evidences}
          onInspectEvidence={(ev) => setInspectedEvidence(ev)}
        />
      ) : null}

      {inspectedEvidence ? (
        <InlineAlert
          tone="info"
          title={`Source Excerpt — ${inspectedEvidence.fileName} (p.${inspectedEvidence.pageNumber})`}
          action={
            <Button size="sm" variant="ghost" onClick={() => setInspectedEvidence(null)}>
              Close
            </Button>
          }
        >
          “{inspectedEvidence.excerptText}”
        </InlineAlert>
      ) : null}

      {job.result && job.result.reviewStatus === 'PENDING_REVIEW' ? (
        <div
          className="stack-sm"
          style={{ paddingTop: 8, borderTop: '1px solid var(--color-border)' }}
        >
          <TextInput
            label="Human Review Notes"
            value={reviewNotes}
            onChange={(e) => setReviewNotes(e.target.value)}
            placeholder="Record verification remarks or override rationale..."
          />
          <div className="row-wrap">
            <Button
              size="sm"
              loading={reviewMutation.isPending}
              onClick={() => reviewMutation.mutate('APPROVED')}
            >
              Approve AI Findings
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={reviewMutation.isPending}
              onClick={() => reviewMutation.mutate('OVERRIDDEN')}
            >
              Override AI Findings
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
