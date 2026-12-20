import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../app/AuthContext';
import { computeMinAmendmentDeadlineUtc } from '../../utilities/permissions';
import { formatUtcTimestamp } from '../../utilities/formatters';
import { PageTransition } from '../../components/motion/MotionPrimitives';
import {
  Button,
  DateTimeField,
  RadioGroup,
  StatusBadge,
  TextInput,
  Textarea,
} from '../../components/ui';
import { Breadcrumbs } from '../../components/navigation';
import { Timeline } from '../../components/data-display';
import { ConfirmationDialog, InlineAlert } from '../../components/feedback';
import type { Tender } from '../../types/domain';

export function TenderAmendmentPage() {
  const { id = '' } = useParams();

  const { data: tender } = useQuery({
    queryKey: ['amend-tender', id],
    queryFn: () => apiClient.getTender(id),
    enabled: Boolean(id),
  });

  if (!tender) return null;

  return <TenderAmendmentForm key={`${tender.id}-v${tender.currentVersion}`} tender={tender} />;
}

function TenderAmendmentForm({ tender }: { tender: Tender }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useAuth();

  const [ruleCheck] = useState(() =>
    computeMinAmendmentDeadlineUtc(tender.submissionDeadlineUtc, new Date().toISOString(), 72),
  );
  // Add a 2-minute buffer above minimum 72h threshold so typing time never falls behind server clock_timestamp()
  const suggestedSubmission = ruleCheck.withinWindow
    ? new Date(new Date(ruleCheck.minNewDeadlineIso).getTime() + 120_000).toISOString()
    : tender.submissionDeadlineUtc;
  const suggestedOpening = new Date(
    Math.max(
      new Date(tender.openingScheduledUtc).getTime(),
      new Date(suggestedSubmission).getTime() + 86_400_000,
    ),
  ).toISOString();

  const [amendmentType, setAmendmentType] = useState<'SUBSTANTIVE' | 'DEADLINE_ONLY'>(
    'SUBSTANTIVE',
  );
  const [summary, setSummary] = useState('');
  const [reason, setReason] = useState('');
  const [scopeSummary, setScopeSummary] = useState(tender.versions[0]?.scopeSummary ?? '');
  const [newSubmissionUtc, setNewSubmissionUtc] = useState(suggestedSubmission);
  const [newOpeningUtc, setNewOpeningUtc] = useState(suggestedOpening);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const amendMutation = useMutation({
    mutationFn: () =>
      apiClient.amendTender(tender.id, {
        expectedVersion: tender.currentVersion,
        amendmentType,
        summary,
        reason,
        scopeSummary,
        submissionDeadlineUtc: newSubmissionUtc,
        openingScheduledUtc: newOpeningUtc,
      }),
    onSuccess: (res) => {
      setConfirmOpen(false);
      notify(
        `Published Amendment v${res.tender.currentVersion} and queued vendor alerts.`,
        'success',
      );
      void queryClient.invalidateQueries({ queryKey: ['buyer-tenders'] });
      navigate('/buyer/dashboard');
    },
    onError: (err) => {
      setConfirmOpen(false);
      notify(err instanceof Error ? err.message : 'Amendment rejected', 'error');
    },
  });

  return (
    <PageTransition>
      <div className="stack-md">
        <Breadcrumbs
          items={[
            { label: 'Buyer Dashboard', to: '/buyer/dashboard' },
            { label: tender.referenceCode, to: `/tenders/${tender.id}` },
            { label: 'Issue Amendment' },
          ]}
        />

        <div className="page-header" style={{ marginBottom: 0 }}>
          <div>
            <div className="row-wrap">
              <h1 className="page-title">Issue Tender Amendment (Corrigendum)</h1>
              <StatusBadge
                label={`v${tender.currentVersion} → Draft v${tender.currentVersion + 1}`}
                tone="warning"
              />
            </div>
            <p className="page-subtitle">{tender.title}</p>
          </div>
          <Button disabled={!summary.trim() || !reason.trim()} onClick={() => setConfirmOpen(true)}>
            Publish Amendment v{tender.currentVersion + 1}
          </Button>
        </div>

        {amendmentType === 'SUBSTANTIVE' && ruleCheck.withinWindow ? (
          <InlineAlert
            tone="warning"
            title="72-Hour Amendment Protection Rule Active [BD-04 Assumption]"
          >
            This tender closes within 72 hours. Per PRD §6.2 and BD-04, substantive amendments
            require extending the submission deadline to at least{' '}
            <strong className="mono">{formatUtcTimestamp(ruleCheck.minNewDeadlineIso)}</strong>.
          </InlineAlert>
        ) : null}

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 2fr) minmax(260px, 1fr)',
            gap: 20,
          }}
        >
          <div className="card card-padded stack-md">
            <RadioGroup
              legend="Amendment Classification"
              name="amendmentType"
              value={amendmentType}
              onChange={(v) => setAmendmentType(v as 'SUBSTANTIVE' | 'DEADLINE_ONLY')}
              options={[
                {
                  value: 'SUBSTANTIVE',
                  label: 'Substantive Amendment (Scope, Criteria, or Documents)',
                  description:
                    'Triggers the 72-hour minimum deadline extension rule if close to cutoff.',
                },
                {
                  value: 'DEADLINE_ONLY',
                  label: 'Deadline Extension Only',
                  description: 'Extends closing time without modifying specification requirements.',
                },
              ]}
            />
            <TextInput
              label="Amendment Summary"
              required
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Brief summary shown to all prospective vendors"
            />
            <Textarea
              label="Formal Reason / Corrigendum Justification"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <div className="grid-2">
              <div className="card card-padded" style={{ background: '#FEF2F2' }}>
                <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#991B1B' }}>
                  CURRENT PUBLISHED (v{tender.currentVersion})
                </div>
                <p style={{ fontSize: '0.8125rem', marginTop: 6 }}>
                  {tender.versions[0]?.scopeSummary}
                </p>
                <div className="mono" style={{ fontSize: '0.75rem', marginTop: 8 }}>
                  Deadline: {formatUtcTimestamp(tender.submissionDeadlineUtc)}
                </div>
              </div>
              <div className="stack-sm">
                <Textarea
                  label={`Proposed v${tender.currentVersion + 1} Scope`}
                  value={scopeSummary}
                  onChange={(e) => setScopeSummary(e.target.value)}
                  disabled={amendmentType === 'DEADLINE_ONLY'}
                />
                <DateTimeField
                  label="New Submission Deadline"
                  required
                  value={newSubmissionUtc}
                  onChange={setNewSubmissionUtc}
                />
                <DateTimeField
                  label="New Scheduled Opening"
                  required
                  value={newOpeningUtc}
                  onChange={setNewOpeningUtc}
                />
              </div>
            </div>
          </div>

          <div className="card card-padded stack-md">
            <h2 style={{ fontSize: '1rem', fontWeight: 600 }}>Version History</h2>
            <Timeline
              entries={[
                ...tender.amendments.map((a) => ({
                  id: a.id,
                  timestampUtc: a.createdAt,
                  title: `v${a.fromVersion} → v${a.toVersion}`,
                  badge: a.extensionApplied ? '+72h Rule' : a.amendmentType,
                  description: a.summary,
                })),
                {
                  id: 'orig',
                  timestampUtc:
                    tender.publishedAt ?? tender.versions[0]?.createdAt ?? new Date().toISOString(),
                  title: 'v1 Published',
                },
              ]}
            />
          </div>
        </div>

        <ConfirmationDialog
          open={confirmOpen}
          title={`Publish Amendment v${tender.currentVersion + 1}`}
          description="Publishing increments the immutable TenderVersion and notifies all vendors with drafts or active proposals."
          confirmLabel="Confirm & Notify Vendors"
          loading={amendMutation.isPending}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => amendMutation.mutate()}
        />
      </div>
    </PageTransition>
  );
}
