import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../app/AuthContext';
import { canUserApproveAward } from '../../utilities/permissions';
import {
  formatCurrencyDecimal,
  formatDecimalScore,
  formatUtcTimestamp,
} from '../../utilities/formatters';
import {
  HoverCard,
  PageTransition,
  StaggerContainer,
  StaggerItem,
} from '../../components/motion/MotionPrimitives';
import {
  Button,
  Select,
  StatusBadge,
  TextInput,
  Textarea,
  tenderStatusTone,
} from '../../components/ui';
import { Timeline } from '../../components/data-display';
import { ConfirmationDialog, EmptyState, InlineAlert } from '../../components/feedback';

export function BuyerAwardsOverviewPage() {
  const { activeMembership } = useAuth();
  const { data } = useQuery({
    queryKey: ['buyer-awards-list', activeMembership?.id],
    queryFn: () => apiClient.listTenders({ scope: 'org', limit: 25 }),
  });

  const relevant = (data?.data ?? []).filter(
    (t) => t.status === 'EVALUATION' || t.status === 'AWARDED',
  );

  return (
    <PageTransition>
      <div className="stack-md">
        <div>
          <h1 className="page-title">Award Decisions & Approvals</h1>
          <p className="page-subtitle">
            Recommend, approve (SINGLE_OFFICER or DUAL_APPROVAL), publish, or revoke awards with
            full audit attribution.
          </p>
        </div>

        {relevant.length === 0 ? (
          <EmptyState
            title="No tenders ready for award"
            description="Complete evaluation on a tender to initiate award."
          />
        ) : (
          <StaggerContainer className="stack-sm">
            {relevant.map((t) => (
              <StaggerItem key={t.id}>
                <HoverCard>
                  <div
                    className="card card-padded"
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 12,
                    }}
                  >
                    <div>
                      <div className="row-wrap">
                        <span className="mono" style={{ fontWeight: 700 }}>
                          {t.referenceCode}
                        </span>
                        <StatusBadge label={t.status} tone={tenderStatusTone(t.status)} />
                      </div>
                      <div style={{ fontWeight: 600, marginTop: 4 }}>{t.title}</div>
                    </div>
                    <Link
                      to={`/buyer/tenders/${t.id}/award`}
                      className="t-btn t-btn--primary t-btn--sm"
                    >
                      Open Award Workflow
                    </Link>
                  </div>
                </HoverCard>
              </StaggerItem>
            ))}
          </StaggerContainer>
        )}
      </div>
    </PageTransition>
  );
}

export function AwardDetailPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const { user, activeRole, notify } = useAuth();

  const [winningProposalId, setWinningProposalId] = useState('');
  const [rationale, setRationale] = useState('');
  const [overrideJustification, setOverrideJustification] = useState('');
  const [publicSummary, setPublicSummary] = useState('');
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [revokeConfirmOpen, setRevokeConfirmOpen] = useState(false);
  const [revokeReason, setRevokeReason] = useState('');

  const { data: tender } = useQuery({
    queryKey: ['award-tender', id],
    queryFn: () => apiClient.getTender(id),
    enabled: Boolean(id),
  });

  const { data: evaluation } = useQuery({
    queryKey: ['award-eval', id],
    queryFn: () => apiClient.getEvaluation(id),
    enabled: Boolean(id),
  });

  const { data: award } = useQuery({
    queryKey: ['award', id],
    queryFn: () => apiClient.getAward(id),
    enabled: Boolean(id),
  });

  const { data: auditEvents = [] } = useQuery({
    queryKey: ['award-audit', tender?.id],
    queryFn: () => apiClient.listAuditEvents({ tenderId: tender?.id }),
    enabled: Boolean(tender?.id),
  });

  const recommendMutation = useMutation({
    mutationFn: () => {
      const chosen =
        evaluation?.results.find((r) => r.proposalId === winningProposalId) ??
        evaluation?.results[0];
      return apiClient.recommendAward(id, {
        winningProposalId: chosen!.proposalId,
        awardAmount: chosen!.financialTotal ?? '0.00',
        currency: tender?.currency ?? 'USD',
        rationale,
        overrideJustification: overrideJustification || undefined,
      });
    },
    onSuccess: () => {
      notify('Award recommendation recorded.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['award', id] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'Recommendation failed', 'error'),
  });

  const approveMutation = useMutation({
    mutationFn: (decision: 'APPROVED' | 'REJECTED') =>
      apiClient.approveAward(
        id,
        award!.id,
        decision,
        `Recorded by ${user?.fullName ?? 'Approver'}`,
      ),
    onSuccess: (_res, decision) => {
      notify(`Award ${decision.toLowerCase()}.`, decision === 'APPROVED' ? 'success' : 'warning');
      void queryClient.invalidateQueries({ queryKey: ['award', id] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'Approval blocked', 'error'),
  });

  const publishMutation = useMutation({
    mutationFn: () =>
      apiClient.publishAward(
        id,
        award!.id,
        publicSummary || `Contract awarded to ${award!.winningVendorName} following evaluation.`,
      ),
    onSuccess: () => {
      setPublishConfirmOpen(false);
      notify('Public Award Notice published!', 'success');
      void queryClient.invalidateQueries({ queryKey: ['award', id] });
      void queryClient.invalidateQueries({ queryKey: ['award-tender', id] });
    },
    onError: (err) => {
      setPublishConfirmOpen(false);
      notify(err instanceof Error ? err.message : 'Publish failed', 'error');
    },
  });

  const revokeMutation = useMutation({
    mutationFn: () => apiClient.revokeAward(id, award!.id, revokeReason),
    onSuccess: () => {
      setRevokeConfirmOpen(false);
      setRevokeReason('');
      notify('Award revoked and logged to immutable audit trail.', 'warning');
      void queryClient.invalidateQueries({ queryKey: ['award', id] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'Revocation failed', 'error'),
  });

  if (!tender) return null;

  const qualified = (evaluation?.results ?? []).filter((r) => r.techStatus !== 'TECH_DISQUALIFIED');
  const selectedRes = qualified.find((r) => r.proposalId === winningProposalId) ?? qualified[0];
  const approvalCheck =
    award && user
      ? canUserApproveAward({
          approvalMode: award.approvalMode,
          recommendedByUserId: award.recommendedByUserId,
          currentUserId: user.id,
          currentRole: activeRole,
        })
      : { allowed: false, reason: '' };

  return (
    <PageTransition>
      <div className="stack-md">
        <div className="page-header" style={{ marginBottom: 0 }}>
          <div>
            <div className="row-wrap">
              <span className="mono" style={{ fontWeight: 700, color: 'var(--color-primary)' }}>
                {tender.referenceCode}
              </span>
              {award ? (
                <>
                  <StatusBadge
                    label={`Award: ${award.status}`}
                    tone={
                      award.status === 'PUBLISHED'
                        ? 'awarded'
                        : award.status === 'REVOKED'
                          ? 'error'
                          : 'info'
                    }
                  />
                  <StatusBadge label={`Policy: ${award.approvalMode}`} tone="draft" />
                </>
              ) : null}
            </div>
            <h1 className="page-title">Award Decision & Approval Workflow</h1>
            <p className="page-subtitle">{tender.title}</p>
          </div>
        </div>

        <InlineAlert tone="info" title="Human Decision Authority">
          AI never approves or publishes contracts. All award recommendations and sign-offs require
          authorized human action.
        </InlineAlert>

        {!award || award.status === 'REVOKED' ? (
          <div className="card card-padded stack-md">
            <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>Recommend Award of Contract</h2>
            {qualified.length === 0 ? (
              <InlineAlert tone="warning" title="No Qualified Proposals">
                Complete technical qualification and financial opening before recommending an award.
              </InlineAlert>
            ) : (
              <>
                <Select
                  label="Select Winning Proposal"
                  value={selectedRes?.proposalId ?? ''}
                  onChange={(e) => setWinningProposalId(e.target.value)}
                  options={qualified.map((r) => ({
                    value: r.proposalId,
                    label: `${r.vendorName ?? r.vendorRef} — Composite ${formatDecimalScore(r.compositeScore)} (${formatCurrencyDecimal(r.financialTotal, tender.currency)})`,
                  }))}
                />
                <Textarea
                  label="Binding Award Rationale"
                  required
                  value={rationale}
                  onChange={(e) => setRationale(e.target.value)}
                  placeholder="Document evaluation basis and contract value confirmation..."
                />
                {qualified.length === 1 ||
                (selectedRes?.rank !== undefined && selectedRes.rank !== 1) ? (
                  <Textarea
                    label={
                      qualified.length === 1
                        ? 'Mandatory Single-Bidder Justification (min 30 chars)'
                        : 'Mandatory Non-Rank-1 Override Justification (min 30 chars)'
                    }
                    required
                    value={overrideJustification}
                    onChange={(e) => setOverrideJustification(e.target.value)}
                  />
                ) : null}
                <div>
                  <Button
                    disabled={activeRole !== 'PROCUREMENT_OFFICER' || rationale.trim().length < 10}
                    loading={recommendMutation.isPending}
                    onClick={() => recommendMutation.mutate()}
                  >
                    Submit Award Recommendation
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div
            className="grid-2"
            style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(260px, 1fr)' }}
          >
            <div className="card card-padded stack-md">
              <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>
                  Recommended Winner: {award.winningVendorName}
                </h2>
                <span className="mono" style={{ fontWeight: 700, fontSize: '1.1rem' }}>
                  {formatCurrencyDecimal(award.awardAmount, award.currency)}
                </span>
              </div>
              <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
                {award.rationale}
              </p>

              <div className="card card-padded stack-sm" style={{ background: '#F8FAFC' }}>
                <div style={{ fontWeight: 600 }}>
                  Approval Queue (
                  {award.approvalMode === 'DUAL_APPROVAL' ? 'Two-Person Rule' : 'Single Officer'})
                </div>
                <div style={{ fontSize: '0.8125rem' }}>
                  Step 1: Recommended by <strong>{award.recommendedByName}</strong>
                </div>
                {award.approvals.map((ap) => (
                  <div key={ap.id} style={{ fontSize: '0.8125rem', color: 'var(--color-success)' }}>
                    <ShieldCheck size={14} style={{ verticalAlign: 'middle' }} /> {ap.decision} by{' '}
                    <strong>{ap.approverName}</strong> ({ap.approverRole}) at{' '}
                    {formatUtcTimestamp(ap.decidedAtUtc)}
                  </div>
                ))}

                {award.status === 'RECOMMENDED' ? (
                  approvalCheck.allowed ? (
                    <div className="row-wrap" style={{ marginTop: 8 }}>
                      <Button
                        loading={approveMutation.isPending}
                        onClick={() => approveMutation.mutate('APPROVED')}
                      >
                        Approve Award
                      </Button>
                      <Button
                        variant="destructive"
                        loading={approveMutation.isPending}
                        onClick={() => approveMutation.mutate('REJECTED')}
                      >
                        Reject / Return
                      </Button>
                    </div>
                  ) : (
                    <InlineAlert
                      tone="warning"
                      title="Second Approver Required (Separation of Duties)"
                    >
                      {approvalCheck.reason} Switch to Organization Administrator (Clara Sterling)
                      to approve.
                    </InlineAlert>
                  )
                ) : null}

                {award.status === 'APPROVED' && activeRole === 'PROCUREMENT_OFFICER' ? (
                  <div className="stack-sm" style={{ marginTop: 8 }}>
                    <TextInput
                      label="Public Award Notice Summary"
                      value={publicSummary}
                      onChange={(e) => setPublicSummary(e.target.value)}
                      placeholder="Summary displayed publicly on the Tender Catalog..."
                    />
                    <div>
                      <Button onClick={() => setPublishConfirmOpen(true)}>
                        Publish Public Award Notice
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>

              <div>
                <Button variant="destructive" size="sm" onClick={() => setRevokeConfirmOpen(true)}>
                  Revoke Award (Authorized)
                </Button>
              </div>
            </div>

            <div className="card card-padded stack-md">
              <h2 style={{ fontSize: '1rem', fontWeight: 600 }}>Award Audit History</h2>
              <Timeline
                entries={auditEvents.map((e) => ({
                  id: e.id,
                  timestampUtc: e.timestampUtc,
                  title: e.summary,
                  actor: `${e.actorName} (${e.actorRole})`,
                  badge: e.action,
                }))}
              />
            </div>
          </div>
        )}

        <ConfirmationDialog
          open={publishConfirmOpen}
          title="Confirm Public Award Publication"
          description="Publishing updates the tender to AWARDED, notifies participating vendors (Selected / Unsuccessful), and posts the winning vendor & value publicly."
          confirmLabel="Publish Award Notice"
          loading={publishMutation.isPending}
          onCancel={() => setPublishConfirmOpen(false)}
          onConfirm={() => publishMutation.mutate()}
        />

        <ConfirmationDialog
          open={revokeConfirmOpen}
          title="Revoke Award Decision"
          description="Revoking an award requires a documented reason (minimum 20 characters) and returns the tender to Evaluation."
          confirmLabel="Confirm Revocation"
          destructive
          loading={revokeMutation.isPending}
          onCancel={() => setRevokeConfirmOpen(false)}
          onConfirm={() => revokeMutation.mutate()}
        >
          <Textarea
            label="Mandatory Revocation Reason"
            required
            value={revokeReason}
            onChange={(e) => setRevokeReason(e.target.value)}
          />
        </ConfirmationDialog>
      </div>
    </PageTransition>
  );
}
