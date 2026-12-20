import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Sparkles } from 'lucide-react';
import { apiClient } from '../../services/apiClient';
import { useAuth } from '../../app/AuthContext';
import { canTriggerAiProposalComparison } from '../../utilities/permissions';
import { formatCurrencyDecimal, formatDecimalScore } from '../../utilities/formatters';
import { PageTransition } from '../../components/motion/MotionPrimitives';
import { Button, RadioGroup, Select, StatusBadge, TextInput, Textarea } from '../../components/ui';
import { Tabs } from '../../components/navigation';
import { DocumentList } from '../../components/data-display';
import { InlineAlert } from '../../components/feedback';
import { AiJobPanel } from '../ai/AiJobPanel';

export function EvaluationWorkspacePage() {
  const { tenderId = '' } = useParams();
  const queryClient = useQueryClient();
  const { activeMembership, activeRole, notify } = useAuth();
  const [activeTab, setActiveTab] = useState('scoring');
  const [coiChoice, setCoiChoice] = useState<'NO_CONFLICT' | 'DECLARED_CONFLICT'>('NO_CONFLICT');
  const [coiDetails, setCoiDetails] = useState('');
  const [selectedProposalId, setSelectedProposalId] = useState<string>('');
  const [scoreInputs, setScoreInputs] = useState<
    Record<string, { score: string; comment: string }>
  >({});
  const [qualDecisions, setQualDecisions] = useState<
    Record<string, { status: 'TECH_QUALIFIED' | 'TECH_DISQUALIFIED'; rationale: string }>
  >({});
  const [selectedEvaluatorMembershipId, setSelectedEvaluatorMembershipId] = useState<string>('');

  const { data: tender } = useQuery({
    queryKey: ['eval-tender', tenderId],
    queryFn: () => apiClient.getTender(tenderId),
    enabled: Boolean(tenderId),
  });

  const {
    data: evaluation,
    isLoading,
    isError,
    error,
  } = useQuery({
    queryKey: ['evaluation', tenderId, activeMembership?.id],
    queryFn: () => apiClient.getEvaluation(tenderId),
    enabled: Boolean(tenderId && activeMembership),
  });

  const { data: orgMemberships = [] } = useQuery({
    queryKey: ['org-evaluators', activeMembership?.organizationId],
    queryFn: () => apiClient.listMemberships(activeMembership!.organizationId),
    enabled: Boolean(activeMembership && activeRole === 'PROCUREMENT_OFFICER'),
  });

  const { data: aiJobs = [] } = useQuery({
    queryKey: ['tender-ai-jobs', tenderId, activeMembership?.id],
    queryFn: async () => {
      try {
        return await apiClient.listAiJobsForTender(tenderId);
      } catch (err) {
        if ((err as { statusCode?: number })?.statusCode === 501) return [];
        throw err;
      }
    },
    retry: false,
    enabled: Boolean(tenderId && activeMembership),
  });

  const openEnvelopeMutation = useMutation({
    mutationFn: () =>
      tender?.envelopeMode === 'SINGLE'
        ? apiClient.openCombinedEnvelope(tenderId)
        : apiClient.openTechnicalEnvelope(tenderId),
    onSuccess: () => {
      notify('Sealed proposals formally opened for evaluation.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['evaluation', tenderId] });
      void queryClient.invalidateQueries({ queryKey: ['eval-tender', tenderId] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'Opening blocked', 'error'),
  });

  const assignEvaluatorMutation = useMutation({
    mutationFn: (membershipId: string) => apiClient.assignEvaluator(tenderId, membershipId),
    onSuccess: () => {
      notify('Evaluator assigned cleanly.', 'success');
      setSelectedEvaluatorMembershipId('');
      void queryClient.invalidateQueries({ queryKey: ['evaluation', tenderId] });
    },
    onError: (err) =>
      notify(err instanceof Error ? err.message : 'Evaluator assignment failed', 'error'),
  });

  const coiMutation = useMutation({
    mutationFn: () =>
      apiClient.declareCoi(tenderId, {
        decision: coiChoice,
        conflictDetails: coiChoice === 'DECLARED_CONFLICT' ? coiDetails : undefined,
      }),
    onSuccess: () => {
      notify(
        coiChoice === 'NO_CONFLICT'
          ? 'COI Cleared — authorized proposals unlocked.'
          : 'Conflict declared — permanent recusal recorded.',
        coiChoice === 'NO_CONFLICT' ? 'success' : 'warning',
      );
      void queryClient.invalidateQueries({ queryKey: ['evaluation', tenderId] });
      void queryClient.invalidateQueries({ queryKey: ['tender-ai-jobs', tenderId] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'COI submission failed', 'error'),
  });

  const getSavedScoreEntry = (proposalId: string, criterionId: string) => {
    const key = `${proposalId}:${criterionId}`;
    if (scoreInputs[key]) return scoreInputs[key];
    const saved = evaluation?.scores.find(
      (s) =>
        s.proposalId === proposalId &&
        s.criterionId === criterionId &&
        (!myAssignment || s.evaluatorAssignmentId === myAssignment.id),
    );
    return saved
      ? { score: saved.scoreValue, comment: saved.comment }
      : { score: '88.00', comment: 'Verified against submitted documentation.' };
  };

  const submitScoresMutation = useMutation({
    mutationFn: ({ proposalId, submit }: { proposalId: string; submit: boolean }) => {
      const criteria = tender?.versions[0]?.criteria ?? [];
      return apiClient.submitScores(tenderId, proposalId, {
        submit,
        scores: criteria.map((c) => {
          const entry = getSavedScoreEntry(proposalId, c.id);
          return {
            criterionId: c.id,
            scoreValue: entry.score,
            comment: entry.comment,
          };
        }),
      });
    },
    onSuccess: (_res, vars) => {
      notify(vars.submit ? 'Final evaluation scores submitted.' : 'Draft scores saved.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['evaluation', tenderId] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'Score save failed', 'error'),
  });

  const qualifyMutation = useMutation({
    mutationFn: () =>
      apiClient.qualifyTechnicalProposals(
        tenderId,
        (evaluation?.results ?? []).map((r) => ({
          proposalId: r.proposalId,
          techStatus: qualDecisions[r.proposalId]?.status ?? 'TECH_QUALIFIED',
          rationale: qualDecisions[r.proposalId]?.rationale || 'Meets technical threshold.',
        })),
      ),
    onSuccess: () => {
      notify('Technical qualification decisions locked.', 'success');
      void queryClient.invalidateQueries({ queryKey: ['evaluation', tenderId] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'Qualification blocked', 'error'),
  });

  const openFinancialMutation = useMutation({
    mutationFn: () => apiClient.openFinancialEnvelope(tenderId),
    onSuccess: () => {
      notify('Cover 2 Financial envelopes unlocked for qualified proposals!', 'success');
      void queryClient.invalidateQueries({ queryKey: ['evaluation', tenderId] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'Unlock failed', 'error'),
  });

  const requestComparisonAi = useMutation({
    mutationFn: () =>
      apiClient.requestAiJob({
        jobType: 'PROPOSAL_COMPARISON',
        tenderId,
        tenderVersionNumber: tender!.currentVersion,
        idempotencyKey: `comp-${tenderId}-v${tender!.currentVersion}-${Date.now()}`,
      }),
    onSuccess: () => {
      notify('AI Proposal Comparison queued (Cover 2 excluded pre-unlock).', 'info');
      void queryClient.invalidateQueries({ queryKey: ['tender-ai-jobs', tenderId] });
    },
    onError: (err) => notify(err instanceof Error ? err.message : 'AI request blocked', 'error'),
  });

  const myAssignment = evaluation?.assignments.find((a) => a.membershipId === activeMembership?.id);
  const isEvaluator = activeRole === 'EVALUATOR';
  const coiCleared = !isEvaluator || myAssignment?.status === 'COI_CLEARED';
  const proposals = evaluation?.results ?? [];
  const activeProposal =
    proposals.find((p) => p.proposalId === selectedProposalId) ?? proposals[0] ?? null;
  const activeProposalFileIds = [
    ...(activeProposal?.cover1FileIds ?? []),
    ...(activeProposal?.cover2FileIds ?? []),
  ];
  const { data: openedProposalFiles = [] } = useQuery({
    queryKey: ['eval-proposal-files', tenderId, activeProposal?.proposalId, activeProposalFileIds],
    queryFn: () => apiClient.listDocumentsByIds(activeProposalFileIds),
    enabled: Boolean(evaluation) && activeProposalFileIds.length > 0 && coiCleared,
  });

  if (isLoading || !tender) return null;

  if (isError || !evaluation) {
    return (
      <InlineAlert tone="error" title="Evaluation Access Denied">
        {error instanceof Error ? error.message : 'Evaluation could not be loaded.'}
      </InlineAlert>
    );
  }

  const isRecused = isEvaluator && myAssignment?.status === 'RECUSED';
  const isSingleMode = tender.envelopeMode === 'SINGLE';
  const financialUnlocked = isSingleMode ? evaluation.combinedOpened : evaluation.cover2Opened;

  if (isRecused) {
    return (
      <PageTransition>
        <InlineAlert
          tone="error"
          title="403 Forbidden — Permanently Recused Due to Conflict of Interest"
        >
          You declared a conflict of interest for {tender.referenceCode}. Proposal documents,
          scores, and AI comparisons remain permanently locked.
        </InlineAlert>
      </PageTransition>
    );
  }

  if (isEvaluator && myAssignment?.status === 'ASSIGNED') {
    return (
      <PageTransition>
        <div className="card card-padded stack-md" style={{ maxWidth: 720 }}>
          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <h1 className="page-title">Conflict of Interest (COI) Gate — {tender.referenceCode}</h1>
            <StatusBadge label="COI Required" tone="warning" />
          </div>
          <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
            Under procurement governance rules, assigned evaluators must declare whether any
            personal, financial, or advisory relationship exists with participating vendors prior to
            unlocking sealed proposals.
          </p>
          <RadioGroup
            legend="Binding Attestation"
            name="coiChoice"
            value={coiChoice}
            onChange={(v) => setCoiChoice(v as 'NO_CONFLICT' | 'DECLARED_CONFLICT')}
            options={[
              {
                value: 'NO_CONFLICT',
                label: 'No Conflict of Interest',
                description: 'Attest independence and unlock authorized technical proposals.',
              },
              {
                value: 'DECLARED_CONFLICT',
                label: 'Declare Conflict & Recuse Permanently',
                description:
                  'Locks your evaluator seat permanently and alerts the Procurement Officer.',
              },
            ]}
          />
          {coiChoice === 'DECLARED_CONFLICT' ? (
            <Textarea
              label="Disclosure Details"
              required
              value={coiDetails}
              onChange={(e) => setCoiDetails(e.target.value)}
            />
          ) : null}
          <div>
            <Button loading={coiMutation.isPending} onClick={() => coiMutation.mutate()}>
              Submit Binding Declaration
            </Button>
          </div>
        </div>
      </PageTransition>
    );
  }

  const criteria = tender.versions[0]?.criteria ?? [];

  const handleDownloadEvalFile = async (fileId: string) => {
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

  const unassignedEvaluators = orgMemberships.filter(
    (m) =>
      m.role === 'EVALUATOR' &&
      m.status === 'ACTIVE' &&
      !evaluation.assignments.some((a) => a.membershipId === m.id),
  );

  const aiGate = canTriggerAiProposalComparison({
    tenderStatus: tender.status,
    envelopeMode: tender.envelopeMode,
    role: activeRole,
    coiCleared,
    cover1Opened: evaluation.cover1Opened,
    combinedOpened: evaluation.combinedOpened,
  });

  const comparisonJobs = aiJobs.filter((j) => j.jobType === 'PROPOSAL_COMPARISON');

  return (
    <PageTransition>
      <div className="stack-md">
        <div className="page-header" style={{ marginBottom: 0 }}>
          <div>
            <div className="row-wrap">
              <span className="mono" style={{ fontWeight: 700, color: 'var(--color-primary)' }}>
                {tender.referenceCode}
              </span>
              <StatusBadge label="COI Cleared" tone="success" />
              <StatusBadge label={tender.awardMethod} tone="info" />
            </div>
            <h1 className="page-title">{tender.title}</h1>
          </div>
          {activeRole === 'PROCUREMENT_OFFICER' && tender.status === 'EVALUATION' ? (
            <Link to={`/buyer/tenders/${tender.id}/award`} className="t-btn t-btn--primary">
              Proceed to Award Recommendation
            </Link>
          ) : null}
        </div>

        {!financialUnlocked ? (
          <InlineAlert tone="info" title="Cover 2 (Financial Envelope) Sealed & Locked">
            Financial quotes and BOQ spreadsheets remain inaccessible until Cover 1 technical
            evaluation completes, Technical Qualification is locked, and an Officer triggers
            Financial Opening.
          </InlineAlert>
        ) : null}

        {activeRole === 'PROCUREMENT_OFFICER' ? (
          <div className="card card-padded stack-sm">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <div>
                <h2 style={{ fontSize: '0.95rem', fontWeight: 600 }}>
                  Evaluation Committee & Opening Gates
                </h2>
                <div style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}>
                  Assigned Evaluators:{' '}
                  {evaluation.assignments.length === 0
                    ? 'None assigned yet'
                    : evaluation.assignments
                        .map((a) => `${a.evaluatorName} (${a.status})`)
                        .join(', ')}
                </div>
              </div>
              {tender.status === 'SUBMISSION_CLOSED' ? (
                <Button
                  loading={openEnvelopeMutation.isPending}
                  onClick={() => openEnvelopeMutation.mutate()}
                >
                  {isSingleMode ? 'Open Combined Envelopes' : 'Open Cover 1 Technical Envelopes'}
                </Button>
              ) : null}
            </div>
            {unassignedEvaluators.length > 0 ? (
              <div className="row-wrap" style={{ alignItems: 'flex-end' }}>
                <div style={{ minWidth: 260 }}>
                  <Select
                    label="Assign Organization Evaluator"
                    value={selectedEvaluatorMembershipId || unassignedEvaluators[0]?.id || ''}
                    onChange={(e) => setSelectedEvaluatorMembershipId(e.target.value)}
                    options={unassignedEvaluators.map((m) => ({
                      value: m.id,
                      label: `${m.userFullName} (${m.userEmail})`,
                    }))}
                  />
                </div>
                <Button
                  variant="secondary"
                  loading={assignEvaluatorMutation.isPending}
                  onClick={() =>
                    assignEvaluatorMutation.mutate(
                      selectedEvaluatorMembershipId || unassignedEvaluators[0]!.id,
                    )
                  }
                >
                  Assign Evaluator
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

        <Tabs
          tabs={[
            {
              id: 'scoring',
              label: isSingleMode ? 'Combined Scoring' : 'Cover 1 Technical Scoring',
            },
            { id: 'qualification', label: 'Qualification & Cover 2 Unlock' },
            { id: 'comparison', label: 'Side-by-Side Comparison Matrix' },
            { id: 'ai', label: 'AI Proposal Comparison', count: comparisonJobs.length },
          ]}
          activeId={activeTab}
          onChange={setActiveTab}
        />

        {activeTab === 'scoring' && activeProposal ? (
          <div
            className="grid-2"
            style={{ gridTemplateColumns: 'minmax(240px, 1fr) minmax(0, 2fr)' }}
          >
            <div className="card card-padded stack-sm">
              <h2 style={{ fontSize: '1rem', fontWeight: 600 }}>Submitted Proposals</h2>
              {proposals.map((p) => (
                <button
                  key={p.proposalId}
                  type="button"
                  onClick={() => setSelectedProposalId(p.proposalId)}
                  style={{
                    textAlign: 'left',
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-md)',
                    border: `1px solid ${
                      activeProposal.proposalId === p.proposalId
                        ? 'var(--color-accent)'
                        : 'var(--color-border)'
                    }`,
                    background:
                      activeProposal.proposalId === p.proposalId
                        ? 'var(--color-primary-subtle)'
                        : '#FFFFFF',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 600 }}>{p.vendorName ?? p.vendorRef}</div>
                  <div
                    className="mono"
                    style={{ fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}
                  >
                    Tech Score: {formatDecimalScore(p.technicalScore)} / 100.00
                  </div>
                </button>
              ))}
              <InlineAlert tone="info" title="Evaluator Independence">
                Peer evaluators&apos; scores stay hidden until you submit your own evaluation.
              </InlineAlert>
            </div>

            <div className="card card-padded stack-md">
              <h2 style={{ fontSize: '1rem', fontWeight: 600 }}>
                Rubric Scoring — {activeProposal.vendorName ?? activeProposal.vendorRef}
              </h2>
              {openedProposalFiles.length > 0 ? (
                <div className="stack-sm">
                  <div style={{ fontSize: '0.8125rem', fontWeight: 600 }}>
                    Authorized Opened Envelope Documents
                  </div>
                  <DocumentList
                    files={openedProposalFiles}
                    onDownload={(f) => void handleDownloadEvalFile(f.id)}
                  />
                </div>
              ) : null}
              {criteria.map((c) => {
                const key = `${activeProposal.proposalId}:${c.id}`;
                const val = getSavedScoreEntry(activeProposal.proposalId, c.id);
                return (
                  <div
                    key={c.id}
                    className="card card-padded stack-sm"
                    style={{ background: '#F8FAFC' }}
                  >
                    <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                      <span style={{ fontWeight: 600 }}>
                        {c.code}: {c.title}
                      </span>
                      <span className="mono" style={{ fontSize: '0.75rem' }}>
                        Weight {c.weight}% • Max {c.maxScore}
                      </span>
                    </div>
                    <div className="grid-2">
                      <TextInput
                        label="Score (Decimal)"
                        type="number"
                        step="0.01"
                        min="0"
                        max={c.maxScore}
                        value={val.score}
                        onChange={(e) =>
                          setScoreInputs((prev) => ({
                            ...prev,
                            [key]: { ...val, score: e.target.value },
                          }))
                        }
                      />
                      <TextInput
                        label="Evaluator Rationale Comment"
                        value={val.comment}
                        onChange={(e) =>
                          setScoreInputs((prev) => ({
                            ...prev,
                            [key]: { ...val, comment: e.target.value },
                          }))
                        }
                        placeholder="Evidence citation & remarks..."
                      />
                    </div>
                  </div>
                );
              })}
              <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
                <Button
                  variant="secondary"
                  loading={submitScoresMutation.isPending}
                  onClick={() =>
                    submitScoresMutation.mutate({
                      proposalId: activeProposal.proposalId,
                      submit: false,
                    })
                  }
                >
                  Save Draft Scores
                </Button>
                <Button
                  loading={submitScoresMutation.isPending}
                  onClick={() =>
                    submitScoresMutation.mutate({
                      proposalId: activeProposal.proposalId,
                      submit: true,
                    })
                  }
                >
                  Submit Final Scores
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        {activeTab === 'qualification' ? (
          <div className="card card-padded stack-md">
            <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>
              Technical Qualification Gate & Cover 2 Financial Unlock
            </h2>
            <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
              Active non-recused evaluators must submit scores before qualification locks.
              Disqualified vendors&apos; Cover 2 envelopes remain permanently sealed.
            </p>
            <div className="t-table-wrap">
              <table className="t-table">
                <thead>
                  <tr>
                    <th scope="col">Vendor</th>
                    <th scope="col">Technical Score</th>
                    <th scope="col">Qualification</th>
                    <th scope="col">Rationale</th>
                    <th scope="col">Financial Quote</th>
                  </tr>
                </thead>
                <tbody>
                  {proposals.map((r) => {
                    const dec = qualDecisions[r.proposalId] ?? {
                      status:
                        r.techStatus === 'TECH_DISQUALIFIED'
                          ? 'TECH_DISQUALIFIED'
                          : 'TECH_QUALIFIED',
                      rationale: r.qualificationRationale ?? 'Meets minimum technical threshold.',
                    };
                    return (
                      <tr key={r.proposalId}>
                        <td style={{ fontWeight: 600 }}>{r.vendorName ?? r.vendorRef}</td>
                        <td className="mono">{formatDecimalScore(r.technicalScore)} / 100.00</td>
                        <td>
                          <Select
                            label="Qualification decision"
                            value={dec.status}
                            disabled={evaluation.techQualificationLocked}
                            onChange={(e) =>
                              setQualDecisions((p) => ({
                                ...p,
                                [r.proposalId]: {
                                  ...dec,
                                  status: e.target.value as 'TECH_QUALIFIED' | 'TECH_DISQUALIFIED',
                                },
                              }))
                            }
                            options={[
                              { value: 'TECH_QUALIFIED', label: 'TECH_QUALIFIED' },
                              { value: 'TECH_DISQUALIFIED', label: 'TECH_DISQUALIFIED' },
                            ]}
                          />
                        </td>
                        <td>
                          <TextInput
                            label="Rationale"
                            disabled={evaluation.techQualificationLocked}
                            value={dec.rationale}
                            onChange={(e) =>
                              setQualDecisions((p) => ({
                                ...p,
                                [r.proposalId]: { ...dec, rationale: e.target.value },
                              }))
                            }
                          />
                        </td>
                        <td className="mono">
                          {financialUnlocked && r.techStatus === 'TECH_QUALIFIED' ? (
                            formatCurrencyDecimal(r.financialTotal, tender.currency)
                          ) : (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Lock size={13} aria-hidden="true" /> Sealed
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {activeRole === 'PROCUREMENT_OFFICER' ? (
              <div className="row-wrap">
                {!evaluation.techQualificationLocked ? (
                  <Button
                    loading={qualifyMutation.isPending}
                    onClick={() => qualifyMutation.mutate()}
                  >
                    Lock Technical Qualification
                  </Button>
                ) : null}
                {!isSingleMode && evaluation.techQualificationLocked && !evaluation.cover2Opened ? (
                  <Button
                    loading={openFinancialMutation.isPending}
                    onClick={() => openFinancialMutation.mutate()}
                  >
                    Open Cover 2 Financial Envelopes
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {activeTab === 'comparison' ? (
          <div className="card card-padded stack-md">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>
                Side-by-Side Proposal Comparison ({tender.awardMethod})
              </h2>
              <StatusBadge
                label={financialUnlocked ? 'Financials Unlocked' : 'Cover 2 Locked'}
                tone={financialUnlocked ? 'success' : 'locked'}
              />
            </div>
            <div className="t-table-wrap" tabIndex={0}>
              <table className="t-table">
                <thead>
                  <tr>
                    <th scope="col">Metric / Criterion</th>
                    {proposals.map((p) => (
                      <th key={p.proposalId} scope="col">
                        {p.vendorName ?? p.vendorRef}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Technical Status</th>
                    {proposals.map((p) => (
                      <td key={p.proposalId}>
                        <StatusBadge
                          label={p.techStatus}
                          tone={
                            p.techStatus === 'TECH_QUALIFIED'
                              ? 'success'
                              : p.techStatus === 'TECH_DISQUALIFIED'
                                ? 'error'
                                : 'info'
                          }
                        />
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row">Raw Technical Score (S_T)</th>
                    {proposals.map((p) => (
                      <td key={p.proposalId} className="mono">
                        {formatDecimalScore(p.technicalScore)} / 100.00
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row">Financial Quote</th>
                    {proposals.map((p) => (
                      <td key={p.proposalId} className="mono">
                        {financialUnlocked && p.techStatus !== 'TECH_DISQUALIFIED'
                          ? formatCurrencyDecimal(p.financialTotal, tender.currency)
                          : 'Locked (Sealed)'}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <th scope="row">Composite Score & Rank</th>
                    {proposals.map((p) => (
                      <td key={p.proposalId} className="mono" style={{ fontWeight: 700 }}>
                        {p.rank
                          ? `${formatDecimalScore(p.compositeScore)} (Rank #${p.rank})`
                          : 'Pending Financial Opening'}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {activeTab === 'ai' ? (
          <div className="stack-md">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <div>
                <h2 style={{ fontSize: '1.05rem', fontWeight: 600 }}>AI Proposal Comparison</h2>
                <p style={{ fontSize: '0.8125rem', color: 'var(--color-text-secondary)' }}>
                  Requires Evaluation status, Bid Opening, and COI clearance. Cover 2 excluded until
                  unlocked.
                </p>
              </div>
              <Button
                icon={<Sparkles size={15} aria-hidden="true" />}
                disabled={!aiGate.allowed}
                loading={requestComparisonAi.isPending}
                onClick={() => requestComparisonAi.mutate()}
              >
                Run AI Comparison
              </Button>
            </div>
            {!aiGate.allowed ? (
              <InlineAlert tone="warning" title="AI Comparison Gate">
                {aiGate.reason}
              </InlineAlert>
            ) : null}
            {comparisonJobs.map((j) => (
              <AiJobPanel key={j.id} jobId={j.id} />
            ))}
          </div>
        ) : null}
      </div>
    </PageTransition>
  );
}
