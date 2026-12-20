import type {
  AiJob,
  AiJobType,
  AuditEvent,
  Award,
  AwardApprovalMode,
  ClarificationItem,
  EnvelopeMode,
  Evaluation,
  EvaluationCriterion,
  FileVisibilityScope,
  Membership,
  MockScenarioMode,
  Notification,
  Organization,
  OrgStatus,
  OrgType,
  PaginatedResponse,
  Proposal,
  Requirement,
  RoleType,
  SessionRecord,
  StoredFile,
  SubmissionReceipt,
  Tender,
  TenderAmendment,
  User,
  VendorProfile,
} from '../../types/domain';

export interface AuthContextPayload {
  accessToken: string;
  user: User;
  memberships: Membership[];
  activeMembership: Membership | null;
}

export interface TenderQueryParams {
  q?: string;
  category?: string;
  buyerOrgId?: string;
  status?: string;
  closingBefore?: string;
  scope?: 'public' | 'org';
  sortBy?: 'submissionDeadline' | 'publishedAt' | 'referenceCode';
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

export interface TenderDraftInput {
  title: string;
  category: string;
  envelopeMode: EnvelopeMode;
  awardMethod: 'L1' | 'QCBS' | 'HIGHEST_TECH';
  estimatedValue?: string;
  currency: string;
  scopeSummary: string;
  clarificationDeadlineUtc: string;
  submissionDeadlineUtc: string;
  openingScheduledUtc: string;
  technicalWeight: string;
  financialWeight: string;
  requirements: Requirement[];
  criteria: EvaluationCriterion[];
  documentIds: string[];
}

export interface TenderlyApiClient {
  readonly isMockMode: boolean;

  // Auth & Sessions
  login(input: { email: string; password: string; totpCode?: string }): Promise<AuthContextPayload>;
  refresh(input: { activeMembershipId?: string }): Promise<AuthContextPayload>;
  logout(): Promise<void>;
  getMe(): Promise<AuthContextPayload>;
  getSessions(): Promise<SessionRecord[]>;
  revokeSession(sessionId: string): Promise<void>;
  requestPasswordReset?(email: string): Promise<{ message: string }>;

  // Organizations & Memberships
  registerOrganization(input: {
    name: string;
    orgType: OrgType;
    registrationNumber: string;
    countryCode: string;
    adminEmail: string;
    adminFullName: string;
  }): Promise<{ organization: Organization; message: string }>;
  listOrganizations(params?: {
    status?: string;
    q?: string;
  }): Promise<PaginatedResponse<Organization>>;
  listPublicBuyers?(): Promise<Array<{ id: string; name: string }>>;
  updateOrganizationStatus(
    orgId: string,
    status: OrgStatus,
    reason?: string,
  ): Promise<Organization>;
  updateOrganizationSettings(
    orgId: string,
    settings: { awardApprovalMode?: AwardApprovalMode; amendmentExtensionHours?: number },
  ): Promise<Organization>;
  listMemberships(orgId: string): Promise<Membership[]>;
  inviteMember(
    orgId: string,
    input: { email: string; fullName: string; role: RoleType },
  ): Promise<Membership>;
  updateMemberRole(orgId: string, membershipId: string, role: RoleType): Promise<Membership>;
  deactivateMember(orgId: string, membershipId: string): Promise<void>;

  // Vendor Profile & Vault
  getVendorProfile(): Promise<{ profile: VendorProfile; vaultFiles: StoredFile[] }>;
  updateVendorProfile(input: Partial<VendorProfile>): Promise<VendorProfile>;

  // Tenders & Clarifications
  listTenders(params?: TenderQueryParams): Promise<PaginatedResponse<Tender>>;
  getTender(tenderId: string): Promise<Tender>;
  createTenderDraft(input: TenderDraftInput): Promise<Tender>;
  updateTenderDraft(tenderId: string, input: Partial<TenderDraftInput>): Promise<Tender>;
  publishTender(tenderId: string): Promise<Tender>;
  amendTender(
    tenderId: string,
    input: {
      expectedVersion: number;
      amendmentType: 'SUBSTANTIVE' | 'DEADLINE_ONLY';
      summary: string;
      reason: string;
      scopeSummary?: string;
      submissionDeadlineUtc: string;
      openingScheduledUtc: string;
    },
  ): Promise<{ tender: Tender; amendment: TenderAmendment }>;
  closeSubmissions(tenderId: string): Promise<Tender>;
  cancelTender(tenderId: string, reason: string): Promise<Tender>;
  listClarifications(tenderId: string): Promise<ClarificationItem[]>;
  submitClarification(tenderId: string, questionText: string): Promise<ClarificationItem>;
  answerClarification(
    tenderId: string,
    questionId: string,
    answerText: string,
  ): Promise<ClarificationItem>;

  // Documents (Private S3 flow)
  requestUpload(input: {
    originalFilename: string;
    declaredMime: string;
    byteSize: number;
    visibilityScope: FileVisibilityScope;
  }): Promise<StoredFile & { presignedPutUrl?: string }>;
  confirmUpload(fileId: string): Promise<StoredFile>;
  retryDocumentScan?(fileId: string): Promise<StoredFile>;
  getDocumentStatus(fileId: string): Promise<StoredFile>;
  listDocumentsByIds(fileIds: string[]): Promise<StoredFile[]>;
  requestDownloadUrl(
    fileId: string,
    tenderId?: string,
  ): Promise<{ downloadUrl: string; expiresInSeconds: number }>;

  // Proposals & Opening
  getMyProposal(tenderId: string): Promise<Proposal | null>;
  listVendorProposals(): Promise<Array<{ tender: Tender; proposal: Proposal }>>;
  createProposalDraft(tenderId: string, acknowledgedTenderVersion: number): Promise<Proposal>;
  updateProposalDraft(
    tenderId: string,
    proposalId: string,
    input: {
      acknowledgedTenderVersion: number;
      cover1FileIds: string[];
      cover2FileIds: string[];
      technicalNarrative?: string;
      financialTotal?: string;
      currency?: string;
      lockVersion: number;
    },
  ): Promise<Proposal>;
  submitProposal(
    tenderId: string,
    proposalId: string,
    input: { acknowledgedTenderVersion: number; idempotencyKey: string },
  ): Promise<{ proposal: Proposal; receipt: SubmissionReceipt }>;
  withdrawProposal(tenderId: string, proposalId: string, reason?: string): Promise<Proposal>;
  getSubmissionReceipt(tenderId: string, proposalId: string): Promise<SubmissionReceipt>;
  openCombinedEnvelope(tenderId: string): Promise<Evaluation>;
  openTechnicalEnvelope(tenderId: string): Promise<Evaluation>;
  qualifyTechnicalProposals(
    tenderId: string,
    decisions: Array<{
      proposalId: string;
      techStatus: 'TECH_QUALIFIED' | 'TECH_DISQUALIFIED';
      rationale: string;
    }>,
  ): Promise<Evaluation>;
  openFinancialEnvelope(tenderId: string): Promise<Evaluation>;

  // Evaluations & Awards
  getEvaluation(tenderId: string): Promise<Evaluation>;
  assignEvaluator(tenderId: string, membershipId: string): Promise<Evaluation>;
  declareCoi(
    tenderId: string,
    input: { decision: 'NO_CONFLICT' | 'DECLARED_CONFLICT'; conflictDetails?: string },
  ): Promise<Evaluation>;
  submitScores(
    tenderId: string,
    proposalId: string,
    input: {
      submit: boolean;
      scores: Array<{ criterionId: string; scoreValue: string; comment: string }>;
    },
  ): Promise<Evaluation>;
  getAward(tenderId: string): Promise<Award | null>;
  recommendAward(
    tenderId: string,
    input: {
      winningProposalId: string;
      awardAmount: string;
      currency: string;
      rationale: string;
      overrideJustification?: string;
    },
  ): Promise<Award>;
  approveAward(
    tenderId: string,
    awardId: string,
    decision: 'APPROVED' | 'REJECTED',
    remarks?: string,
  ): Promise<Award>;
  publishAward(tenderId: string, awardId: string, publicSummary: string): Promise<Award>;
  revokeAward(tenderId: string, awardId: string, reason: string): Promise<Award>;

  // AI, Notifications, Audit, Telemetry
  listAiJobsForTender(tenderId: string): Promise<AiJob[]>;
  requestAiJob(input: {
    jobType: AiJobType;
    tenderId: string;
    tenderVersionNumber: number;
    idempotencyKey: string;
  }): Promise<AiJob>;
  getAiJob(jobId: string): Promise<AiJob>;
  reviewAiJob(jobId: string, status: 'APPROVED' | 'OVERRIDDEN', notes?: string): Promise<AiJob>;
  getAdminAiTelemetry(): Promise<{
    totals: { jobCount: number; tokenInput: number; tokenOutput: number; estimatedCostUsd: string };
    jobs: Array<Omit<AiJob, 'result'>>;
  }>;
  getHealthReady(): Promise<{ db: string; s3: string; outboxLagSec: number; activeOrgs: number }>;
  listNotifications(): Promise<Notification[]>;
  markNotificationRead(id: string): Promise<Notification>;
  listAuditEvents(params?: { tenderId?: string; action?: string }): Promise<AuditEvent[]>;

  // Dev-only scenario controls
  setDevScenario?(mode: MockScenarioMode): void;
  getDevScenario?(): MockScenarioMode;
}
