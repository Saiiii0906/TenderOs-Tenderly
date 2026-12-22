import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { apiClient, isHttpApiMode } from '../../services/apiClient';
import { useAuth } from '../../app/AuthContext';
import { validateCriteriaWeights, validateUploadFileMetadata } from '../../utilities/permissions';
import { PageTransition } from '../../components/motion/MotionPrimitives';
import {
  Button,
  DateTimeField,
  RadioGroup,
  Select,
  StatusBadge,
  TextInput,
  Textarea,
} from '../../components/ui';
import { DocumentList, WorkflowStepper } from '../../components/data-display';
import { ConfirmationDialog, FileUploader, InlineAlert } from '../../components/feedback';
import { AiJobPanel } from '../ai/AiJobPanel';
import type {
  EnvelopeMode,
  EvaluationCriterion,
  Requirement,
  StoredFile,
  Tender,
} from '../../types/domain';

const WIZARD_STEPS = [
  'Basic Info',
  'Scope',
  'Eligibility',
  'Evaluation Criteria',
  'Bidding Mode',
  'Documents',
  'Deadlines',
  'Review & Publish',
];

export function TenderWizardPage() {
  const { id } = useParams();
  const isEditing = Boolean(id);

  const { data: existingTender, isLoading } = useQuery({
    queryKey: ['wizard-tender', id],
    queryFn: () => apiClient.getTender(id!),
    enabled: isEditing,
  });

  if (isEditing && isLoading) {
    return null;
  }

  return (
    <TenderWizardForm
      key={existingTender ? `${existingTender.id}-v${existingTender.currentVersion}` : 'new-tender'}
      existingTender={existingTender}
    />
  );
}

function TenderWizardForm({ existingTender }: { existingTender?: Tender }) {
  const isEditing = Boolean(existingTender);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { notify } = useAuth();
  const initialVersion = existingTender?.versions[0];
  const [initialNow] = useState(() => Date.now());

  const [step, setStep] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [savedTenderId, setSavedTenderId] = useState<string | null>(existingTender?.id ?? null);
  const [activeAiJobId, setActiveAiJobId] = useState<string | null>(null);

  const [title, setTitle] = useState(existingTender?.title ?? '');
  const [category, setCategory] = useState(existingTender?.category ?? 'Clean Energy & Fleet');
  const [estimatedValue, setEstimatedValue] = useState(
    existingTender?.estimatedValue ?? '1500000.00',
  );
  const [currency, setCurrency] = useState(existingTender?.currency ?? 'INR');
  const [scopeSummary, setScopeSummary] = useState(initialVersion?.scopeSummary ?? '');
  const [envelopeMode, setEnvelopeMode] = useState<EnvelopeMode>(
    existingTender?.envelopeMode ?? 'TWO_ENVELOPE',
  );
  const [awardMethod, setAwardMethod] = useState<'L1' | 'QCBS' | 'HIGHEST_TECH'>(
    existingTender?.awardMethod ?? 'QCBS',
  );
  const [technicalWeight, setTechnicalWeight] = useState(initialVersion?.technicalWeight ?? '70');
  const [financialWeight, setFinancialWeight] = useState(initialVersion?.financialWeight ?? '30');

  const [clarificationDeadlineUtc, setClarificationDeadlineUtc] = useState(
    existingTender?.clarificationDeadlineUtc ?? new Date(initialNow + 4 * 86_400_000).toISOString(),
  );
  const [submissionDeadlineUtc, setSubmissionDeadlineUtc] = useState(
    existingTender?.submissionDeadlineUtc ?? new Date(initialNow + 12 * 86_400_000).toISOString(),
  );
  const [openingScheduledUtc, setOpeningScheduledUtc] = useState(
    existingTender?.openingScheduledUtc ?? new Date(initialNow + 13 * 86_400_000).toISOString(),
  );

  const [requirements, setRequirements] = useState<Requirement[]>(
    initialVersion?.requirements ?? [
      {
        id: 'req-new-1',
        code: 'ELIG-01',
        category: 'CERTIFICATION',
        title: 'Valid ISO/IEC 27001 or Industry Quality Certification',
        mandatory: true,
        confirmationStatus: 'HUMAN_CONFIRMED',
      },
    ],
  );

  const [criteria, setCriteria] = useState<EvaluationCriterion[]>(
    initialVersion?.criteria ?? [
      {
        id: 'crit-new-1',
        code: 'TECH-01',
        category: 'TECHNICAL',
        title: 'Technical Solution & Architecture',
        weight: '60',
        maxScore: '100',
      },
      {
        id: 'crit-new-2',
        code: 'TECH-02',
        category: 'TECHNICAL',
        title: 'Implementation Plan & Past Experience',
        weight: '40',
        maxScore: '100',
      },
    ],
  );

  const [documentIds, setDocumentIds] = useState<string[]>(
    initialVersion?.documentIds ?? (isHttpApiMode() ? [] : ['file-rfp-104-v2']),
  );

  // Poll nonterminal documents attached to wizard
  const { data: attachedFiles = [] } = useQuery({
    queryKey: ['wizard-files', documentIds],
    queryFn: () => apiClient.listDocumentsByIds(documentIds),
    enabled: documentIds.length > 0,
    refetchInterval: (q) => {
      const files = q.state.data ?? [];
      return files.some((f) => ['PENDING_UPLOAD', 'UPLOADED', 'SCANNING'].includes(f.status))
        ? 450
        : false;
    },
  });

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const weightValidation = validateCriteriaWeights(criteria.map((c) => Number(c.weight || '0')));
  const hasUnreviewedAi = requirements.some((r) => r.confirmationStatus === 'DRAFT_AI');
  const hasScanningFiles = attachedFiles.some((f: StoredFile) => f.status !== 'AVAILABLE');

  const saveDraftMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        title: title.trim() || 'Untitled Draft Tender',
        category,
        envelopeMode,
        awardMethod,
        estimatedValue: estimatedValue || undefined,
        currency,
        scopeSummary: scopeSummary.trim() || 'Scope details pending.',
        clarificationDeadlineUtc,
        submissionDeadlineUtc,
        openingScheduledUtc,
        technicalWeight,
        financialWeight,
        requirements,
        criteria,
        documentIds,
      };
      if (savedTenderId) {
        return apiClient.updateTenderDraft(savedTenderId, payload);
      }
      return apiClient.createTenderDraft(payload);
    },
    onSuccess: (tender) => {
      setSavedTenderId(tender.id);
      setDirty(false);
      notify(`Draft saved (${tender.referenceCode}).`, 'success');
      void queryClient.invalidateQueries({ queryKey: ['buyer-tenders'] });
    },
    onError: (err) => {
      notify(err instanceof Error ? err.message : 'Unable to save draft', 'error');
    },
  });

  const publishMutation = useMutation({
    mutationFn: async () => {
      const saved = await saveDraftMutation.mutateAsync();
      return apiClient.publishTender(saved.id);
    },
    onSuccess: (published) => {
      setPublishOpen(false);
      setDirty(false);
      notify(`Published ${published.referenceCode} (v1) to Public Catalog!`, 'success');
      void queryClient.invalidateQueries({ queryKey: ['buyer-tenders'] });
      void queryClient.invalidateQueries({ queryKey: ['public-catalog'] });
      navigate('/buyer/dashboard');
    },
    onError: (err) => {
      setPublishOpen(false);
      notify(err instanceof Error ? err.message : 'Publish validation failed', 'error');
    },
  });

  const handleUploadFile = async (file: File) => {
    setUploadErr(null);
    const check = validateUploadFileMetadata(file);
    if (!check.valid) {
      setUploadErr(check.error ?? 'Invalid file.');
      return;
    }
    try {
      const mime = file.type || 'application/pdf';
      const created = await apiClient.requestUpload({
        originalFilename: file.name,
        declaredMime: mime,
        byteSize: file.size,
        visibilityScope: 'PUBLIC_TENDER',
      });
      if (created.presignedPutUrl) {
        const putRes = await fetch(created.presignedPutUrl, {
          method: 'PUT',
          headers: { 'Content-Type': mime },
          body: file,
        });
        if (!putRes.ok) {
          throw new Error(`Staging storage upload failed (${putRes.status}).`);
        }
      }
      await apiClient.confirmUpload(created.id);
      setDocumentIds((prev) => [...prev, created.id]);
      setDirty(true);
      notify(`Uploaded "${file.name}" for scan verification.`, 'info');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to upload document.';
      setUploadErr(msg);
      notify(msg, 'error');
    }
  };

  const triggerAiExtract = async () => {
    try {
      const saved = await saveDraftMutation.mutateAsync();
      const job = await apiClient.requestAiJob({
        jobType: 'ELIGIBILITY_EXTRACTION',
        tenderId: saved.id,
        tenderVersionNumber: saved.currentVersion,
        idempotencyKey: `wizard-elig-${saved.id}-${Date.now()}`,
      });
      setActiveAiJobId(job.id);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'AI Extraction unavailable.',
        'info',
      );
    }
  };

  return (
    <PageTransition>
      <div className="stack-md">
        <div className="page-header" style={{ marginBottom: 0 }}>
          <div>
            <div className="row-wrap">
              <h1 className="page-title">
                {isEditing ? 'Edit Tender Draft' : 'Create Tender Wizard'}
              </h1>
              {dirty ? (
                <StatusBadge label="Unsaved changes" tone="warning" />
              ) : (
                <StatusBadge label="Draft Saved" tone="draft" />
              )}
            </div>
            <p className="page-subtitle">
              Complete each step to configure and publish your tender.
            </p>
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
              onClick={() => setPublishOpen(true)}
              disabled={
                !title.trim() || !weightValidation.valid || hasUnreviewedAi || hasScanningFiles
              }
            >
              Review & Publish
            </Button>
          </div>
        </div>

        <WorkflowStepper steps={WIZARD_STEPS} currentIndex={step} onSelectStep={setStep} />

        <div className="card card-padded stack-md">
          {step === 0 ? (
            <div className="stack-md">
              <h2 style={{ fontSize: '1.1rem', fontWeight: 600 }}>1. Basic Information</h2>
              <TextInput
                label="Tender Title"
                required
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setDirty(true);
                }}
                placeholder="e.g. Electric Bus Fleet Depot Charging Infrastructure"
                error={
                  title.length > 0 && title.trim().length < 5
                    ? 'Enter at least 5 characters'
                    : undefined
                }
              />
              <div className="grid-2">
                <Select
                  label="Category"
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value);
                    setDirty(true);
                  }}
                  options={[
                    { value: 'Clean Energy & Fleet', label: 'Clean Energy & Fleet' },
                    { value: 'IT & Cybersecurity', label: 'IT & Cybersecurity' },
                    { value: 'Civil Engineering', label: 'Civil Engineering' },
                  ]}
                />
                <div className="grid-2">
                  <TextInput
                    label="Estimated Value (Decimal)"
                    value={estimatedValue}
                    onChange={(e) => {
                      setEstimatedValue(e.target.value);
                      setDirty(true);
                    }}
                  />
                  <Select
                    label="Currency"
                    value={currency}
                    onChange={(e) => {
                      setCurrency(e.target.value);
                      setDirty(true);
                    }}
                    options={[
                      { value: 'INR', label: 'INR (₹)' },
                      { value: 'USD', label: 'USD ($)' },
                      { value: 'EUR', label: 'EUR (€)' },
                    ]}
                  />
                </div>
              </div>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="stack-md">
              <h2 style={{ fontSize: '1.1rem', fontWeight: 600 }}>2. Scope & Description</h2>
              <Textarea
                label="Scope of Work & Deliverables Summary"
                required
                value={scopeSummary}
                onChange={(e) => {
                  setScopeSummary(e.target.value);
                  setDirty(true);
                }}
                placeholder="Describe technical deliverables, SLA requirements, and contract term..."
              />
            </div>
          ) : null}

          {step === 2 ? (
            <div className="stack-md">
              <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                <h2 style={{ fontSize: '1.1rem', fontWeight: 600 }}>3. Eligibility Requirements</h2>
                <div className="row-wrap">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Sparkles size={14} aria-hidden="true" />}
                    onClick={() => void triggerAiExtract()}
                  >
                    AI Extract Criteria
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setRequirements((prev) => [
                        ...prev,
                        {
                          id: `req-${Date.now()}`,
                          code: `ELIG-0${prev.length + 1}`,
                          category: 'EXPERIENCE',
                          title: 'New Qualification Requirement',
                          mandatory: true,
                          confirmationStatus: 'HUMAN_CONFIRMED',
                        },
                      ]);
                      setDirty(true);
                    }}
                  >
                    + Add Requirement
                  </Button>
                </div>
              </div>

              {activeAiJobId ? (
                <AiJobPanel
                  jobId={activeAiJobId}
                  onRetryJobCreated={(nextId) => setActiveAiJobId(nextId)}
                  onAcceptExtracted={(reqs) => {
                    setRequirements((prev) => [...prev, ...reqs]);
                    setDirty(true);
                  }}
                />
              ) : null}

              {requirements.map((r, idx) => (
                <div
                  key={r.id}
                  style={{
                    padding: '14px 16px',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-surface-subtle)',
                    display: 'grid',
                    gridTemplateColumns: 'auto minmax(0, 1fr) auto',
                    gap: 12,
                    alignItems: 'end',
                  }}
                >
                  <span
                    className="mono"
                    style={{
                      fontWeight: 600,
                      fontSize: '0.8125rem',
                      minHeight: 40,
                      padding: '0 10px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--color-surface)',
                      border: '1px solid var(--color-border)',
                      display: 'inline-flex',
                      alignItems: 'center',
                    }}
                  >
                    {r.code}
                  </span>
                  <TextInput
                    label={`Requirement ${idx + 1}`}
                    value={r.title}
                    onChange={(e) => {
                      const next = [...requirements];
                      next[idx] = {
                        ...r,
                        title: e.target.value,
                        confirmationStatus: 'HUMAN_CONFIRMED',
                      };
                      setRequirements(next);
                      setDirty(true);
                    }}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    style={{ minHeight: 40 }}
                    onClick={() => {
                      setRequirements((prev) => prev.filter((item) => item.id !== r.id));
                      setDirty(true);
                    }}
                  >
                    Remove
                  </Button>
                </div>
              ))}
            </div>
          ) : null}

          {step === 3 ? (
            <div className="stack-md">
              <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                <h2 style={{ fontSize: '1.1rem', fontWeight: 600 }}>
                  4. Evaluation Criteria & Weights
                </h2>
                <StatusBadge
                  label={`Total Weight: ${weightValidation.total}%`}
                  tone={weightValidation.valid ? 'success' : 'error'}
                />
              </div>
              {!weightValidation.valid ? (
                <InlineAlert tone="error" title="Criteria Weights Must Equal 100%">
                  Technical evaluation criteria currently sum to {weightValidation.total}%. Adjust
                  weights to exactly 100.00% before publishing.
                </InlineAlert>
              ) : null}
              {criteria.map((c, idx) => (
                <div key={c.id} className="grid-2" style={{ alignItems: 'end' }}>
                  <TextInput
                    label={`${c.code} Criterion Title`}
                    value={c.title}
                    onChange={(e) => {
                      const next = [...criteria];
                      next[idx] = { ...c, title: e.target.value };
                      setCriteria(next);
                      setDirty(true);
                    }}
                  />
                  <TextInput
                    label="Weight (%)"
                    type="number"
                    value={c.weight}
                    onChange={(e) => {
                      const next = [...criteria];
                      next[idx] = { ...c, weight: e.target.value };
                      setCriteria(next);
                      setDirty(true);
                    }}
                  />
                </div>
              ))}
            </div>
          ) : null}

          {step === 4 ? (
            <div className="stack-md">
              <h2 style={{ fontSize: '1.1rem', fontWeight: 600 }}>
                5. Bidding Mode & Award Method
              </h2>
              <RadioGroup
                legend="Envelope Configuration"
                name="envelopeMode"
                value={envelopeMode}
                onChange={(v) => {
                  setEnvelopeMode(v as EnvelopeMode);
                  setDirty(true);
                }}
                options={[
                  {
                    value: 'TWO_ENVELOPE',
                    label: 'Two-Envelope Sealed Bid (Cover 1 Technical + Cover 2 Financial)',
                    description:
                      'Cover 2 financial quotes remain locked until Cover 1 Technical Qualification finishes.',
                  },
                  {
                    value: 'SINGLE',
                    label: 'Single-Envelope Combined Bid',
                    description:
                      'Combined technical & financial package opened together at Bid Opening.',
                  },
                ]}
              />
              <Select
                label="Award Selection Method"
                value={awardMethod}
                onChange={(e) => {
                  setAwardMethod(e.target.value as 'L1' | 'QCBS' | 'HIGHEST_TECH');
                  setDirty(true);
                }}
                options={[
                  { value: 'QCBS', label: 'QCBS (Weighted Technical + Financial)' },
                  { value: 'L1', label: 'L1 (Lowest Compliant Price)' },
                  { value: 'HIGHEST_TECH', label: 'Highest Technical (Fixed Budget)' },
                ]}
              />
              {awardMethod === 'QCBS' ? (
                <div className="grid-2">
                  <TextInput
                    label="QCBS Technical Split (%)"
                    type="number"
                    value={technicalWeight}
                    onChange={(e) => {
                      const val = Number(e.target.value || '0');
                      setTechnicalWeight(e.target.value);
                      setFinancialWeight(String(Math.max(0, 100 - val)));
                      setDirty(true);
                    }}
                  />
                  <TextInput
                    label="QCBS Financial Split (%)"
                    type="number"
                    value={financialWeight}
                    onChange={(e) => {
                      const val = Number(e.target.value || '0');
                      setFinancialWeight(e.target.value);
                      setTechnicalWeight(String(Math.max(0, 100 - val)));
                      setDirty(true);
                    }}
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {step === 5 ? (
            <div className="stack-md">
              <h2 style={{ fontSize: '1.1rem', fontWeight: 600 }}>
                6. Tender Pack Documents (Private S3)
              </h2>
              <FileUploader
                label="Attach RFP, BOQ, or NIT Tender Document"
                onSelectFile={(f) => void handleUploadFile(f)}
                error={uploadErr ?? undefined}
              />
              <DocumentList
                files={attachedFiles}
                onDownload={async (f) => {
                  const win = !apiClient.isMockMode ? window.open('about:blank', '_blank') : null;
                  if (win) win.opener = null;
                  try {
                    const res = await apiClient.requestDownloadUrl(
                      f.id,
                      savedTenderId ?? undefined,
                    );
                    if (win) {
                      win.location.replace(res.downloadUrl);
                    }
                    notify(`Presigned URL ready for ${f.originalFilename}.`, 'success');
                  } catch (err) {
                    win?.close();
                    notify(err instanceof Error ? err.message : 'Download unavailable.', 'error');
                  }
                }}
                onRetry={async (f) => {
                  if (f.status === 'QUARANTINED' || f.status === 'REJECTED') {
                    notify('Upload a clean replacement file using the uploader above.', 'info');
                    return;
                  }
                  if (apiClient.retryDocumentScan) {
                    await apiClient.retryDocumentScan(f.id);
                    await queryClient.invalidateQueries({ queryKey: ['wizard-files'] });
                    notify(`Re-queued scan for ${f.originalFilename}.`, 'info');
                  }
                }}
                onRemove={(f) => {
                  setDocumentIds((prev) => prev.filter((fid) => fid !== f.id));
                  setDirty(true);
                }}
              />
            </div>
          ) : null}

          {step === 6 ? (
            <div className="stack-md">
              <h2 style={{ fontSize: '1.1rem', fontWeight: 600 }}>
                7. Timeline & Server-Authoritative UTC Deadlines
              </h2>
              <DateTimeField
                label="Clarification Cutoff"
                required
                value={clarificationDeadlineUtc}
                onChange={(v) => {
                  setClarificationDeadlineUtc(v);
                  setDirty(true);
                }}
              />
              <DateTimeField
                label="Submission Deadline"
                required
                value={submissionDeadlineUtc}
                onChange={(v) => {
                  setSubmissionDeadlineUtc(v);
                  setDirty(true);
                }}
              />
              <DateTimeField
                label="Scheduled Bid Opening"
                required
                value={openingScheduledUtc}
                onChange={(v) => {
                  setOpeningScheduledUtc(v);
                  setDirty(true);
                }}
              />
            </div>
          ) : null}

          {step === 7 ? (
            <div className="stack-md">
              <h2 style={{ fontSize: '1.1rem', fontWeight: 600 }}>8. Review & Publish Summary</h2>
              <div className="grid-2">
                <div>
                  <strong>Title:</strong> {title || '—'}
                </div>
                <div>
                  <strong>Mode:</strong> {envelopeMode} ({awardMethod})
                </div>
                <div>
                  <strong>Criteria Total:</strong> {weightValidation.total}%
                </div>
                <div>
                  <strong>Available Documents:</strong>{' '}
                  {attachedFiles.filter((f) => f.status === 'AVAILABLE').length}
                </div>
              </div>
              {hasScanningFiles ? (
                <InlineAlert tone="warning" title="Document scan in progress">
                  Wait until all attached documents complete malware scanning (`AVAILABLE`) before
                  publishing.
                </InlineAlert>
              ) : null}
            </div>
          ) : null}

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              paddingTop: 14,
              borderTop: '1px solid var(--color-border)',
            }}
          >
            <Button
              variant="secondary"
              disabled={step === 0}
              onClick={() => setStep((s) => Math.max(0, s - 1))}
            >
              Previous Step
            </Button>
            {step < WIZARD_STEPS.length - 1 ? (
              <Button onClick={() => setStep((s) => Math.min(WIZARD_STEPS.length - 1, s + 1))}>
                Next Step
              </Button>
            ) : (
              <Button
                onClick={() => setPublishOpen(true)}
                disabled={
                  !title.trim() || !weightValidation.valid || hasUnreviewedAi || hasScanningFiles
                }
              >
                Publish Tender
              </Button>
            )}
          </div>
        </div>

        <ConfirmationDialog
          open={publishOpen}
          title="Confirm Tender Publication"
          description="Publishing snapshots TenderVersion v1 publicly and enables vendor submissions. Subsequent changes require a formal Amendment."
          confirmLabel="Publish Tender v1"
          loading={publishMutation.isPending}
          onCancel={() => setPublishOpen(false)}
          onConfirm={() => publishMutation.mutate()}
        />
      </div>
    </PageTransition>
  );
}
