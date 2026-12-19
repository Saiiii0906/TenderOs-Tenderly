import type {
  AwardApprovalMode,
  EnvelopeMode,
  EnvelopeType,
  OrgType,
  ProposalEnvelope,
  RoleType,
  TenderStatus,
} from '../types/domain';

/**
 * NOTE: Frontend authorization checks are strictly UX affordances to hide
 * unavailable controls and guide navigation. The backend (Phase 5+) remains
 * the authoritative security boundary.
 */

export function getRoleHomePath(role: RoleType | null, orgType: OrgType | null): string {
  if (!role) return '/';
  if (role === 'PLATFORM_ADMIN') return '/admin';
  if (role === 'EVALUATOR') return '/evaluations';
  if (role === 'VENDOR' || orgType === 'VENDOR') return '/vendor/dashboard';
  return '/buyer/dashboard';
}

export function isPlatformAdmin(role: RoleType | null | undefined): boolean {
  return role === 'PLATFORM_ADMIN';
}

export function canRoleAccessRoute(role: RoleType | null, allowedRoles: RoleType[]): boolean {
  if (!role) return false;
  if (role === 'PLATFORM_ADMIN' && !allowedRoles.includes('PLATFORM_ADMIN')) {
    return false;
  }
  return allowedRoles.includes(role);
}

export function canBuyerViewEnvelope(
  envelope: ProposalEnvelope,
  role: RoleType | null,
  coiCleared: boolean,
): boolean {
  if (!role || role === 'PLATFORM_ADMIN' || role === 'VENDOR') return false;
  if (role === 'EVALUATOR' && !coiCleared) return false;
  if (envelope.envelopeType === 'COMBINED') {
    return envelope.sealState === 'OPENED_COMBINED';
  }
  if (envelope.envelopeType === 'COVER_1_TECHNICAL') {
    return envelope.sealState === 'OPENED_TECHNICAL' || envelope.sealState === 'OPENED_FINANCIAL';
  }
  return envelope.sealState === 'OPENED_FINANCIAL';
}

export function canTriggerAiProposalComparison(params: {
  tenderStatus: TenderStatus;
  envelopeMode: EnvelopeMode;
  role: RoleType | null;
  coiCleared: boolean;
  cover1Opened: boolean;
  combinedOpened: boolean;
}): { allowed: boolean; reason?: string } {
  if (params.role === 'PLATFORM_ADMIN') {
    return { allowed: false, reason: 'Platform Administrators are blind to AI proposal content.' };
  }
  if (params.role !== 'PROCUREMENT_OFFICER' && params.role !== 'EVALUATOR') {
    return {
      allowed: false,
      reason: 'Only authorized Buyer Officers or Evaluators may compare bids.',
    };
  }
  if (params.tenderStatus !== 'EVALUATION' && params.tenderStatus !== 'AWARDED') {
    return { allowed: false, reason: 'AI Comparison requires Tender status Evaluation.' };
  }
  const opened = params.envelopeMode === 'SINGLE' ? params.combinedOpened : params.cover1Opened;
  if (!opened) {
    return { allowed: false, reason: 'Bid opening must occur before running AI comparison.' };
  }
  if (params.role === 'EVALUATOR' && !params.coiCleared) {
    return { allowed: false, reason: 'Declare Conflict of Interest before running AI comparison.' };
  }
  return { allowed: true };
}

export function validateCriteriaWeights(weights: number[]): { total: number; valid: boolean } {
  const totalHundredths = weights.reduce((acc, w) => acc + Math.round(w * 100), 0);
  return {
    total: totalHundredths / 100,
    valid: totalHundredths === 10_000,
  };
}

/**
 * BD-04 documented assumption: substantive amendments within 72h of closing
 * require new_deadline >= max(old_deadline, amendment_time + extensionHours).
 */
export function computeMinAmendmentDeadlineUtc(
  oldDeadlineIso: string,
  nowIso: string,
  extensionHours = 72,
): { withinWindow: boolean; minNewDeadlineIso: string } {
  const oldMs = new Date(oldDeadlineIso).getTime();
  const nowMs = new Date(nowIso).getTime();
  const windowMs = extensionHours * 3600 * 1000;
  const withinWindow = oldMs - nowMs <= windowMs;
  if (!withinWindow) {
    return { withinWindow: false, minNewDeadlineIso: oldDeadlineIso };
  }
  const minMs = Math.max(oldMs, nowMs + windowMs);
  return { withinWindow: true, minNewDeadlineIso: new Date(minMs).toISOString() };
}

export function canUserApproveAward(params: {
  approvalMode: AwardApprovalMode;
  recommendedByUserId: string;
  currentUserId: string;
  currentRole: RoleType | null;
}): { allowed: boolean; reason?: string } {
  if (params.currentRole !== 'PROCUREMENT_OFFICER' && params.currentRole !== 'ORG_ADMIN') {
    return {
      allowed: false,
      reason: 'Only Procurement Officers or Buyer Org Admins can approve awards.',
    };
  }
  if (
    params.approvalMode === 'DUAL_APPROVAL' &&
    params.recommendedByUserId === params.currentUserId
  ) {
    return {
      allowed: false,
      reason: 'Dual approval mode enforces separation of duties: recommender cannot self-approve.',
    };
  }
  return { allowed: true };
}

export const ALLOWED_UPLOAD_EXTENSIONS = ['pdf', 'docx', 'xlsx', 'csv'] as const;
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB per API_CONTRACT.md

export function validateUploadFileMetadata(file: { name: string; size: number }): {
  valid: boolean;
  error?: string;
} {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!ALLOWED_UPLOAD_EXTENSIONS.includes(ext as (typeof ALLOWED_UPLOAD_EXTENSIONS)[number])) {
    return {
      valid: false,
      error: `Unsupported file type ".${ext}". Allowed: PDF, DOCX, XLSX, CSV.`,
    };
  }
  if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
    return {
      valid: false,
      error: 'File size must be greater than 0 bytes and at most 25 MB.',
    };
  }
  return { valid: true };
}

export function getEnvelopeLabel(type: EnvelopeType): string {
  switch (type) {
    case 'COMBINED':
      return 'Combined Envelope';
    case 'COVER_1_TECHNICAL':
      return 'Cover 1 — Technical & Eligibility';
    case 'COVER_2_FINANCIAL':
      return 'Cover 2 — Financial / BOQ';
  }
}
