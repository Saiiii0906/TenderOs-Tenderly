export type OrgType = 'BUYER' | 'VENDOR';
export type OrgStatus = 'PENDING_VERIFICATION' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED';
export type RoleType =
  'PLATFORM_ADMIN' | 'ORG_ADMIN' | 'PROCUREMENT_OFFICER' | 'EVALUATOR' | 'VENDOR';
export type AwardApprovalMode = 'SINGLE_OFFICER' | 'DUAL_APPROVAL';

export type TenderStatus =
  'DRAFT' | 'PUBLISHED' | 'SUBMISSION_CLOSED' | 'EVALUATION' | 'AWARDED' | 'CANCELLED';

export type EnvelopeMode = 'SINGLE' | 'TWO_ENVELOPE';
export type AwardMethod = 'L1' | 'QCBS' | 'HIGHEST_TECH';

export type ProposalStatus =
  'DRAFT' | 'SUBMITTED' | 'WITHDRAWN' | 'UNDER_EVALUATION' | 'SELECTED' | 'UNSUCCESSFUL';

export type EnvelopeType = 'COMBINED' | 'COVER_1_TECHNICAL' | 'COVER_2_FINANCIAL';
export type SealState =
  'SEALED' | 'OPENED_COMBINED' | 'OPENED_TECHNICAL' | 'LOCKED_DISQUALIFIED' | 'OPENED_FINANCIAL';

export type FileStatus =
  'PENDING_UPLOAD' | 'UPLOADED' | 'SCANNING' | 'AVAILABLE' | 'QUARANTINED' | 'REJECTED';

export type FileVisibilityScope =
  | 'PUBLIC_TENDER'
  | 'PRIVATE_TENDER_DRAFT'
  | 'VENDOR_VAULT'
  | 'PROPOSAL_COVER_1'
  | 'PROPOSAL_COVER_2';

export type AwardStatus = 'RECOMMENDED' | 'APPROVED' | 'PUBLISHED' | 'REVOKED';

export type AiJobType = 'TENDER_SUMMARY' | 'ELIGIBILITY_EXTRACTION' | 'PROPOSAL_COMPARISON';
export type AiJobStatus = 'QUEUED' | 'PROCESSING' | 'NEEDS_REVIEW' | 'COMPLETED' | 'FAILED';

export interface User {
  id: string;
  email: string;
  fullName: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  mfaEnabled: boolean;
  lastLoginAt: string;
}

export interface Organization {
  id: string;
  name: string;
  orgType: OrgType;
  status: OrgStatus;
  registrationNumber: string;
  countryCode: string;
  awardApprovalMode: AwardApprovalMode;
  amendmentExtensionHours: number;
  createdAt: string;
  verifiedAt?: string;
}

export interface Membership {
  id: string;
  userId: string;
  userEmail: string;
  userFullName: string;
  organizationId: string;
  organizationName: string;
  orgType: OrgType;
  role: RoleType;
  status: 'INVITED' | 'ACTIVE' | 'DEACTIVATED';
  lastActiveAt: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  activeOrgId: string | null;
  deviceLabel: string;
  ipMasked: string;
  createdAt: string;
  expiresAt: string;
  current: boolean;
}

export interface StoredFile {
  id: string;
  organizationId: string;
  originalFilename: string;
  declaredMime: string;
  byteSize: number;
  status: FileStatus;
  visibilityScope: FileVisibilityScope;
  sha256Checksum?: string;
  s3VersionId?: string;
  expiresAt?: string;
  rejectionReason?: string;
  createdAt: string;
}

export interface Requirement {
  id: string;
  code: string;
  category: 'LEGAL' | 'FINANCIAL' | 'EXPERIENCE' | 'CERTIFICATION' | 'COMMERCIAL';
  title: string;
  mandatory: boolean;
  thresholdText?: string;
  requiredEvidence?: string;
  confirmationStatus: 'HUMAN_CONFIRMED' | 'DRAFT_AI' | 'DISMISSED';
  sourceAiJobId?: string;
}

export interface EvaluationCriterion {
  id: string;
  code: string;
  category: 'TECHNICAL' | 'FINANCIAL';
  title: string;
  weight: string;
  maxScore: string;
}

export interface TenderVersion {
  id: string;
  tenderId: string;
  versionNumber: number;
  title: string;
  scopeSummary: string;
  clarificationDeadlineUtc: string;
  submissionDeadlineUtc: string;
  openingScheduledUtc: string;
  technicalWeight: string;
  financialWeight: string;
  requirements: Requirement[];
  criteria: EvaluationCriterion[];
  documentIds: string[];
  createdAt: string;
}

export interface TenderAmendment {
  id: string;
  tenderId: string;
  fromVersion: number;
  toVersion: number;
  amendmentType: 'SUBSTANTIVE' | 'DEADLINE_ONLY';
  summary: string;
  reason: string;
  oldSubmissionDeadlineUtc: string;
  newSubmissionDeadlineUtc: string;
  extensionApplied: boolean;
  createdAt: string;
}

export interface ClarificationItem {
  id: string;
  tenderId: string;
  anonymizedLabel: string;
  questionText: string;
  status: 'PENDING' | 'ANSWERED' | 'DISMISSED';
  submittedAt: string;
  answerText?: string;
  publishedAt?: string;
}

export interface Tender {
  id: string;
  referenceCode: string;
  buyerOrgId: string;
  buyerOrgName: string;
  title: string;
  category: string;
  status: TenderStatus;
  envelopeMode: EnvelopeMode;
  awardMethod: AwardMethod;
  currentVersion: number;
  estimatedValue?: string;
  currency: string;
  publishedAt?: string;
  clarificationDeadlineUtc: string;
  submissionDeadlineUtc: string;
  openingScheduledUtc: string;
  cancellationReason?: string;
  submittedCount?: number;
  versions: TenderVersion[];
  amendments: TenderAmendment[];
  clarifications: ClarificationItem[];
}

export interface ProposalEnvelope {
  id: string;
  proposalVersionId: string;
  envelopeType: EnvelopeType;
  sealState: SealState;
  fileIds: string[];
  technicalNarrative?: string;
  financialTotal?: string;
  currency?: string;
  openedAt?: string;
}

export interface SubmissionReceipt {
  id: string;
  proposalVersionId: string;
  tenderId: string;
  tenderReference: string;
  vendorOrgId: string;
  receiptCode: string;
  bundleSha256: string;
  tenderVersion: number;
  submittedAtUtc: string;
}

export interface ProposalVersion {
  id: string;
  proposalId: string;
  tenderVersionNumber: number;
  versionNumber: number;
  isImmutable: boolean;
  idempotencyKey?: string;
  submittedAtUtc?: string;
  envelopes: ProposalEnvelope[];
}

export interface Proposal {
  id: string;
  tenderId: string;
  vendorOrgId: string;
  vendorOrgName?: string;
  attemptNumber: number;
  status: ProposalStatus;
  acknowledgedTenderVersion: number;
  lockVersion: number;
  withdrawnAt?: string;
  withdrawalReason?: string;
  activeVersion: ProposalVersion;
  receipt?: SubmissionReceipt;
}

export interface EvaluatorAssignment {
  id: string;
  tenderId: string;
  membershipId: string;
  evaluatorName: string;
  status: 'ASSIGNED' | 'COI_CLEARED' | 'RECUSED';
  coiDecision?: 'NO_CONFLICT' | 'DECLARED_CONFLICT';
  conflictDetails?: string;
  declaredAtUtc?: string;
}

export interface EvaluationScoreEntry {
  proposalId: string;
  evaluatorAssignmentId: string;
  criterionId: string;
  scoreValue: string;
  comment: string;
  status: 'DRAFT' | 'SUBMITTED';
}

export interface EvaluationResult {
  proposalId: string;
  vendorRef: string;
  vendorName?: string;
  techStatus: 'PENDING' | 'TECH_QUALIFIED' | 'TECH_DISQUALIFIED';
  qualificationRationale?: string;
  technicalScore: string;
  financialScore: string;
  compositeScore: string;
  financialTotal?: string;
  rank?: number;
  cover1FileIds?: string[];
  cover2FileIds?: string[];
}

export interface Evaluation {
  tenderId: string;
  assignments: EvaluatorAssignment[];
  cover1Opened: boolean;
  cover2Opened: boolean;
  combinedOpened: boolean;
  techQualificationLocked: boolean;
  scores: EvaluationScoreEntry[];
  results: EvaluationResult[];
}

export interface AwardApproval {
  id: string;
  stepNumber: number;
  approverUserId: string;
  approverName: string;
  approverRole: RoleType;
  decision: 'APPROVED' | 'REJECTED';
  remarks?: string;
  decidedAtUtc: string;
}

export interface AwardPublication {
  id: string;
  winningVendorName: string;
  awardAmount: string;
  currency: string;
  awardDateUtc: string;
  publicSummary: string;
  publishedAtUtc: string;
}

export interface Award {
  id: string;
  tenderId: string;
  winningProposalId: string;
  winningVendorName: string;
  recommendedByUserId: string;
  recommendedByName: string;
  status: AwardStatus;
  approvalMode: AwardApprovalMode;
  awardAmount: string;
  currency: string;
  rationale: string;
  overrideJustification?: string;
  revocationReason?: string;
  approvals: AwardApproval[];
  publication?: AwardPublication;
}

export interface Notification {
  id: string;
  recipientUserId: string;
  eventType: string;
  title: string;
  body: string;
  linkPath?: string;
  readAt?: string;
  createdAt: string;
}

export interface AuditEvent {
  id: string;
  timestampUtc: string;
  actorUserId: string;
  actorName: string;
  actorRole: RoleType | 'SYSTEM';
  organizationId?: string;
  action: string;
  resourceType: string;
  resourceId: string;
  requestId: string;
  summary: string;
}

export interface AiEvidence {
  id: string;
  storedFileId: string;
  fileName: string;
  documentVersion: number;
  pageNumber: number;
  sectionHeading: string;
  excerptText: string;
  evidenceStatus: 'FOUND' | 'PARTIAL' | 'MISSING_EVIDENCE' | 'CONFLICT';
}

export interface AiSummaryPayload {
  executiveOverview: string;
  scopeHighlights: string[];
  keyDeadlines: Array<{ label: string; value: string }>;
  ambiguities: string[];
}

export interface AiComparisonRow {
  criterionId: string;
  criterionTitle: string;
  vendorReference: string;
  evidenceStatus: 'FOUND' | 'PARTIAL' | 'MISSING_EVIDENCE' | 'CONFLICT';
  uncertaintyStatus: 'LOW' | 'MEDIUM' | 'HIGH';
  observation: string;
  missingEvidenceNote?: string;
  evidence?: AiEvidence;
}

export interface AiResult {
  id: string;
  reviewStatus: 'PENDING_REVIEW' | 'APPROVED' | 'OVERRIDDEN';
  reviewedByName?: string;
  reviewNotes?: string;
  reviewedAt?: string;
  summaryPayload?: AiSummaryPayload;
  extractedRequirements?: Array<
    Requirement & {
      documentVersion: number;
      pageNumber: number;
      sectionHeading: string;
      evidenceExcerpt: string;
      uncertaintyStatus: 'CERTAIN' | 'AMBIGUOUS' | 'INCOMPLETE';
    }
  >;
  comparisonRows?: AiComparisonRow[];
  evidences: AiEvidence[];
}

export interface AiJob {
  id: string;
  organizationId: string;
  organizationName: string;
  tenderId: string;
  tenderReference: string;
  tenderVersionNumber: number;
  jobType: AiJobType;
  status: AiJobStatus;
  modelName: string;
  promptVersion: string;
  tokenInput: number;
  tokenOutput: number;
  estimatedCostUsd: string;
  errorCode?: string;
  errorMessage?: string;
  createdAt: string;
  completedAt?: string;
  result?: AiResult;
}

export interface VendorProfile {
  organizationId: string;
  categories: string[];
  summary: string;
  annualTurnover: string;
  currency: string;
  contactEmail: string;
  contactPhone: string;
  complianceVerified: boolean;
}

export interface ApiErrorPayload {
  statusCode: number;
  errorCode: string;
  message: string;
  requestId: string;
  timestamp: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export type MockScenarioMode =
  | 'SUCCESS'
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'SERVER_ERROR'
  | 'NETWORK_FAILURE'
  | 'SLOW_RESPONSE';
