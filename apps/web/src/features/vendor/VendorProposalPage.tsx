import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import { ApiClientError } from '../../services/api/httpApiClient';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../app/AuthContext';
import {
  formatCountdown,
  formatCurrencyDecimal,
  formatUtcTimestamp,
  truncateHash,
} from '../../utilities/formatters';
import { validateUploadFileMetadata } from '../../utilities/permissions';
import { PageTransition } from '../../components/motion/MotionPrimitives';
import { Button, Checkbox, StatusBadge, TextInput, Textarea } from '../../components/ui';
import {
  DataTable,
  DeadlineIndicator,
  DocumentList,
  type DataColumn,
} from '../../components/data-display';
import { ConfirmationDialog, FileUploader, InlineAlert } from '../../components/feedback';
import type { Proposal, Tender } from '../../types/domain';

export function VendorProposalsListPage() {
  const { activeMembership } = useAuth();
  const { data = [], isLoading } = useQuery({
    queryKey: ['vendor-proposals', activeMembership?.id],
    queryFn: () => apiClient.listVendorProposals(),
    enabled: Boolean(activeMembership),
  });

  const columns: DataColumn<{ tender: Tender; proposal: Proposal }>[] = [
    {
      key: 'ref',
      header: 'Tender Ref',
      render: (r) => (
        <span className="mono" style={{ fontWeight: 700 }}>
          {r.tender.referenceCode}
        </span>
      ),
    },
    {
      key: 'title',
      header: 'Tender Title',
      render: (r) => r.tender.title,
    },
    {
      key: 'status',
      header: 'Proposal Status',
      render: (r) => (
        <StatusBadge
          label={r.proposal.status}
          tone={
            r.proposal.status === 'SELECTED'
              ? 'awarded'
              : r.proposal.status === 'WITHDRAWN' || r.proposal.status === 'UNSUCCESSFUL'
                ? 'error'
                : r.proposal.status === 'SUBMITTED'
                  ? 'success'
                  : 'draft'
          }
        />
      ),
    },
    {
      key: 'receipt',
      header: 'Receipt',
      render: (r) => (
        <span className="mono" style={{ fontSize: '0.75rem' }}>
          {r.proposal.receipt?.receiptCode ?? 'Draft (Not submitted)'}
        </span>
      ),
    },
    {
      key: 'action',
      header: 'Workspace',
      render: (r) => (
        <Link
          to={`/vendor/tenders/${r.tender.id}/proposal`}
          className="t-btn t-btn--secondary t-btn--sm"
        >
          {r.proposal.status === 'DRAFT' ? 'Edit Draft' : 'View Proposal / Receipt'}
        </Link>
      ),
    },
  ];

  return (
    <PageTransition>
      <div className="stack-md">
        <div>
          <h1 className="page-title">My Proposals & Submission Receipts</h1>
          <p className="page-subtitle">
            Authorized read-only access to your submitted proposals and SHA-256 receipts remains
            available even after deadlines close.
          </p>
        </div>
        <DataTable
          columns={columns}
          rows={data}
          rowKey={(r) => r.proposal.id}
          loading={isLoading}
          emptyTitle="No proposals started yet"
          emptyDescription="Browse open public tenders to begin a proposal."
          emptyAction={
            <Link to="/tenders" className="t-btn t-btn--primary">
              Browse Tenders
            </Link>
          }
        />
      </div>
    </PageTransition>
  );
}

export function VendorProposalWorkspacePage() {
  const { tenderId = '' } = useParams();
  const queryClient = useQueryClient();
  const { activeMembership, notify } = useAuth();

  const { data: tender } = useQuery({
    queryKey: ['vendor-tender', tenderId],
    queryFn: () => apiClient.getTender(tenderId),
    enabled: Boolean(tenderId),
  });

  const { data: proposal, isLoading } = useQuery({
    queryKey: ['my-proposal', tenderId, activeMembership?.id],
    queryFn: () => apiClient.getMyProposal(tenderId),
    enabled: Boolean(tenderId && activeMembership),
  });

  const startDraftMutation = useMutation({
    mutationFn: () => apiClient.createProposalDraft(tenderId, tender!.currentVersion),
    onSuccess: () => {
      notify('Proposal draft initialized.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['my-proposal', tenderId] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'Unable to start draft', 'error'),
  });

  if (!tender || isLoading) return null;

  if (!proposal) {
    const countdown = formatCountdown(tender.submissionDeadlineUtc);
    const isClosed = tender.status !== 'PUBLISHED' || countdown.isClosed;
    return (
      <PageTransition>
        <div className="stack-md">
          <div className="page-header" style={{ marginBottom: 0 }}>
            <div>
              <div className="row-wrap">
                <span className="mono" style={{ fontWeight: 700, color: 'var(--color-primary)' }}>
                  {tender.referenceCode}
                </span>
                <StatusBadge label={`Tender v${tender.currentVersion}`} tone="info" />
              </div>
              <h1 className="page-title">{tender.title}</h1>
            </div>
            <DeadlineIndicator deadlineUtc={tender.submissionDeadlineUtc} />
          </div>
          <div className="card card-padded stack-md">
            <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>Start Proposal Submission</h2>
            <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
              Acknowledge Tender v{tender.currentVersion} to initialize your sealed proposal
              workspace.
            </p>
            <div>
              <Button
                disabled={isClosed}
                loading={startDraftMutation.isPending}
                onClick={() => startDraftMutation.mutate()}
              >
                Initialize Proposal Draft (v{tender.currentVersion})
              </Button>
            </div>
          </div>
        </div>
      </PageTransition>
    );
  }

  return (
    <VendorProposalEditor
      key={`${proposal.id}-${proposal.lockVersion}-${proposal.status}`}
      tender={tender}
      proposal={proposal}
      onRestartDraft={() => startDraftMutation.mutate()}
    />
  );
}

function VendorProposalEditor({
  tender,
  proposal,
  onRestartDraft,
}: {
  tender: Tender;
  proposal: Proposal;
  onRestartDraft: () => void;
}) {
  const tenderId = tender.id;
  const queryClient = useQueryClient();
  const { activeMembership, notify } = useAuth();

  const initialCover1 = proposal.activeVersion.envelopes.find(
    (e) => e.envelopeType === 'COVER_1_TECHNICAL' || e.envelopeType === 'COMBINED',
  );
  const initialCover2 = proposal.activeVersion.envelopes.find(
    (e) => e.envelopeType === 'COVER_2_FINANCIAL',
  );

  const [acknowledgedVersion, setAcknowledgedVersion] = useState(
    proposal.acknowledgedTenderVersion,
  );
  const [narrative, setNarrative] = useState(initialCover1?.technicalNarrative ?? '');
  const [financialTotal, setFinancialTotal] = useState(
    initialCover2?.financialTotal ?? initialCover1?.financialTotal ?? '',
  );
  const [cover1FileIds, setCover1FileIds] = useState<string[]>(initialCover1?.fileIds ?? []);
  const [cover2FileIds, setCover2FileIds] = useState<string[]>(initialCover2?.fileIds ?? []);
  const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);
  const [withdrawConfirmOpen, setWithdrawConfirmOpen] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState('');
  const [idempotencyKey] = useState(() => `submit-${tenderId}-${Date.now()}`);

  const { data: vaultData } = useQuery({
    queryKey: ['vendor-profile', activeMembership?.id],
    queryFn: () => apiClient.getVendorProfile(),
    enabled: Boolean(activeMembership),
  });

  const allAttachedIds = [...cover1FileIds, ...cover2FileIds];
  const { data: attachedFiles = [] } = useQuery({
    queryKey: ['proposal-files', allAttachedIds],
    queryFn: () => apiClient.listDocumentsByIds(allAttachedIds),
    enabled: allAttachedIds.length > 0,
    refetchInterval: (q) => {
      const files = q.state.data ?? [];
      return files.some((f) => ['PENDING_UPLOAD', 'UPLOADED', 'SCANNING'].includes(f.status))
        ? 400
        : false;
    },
  });

  const saveDraftMutation = useMutation({
    mutationFn: () =>
      apiClient.updateProposalDraft(tenderId, proposal.id, {
        acknowledgedTenderVersion: acknowledgedVersion,
        cover1FileIds,
        cover2FileIds,
        technicalNarrative: narrative,
        financialTotal,
        currency: tender.currency,
        lockVersion: proposal.lockVersion,
      }),
    onSuccess: () => {
      notify('Proposal draft saved.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['my-proposal', tenderId] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'Save failed', 'error'),
  });

  const submitMutation = useMutation({
    mutationFn: async () => {
      try {
        await apiClient.updateProposalDraft(tenderId, proposal.id, {
          acknowledgedTenderVersion: acknowledgedVersion,
          cover1FileIds,
          cover2FileIds,
          technicalNarrative: narrative,
          financialTotal,
          currency: tender.currency,
          lockVersion: proposal.lockVersion,
        });
      } catch (err) {
        // If a prior submit committed on the server before response delivery, allow idempotent submit replay
        if (!(err instanceof ApiClientError && err.errorCode === 'PROPOSAL_IMMUTABLE')) {
          throw err;
        }
      }
      return apiClient.submitProposal(tenderId, proposal.id, {
        acknowledgedTenderVersion: acknowledgedVersion,
        idempotencyKey,
      });
    },
    onSuccess: (res) => {
      setSubmitConfirmOpen(false);
      notify(`Proposal submitted! Receipt: ${res.receipt.receiptCode}`, 'success');
      void queryClient.invalidateQueries({ queryKey: ['my-proposal', tenderId] });
      void queryClient.invalidateQueries({ queryKey: ['vendor-proposals'] });
    },
    onError: (err) => {
      setSubmitConfirmOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['my-proposal', tenderId] });
      notify(err instanceof Error ? err.message : 'Submission failed', 'error');
    },
  });

  const withdrawMutation = useMutation({
    mutationFn: () => apiClient.withdrawProposal(tenderId, proposal.id, withdrawReason),
    onSuccess: () => {
      setWithdrawConfirmOpen(false);
      notify('Proposal withdrawn. You may start a new revision before the deadline.', 'warning');
      void queryClient.invalidateQueries({ queryKey: ['my-proposal', tenderId] });
    },
    onError: (err) => {
      setWithdrawConfirmOpen(false);
      notify(err instanceof Error ? err.message : 'Withdrawal failed', 'error');
    },
  });

  const attachUpload = async (file: File, envelope: 'COVER_1' | 'COVER_2') => {
    const check = validateUploadFileMetadata(file);
    if (!check.valid) {
      notify(check.error ?? 'Invalid file', 'error');
      return;
    }
    try {
      const effectiveMime = file.type || 'application/pdf';
      const pending = await apiClient.requestUpload({
        originalFilename: file.name,
        declaredMime: effectiveMime,
        byteSize: file.size,
        visibilityScope: envelope === 'COVER_1' ? 'PROPOSAL_COVER_1' : 'PROPOSAL_COVER_2',
      });
      if (pending.presignedPutUrl && !pending.presignedPutUrl.startsWith('mock://')) {
        const putRes = await fetch(pending.presignedPutUrl, {
          method: 'PUT',
          headers: { 'Content-Type': effectiveMime },
          body: file,
        });
        if (!putRes.ok) {
          throw new Error(`Storage PUT failed (${putRes.status})`);
        }
      }
      await apiClient.confirmUpload(pending.id);
      if (envelope === 'COVER_1') setCover1FileIds((prev) => [...prev, pending.id]);
      else setCover2FileIds((prev) => [...prev, pending.id]);
      notify(`Uploaded "${file.name}" for scan.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Upload failed', 'error');
    }
  };

  const handleDownloadFile = async (fileId: string) => {
    try {
      const { downloadUrl } = await apiClient.requestDownloadUrl(fileId);
      if (downloadUrl.startsWith('mock://')) {
        notify(`Mock verified download link authorized: ${downloadUrl}`, 'info');
        return;
      }
      window.open(downloadUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Download blocked', 'error');
    }
  };

  const handleRetryScan = async (fileId: string) => {
    try {
      await apiClient.retryDocumentScan?.(fileId);
      notify('Malware scan re-queued.', 'info');
      void queryClient.invalidateQueries({ queryKey: ['proposal-files'] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Retry scan failed', 'error');
    }
  };

  const countdown = formatCountdown(tender.submissionDeadlineUtc);
  const isClosed = tender.status !== 'PUBLISHED' || countdown.isClosed;
  const versionOutdated = acknowledgedVersion < tender.currentVersion;
  const isTwoEnvelope = tender.envelopeMode === 'TWO_ENVELOPE';
  const cover1Files = attachedFiles.filter((f) => cover1FileIds.includes(f.id));
  const cover2Files = attachedFiles.filter((f) => cover2FileIds.includes(f.id));
  const hasUnscanned = attachedFiles.some((f) => f.status !== 'AVAILABLE');

  return (
    <PageTransition>
      <div className="stack-md">
        <div className="page-header" style={{ marginBottom: 0 }}>
          <div>
            <div className="row-wrap">
              <span className="mono" style={{ fontWeight: 700, color: 'var(--color-primary)' }}>
                {tender.referenceCode}
              </span>
              <StatusBadge label={`Tender v${tender.currentVersion}`} tone="info" />
              <StatusBadge
                label={isTwoEnvelope ? 'Two-Envelope' : 'Single Envelope'}
                tone="draft"
              />
              <StatusBadge label={`Proposal: ${proposal.status}`} tone="published" />
            </div>
            <h1 className="page-title">{tender.title}</h1>
          </div>
          <DeadlineIndicator deadlineUtc={tender.submissionDeadlineUtc} />
        </div>

        {isClosed ? (
          <InlineAlert tone="warning" title="Deadline Passed — Submissions & Withdrawals Locked">
            Submissions and withdrawals are enforced authoritatively by the server UTC clock. Your
            existing submitted proposal and receipt remain readable below.
          </InlineAlert>
        ) : null}

        <>
          {proposal.status === 'WITHDRAWN' ? (
            <InlineAlert
              tone="warning"
              title="Proposal Withdrawn"
              action={
                !isClosed ? (
                  <Button size="sm" onClick={onRestartDraft}>
                    Start Revised Proposal
                  </Button>
                ) : undefined
              }
            >
              You withdrew this proposal before cutoff. You may start a fresh revision if the
              submission window is still open.
            </InlineAlert>
          ) : null}

          {proposal.status === 'DRAFT' && versionOutdated ? (
            <InlineAlert
              tone="warning"
              title={`Proposal Version Outdated (Tender Amended to v${tender.currentVersion})`}
            >
              <Checkbox
                label={`I have reviewed Amendment v${tender.currentVersion} and acknowledge updated terms.`}
                checked={acknowledgedVersion === tender.currentVersion}
                onChange={(checked) =>
                  setAcknowledgedVersion(
                    checked ? tender.currentVersion : proposal.acknowledgedTenderVersion,
                  )
                }
              />
            </InlineAlert>
          ) : null}

          {/* Immutable Receipt Card when Submitted / Evaluated / Awarded */}
          {proposal.receipt ? (
            <div
              className="card card-padded stack-md"
              style={{ borderColor: '#A7F3D0', background: '#ECFDF5' }}
            >
              <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                <div className="row-wrap">
                  <ShieldCheck size={22} color="#047857" aria-hidden="true" />
                  <h2 style={{ fontSize: '1.05rem', fontWeight: 700, color: '#065F46' }}>
                    Immutable Submission Receipt
                  </h2>
                </div>
                <StatusBadge label={proposal.status} tone="success" />
              </div>
              <div className="grid-2">
                <div>
                  <div style={{ fontSize: '0.75rem', color: '#065F46' }}>Receipt Reference</div>
                  <div className="mono" style={{ fontWeight: 700 }}>
                    {proposal.receipt.receiptCode}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.75rem', color: '#065F46' }}>
                    Submitted Timestamp (UTC)
                  </div>
                  <div className="mono" style={{ fontWeight: 700 }}>
                    {formatUtcTimestamp(proposal.receipt.submittedAtUtc)}
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.75rem', color: '#065F46' }}>Tender & Version</div>
                  <div className="mono" style={{ fontWeight: 700 }}>
                    {proposal.receipt.tenderReference} (v{proposal.receipt.tenderVersion})
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.75rem', color: '#065F46' }}>Bundle SHA-256</div>
                  <div className="mono" style={{ fontWeight: 700 }}>
                    {truncateHash(proposal.receipt.bundleSha256, 14, 10)}
                  </div>
                </div>
              </div>
              {proposal.status === 'SUBMITTED' && !isClosed ? (
                <div>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => setWithdrawConfirmOpen(true)}
                  >
                    Withdraw Submission Before Cutoff
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Envelopes Section */}
          <div className={isTwoEnvelope ? 'grid-2' : 'stack-md'}>
            <div className="card card-padded stack-md">
              <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>
                  {isTwoEnvelope
                    ? 'Cover 1 — Technical & Eligibility Envelope'
                    : 'Combined Envelope — Technical & Financial'}
                </h2>
                <StatusBadge label="Sealed Pre-Opening" tone="locked" />
              </div>

              <Textarea
                label="Technical Proposal Narrative"
                disabled={proposal.status !== 'DRAFT' || isClosed}
                value={narrative}
                onChange={(e) => setNarrative(e.target.value)}
              />

              {proposal.status === 'DRAFT' && !isClosed ? (
                <>
                  <FileUploader
                    label={
                      isTwoEnvelope
                        ? 'Upload Cover 1 Technical PDF/DOCX'
                        : 'Upload Combined Proposal Document'
                    }
                    onSelectFile={(f) => void attachUpload(f, 'COVER_1')}
                  />
                  <div className="row-wrap">
                    {(vaultData?.vaultFiles ?? [])
                      .filter((vf) => vf.status === 'AVAILABLE' && !cover1FileIds.includes(vf.id))
                      .map((vf) => (
                        <Button
                          key={vf.id}
                          size="sm"
                          variant="secondary"
                          onClick={() => setCover1FileIds((prev) => [...prev, vf.id])}
                        >
                          + Attach Vault: {vf.originalFilename}
                        </Button>
                      ))}
                  </div>
                </>
              ) : null}

              <DocumentList
                files={cover1Files}
                onDownload={(f) => void handleDownloadFile(f.id)}
                onRetry={(f) => void handleRetryScan(f.id)}
                onRemove={
                  proposal.status === 'DRAFT' && !isClosed
                    ? (f) => setCover1FileIds((prev) => prev.filter((id) => id !== f.id))
                    : undefined
                }
              />

              {!isTwoEnvelope ? (
                <TextInput
                  label={`Financial Quote Total (${tender.currency})`}
                  disabled={proposal.status !== 'DRAFT' || isClosed}
                  value={financialTotal}
                  onChange={(e) => setFinancialTotal(e.target.value)}
                  placeholder="e.g. 2180000.00"
                />
              ) : null}
            </div>

            {isTwoEnvelope ? (
              <div className="card card-padded stack-md" style={{ borderColor: '#CBD5E1' }}>
                <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                  <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>
                    Cover 2 — Financial / BOQ Envelope
                  </h2>
                  <span
                    className="t-badge"
                    style={{
                      background: 'var(--color-surface-subtle)',
                      color: 'var(--color-text-primary)',
                    }}
                  >
                    <Lock size={13} aria-hidden="true" />
                    <span>Locked Until Tech Qualification</span>
                  </span>
                </div>
                <TextInput
                  label={`Total Financial Quote (${tender.currency} Decimal)`}
                  disabled={proposal.status !== 'DRAFT' || isClosed}
                  value={financialTotal}
                  onChange={(e) => setFinancialTotal(e.target.value)}
                  placeholder="e.g. 4850000.00"
                  hint={
                    financialTotal
                      ? `Formatted: ${formatCurrencyDecimal(financialTotal, tender.currency)}`
                      : undefined
                  }
                />
                {proposal.status === 'DRAFT' && !isClosed ? (
                  <FileUploader
                    label="Upload Cover 2 Financial / BOQ Spreadsheet"
                    onSelectFile={(f) => void attachUpload(f, 'COVER_2')}
                  />
                ) : null}
                <DocumentList
                  files={cover2Files}
                  onDownload={(f) => void handleDownloadFile(f.id)}
                  onRetry={(f) => void handleRetryScan(f.id)}
                  onRemove={
                    proposal.status === 'DRAFT' && !isClosed
                      ? (f) => setCover2FileIds((prev) => prev.filter((id) => id !== f.id))
                      : undefined
                  }
                />
              </div>
            ) : null}
          </div>

          {proposal.status === 'DRAFT' && !isClosed ? (
            <div className="card card-padded row-wrap" style={{ justifyContent: 'space-between' }}>
              <div style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}>
                Idempotency Key: <span className="mono">{idempotencyKey}</span>
              </div>
              <div className="row-wrap">
                <Button
                  variant="secondary"
                  loading={saveDraftMutation.isPending}
                  onClick={() => saveDraftMutation.mutate()}
                >
                  Save Draft
                </Button>
                <Button
                  disabled={versionOutdated || hasUnscanned || allAttachedIds.length === 0}
                  onClick={() => setSubmitConfirmOpen(true)}
                >
                  Submit Binding Proposal
                </Button>
              </div>
            </div>
          ) : null}
        </>

        <ConfirmationDialog
          open={submitConfirmOpen}
          title="Confirm Binding Proposal Submission"
          description="Submitting creates an immutable ProposalVersion snapshot sealed until Bid Opening."
          confirmLabel="Submit Proposal Now"
          loading={submitMutation.isPending}
          onCancel={() => setSubmitConfirmOpen(false)}
          onConfirm={() => submitMutation.mutate()}
        >
          <div className="stack-sm" style={{ fontSize: '0.8125rem' }}>
            <div className="row-wrap">
              <CheckCircle2 size={15} color="#047857" />
              <span>Tender v{tender.currentVersion} acknowledged</span>
            </div>
            <div className="row-wrap">
              <CheckCircle2 size={15} color="#047857" />
              <span>All attached documents verified AVAILABLE</span>
            </div>
            <div className="row-wrap">
              <CheckCircle2 size={15} color="#047857" />
              <span>Idempotency lock prevents duplicate submission</span>
            </div>
          </div>
        </ConfirmationDialog>

        <ConfirmationDialog
          open={withdrawConfirmOpen}
          title="Withdraw Submitted Proposal"
          description="Withdrawing cancels your active submission prior to cutoff. You may submit a new revision only before the deadline."
          confirmLabel="Confirm Withdrawal"
          destructive
          loading={withdrawMutation.isPending}
          onCancel={() => setWithdrawConfirmOpen(false)}
          onConfirm={() => withdrawMutation.mutate()}
        >
          <TextInput
            label="Withdrawal Reason (Optional)"
            value={withdrawReason}
            onChange={(e) => setWithdrawReason(e.target.value)}
          />
        </ConfirmationDialog>
      </div>
    </PageTransition>
  );
}
