import type {
  AiJob,
  AiJobType,
  AuditEvent,
  Award,
  ClarificationItem,
  Evaluation,
  Membership,
  MockScenarioMode,
  Notification,
  Organization,
  OrgStatus,
  PaginatedResponse,
  Proposal,
  RoleType,
  SessionRecord,
  StoredFile,
  SubmissionReceipt,
  Tender,
  TenderAmendment,
  VendorProfile,
} from '../../types/domain';
import { ApiClientError } from '../api/httpApiClient';
import type {
  AuthContextPayload,
  TenderDraftInput,
  TenderlyApiClient,
  TenderQueryParams,
} from '../api/tenderlyApi';
import { createInitialMockDatabase, type MockDatabaseState } from './mockFixtures';
import {
  canUserApproveAward,
  computeMinAmendmentDeadlineUtc,
  validateCriteriaWeights,
  validateUploadFileMetadata,
} from '../../utilities/permissions';

let db: MockDatabaseState = createInitialMockDatabase();
let activeUserId: string | null = null;
let activeMembershipId: string | null = null;
let scenarioMode: MockScenarioMode = 'SUCCESS';
const submissionIdempotencyCache = new Map<
  string,
  { proposal: Proposal; receipt: SubmissionReceipt }
>();

export function resetMockStore() {
  db = createInitialMockDatabase();
  activeUserId = null;
  activeMembershipId = null;
  scenarioMode = 'SUCCESS';
  submissionIdempotencyCache.clear();
}

function makeError(statusCode: number, errorCode: string, message: string): ApiClientError {
  return new ApiClientError({
    statusCode,
    errorCode,
    message,
    requestId: `mock-${Math.random().toString(36).slice(2, 10)}`,
    timestamp: new Date().toISOString(),
  });
}

async function applyScenarioGate(): Promise<void> {
  if (scenarioMode === 'SLOW_RESPONSE') {
    await new Promise((r) => setTimeout(r, 650));
    return;
  }
  await new Promise((r) => setTimeout(r, 60));

  switch (scenarioMode) {
    case 'VALIDATION_ERROR':
      throw makeError(422, 'VALIDATION_ERROR', 'Simulated 422 validation failure.');
    case 'UNAUTHORIZED':
      throw makeError(401, 'SESSION_REVOKED', 'Your session has expired. Sign in again.');
    case 'FORBIDDEN':
      throw makeError(403, 'FORBIDDEN', 'Simulated 403 insufficient permissions.');
    case 'NOT_FOUND':
      throw makeError(404, 'NOT_FOUND', 'Simulated 404 resource not found.');
    case 'CONFLICT':
      throw makeError(409, 'CONFLICT', 'Simulated 409 state conflict.');
    case 'RATE_LIMITED':
      throw makeError(429, 'RATE_LIMITED', 'Too many requests. Please wait before retrying.');
    case 'SERVER_ERROR':
      throw makeError(500, 'INTERNAL_ERROR', 'Simulated 500 unexpected server failure.');
    case 'NETWORK_FAILURE':
      throw new Error('Simulated network disconnection.');
    case 'SUCCESS':
    default:
      break;
  }
}

function getAuthState(): { user: MockDatabaseState['users'][number]; membership: Membership } {
  if (!activeUserId || !activeMembershipId) {
    throw makeError(401, 'UNAUTHORIZED', 'Authentication required.');
  }
  const user = db.users.find((u) => u.id === activeUserId);
  const membership = db.memberships.find(
    (m) => m.id === activeMembershipId && m.status === 'ACTIVE',
  );
  if (!user || !membership) {
    throw makeError(401, 'SESSION_REVOKED', 'Session or membership is no longer active.');
  }
  return { user, membership };
}

function requireNotPlatformAdmin(role: RoleType): void {
  if (role === 'PLATFORM_ADMIN') {
    recordAudit(
      'PLATFORM_ADMIN_BLINDNESS_BLOCKED',
      'Security',
      'blindness-guard',
      'Blocked Platform Admin from private procurement resource.',
    );
    throw makeError(
      403,
      'PLATFORM_ADMIN_BLINDNESS',
      'Platform Administrators are blocked from accessing private tender drafts, proposals, files, or AI result contents.',
    );
  }
}

function recordAudit(action: string, resourceType: string, resourceId: string, summary: string) {
  const actorUser = db.users.find((u) => u.id === activeUserId);
  const membership = db.memberships.find((m) => m.id === activeMembershipId);
  db.auditEvents.unshift({
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestampUtc: new Date().toISOString(),
    actorUserId: actorUser?.id ?? 'system',
    actorName: actorUser?.fullName ?? 'System',
    actorRole: membership?.role ?? 'SYSTEM',
    organizationId: membership?.organizationId,
    action,
    resourceType,
    resourceId,
    requestId: `req-${Math.random().toString(36).slice(2, 8)}`,
    summary,
  });
}

function stripProposalForBuyer(
  tender: Tender,
  proposal: Proposal,
  evaluation?: Evaluation,
): Proposal {
  if (tender.status === 'PUBLISHED' || tender.status === 'SUBMISSION_CLOSED') {
    throw makeError(403, 'SEALED_PRE_OPENING', 'Proposals remain sealed until Bid Opening.');
  }
  const cloned = structuredClone(proposal);
  cloned.activeVersion.envelopes = cloned.activeVersion.envelopes.map((env) => {
    if (env.envelopeType === 'COVER_2_FINANCIAL' && env.sealState !== 'OPENED_FINANCIAL') {
      return {
        ...env,
        fileIds: [],
        financialTotal: undefined,
      };
    }
    if (env.envelopeType === 'COVER_1_TECHNICAL' && env.sealState === 'SEALED') {
      return {
        ...env,
        fileIds: [],
        technicalNarrative: undefined,
      };
    }
    return env;
  });
  void evaluation;
  return cloned;
}

export const mockApiClient: TenderlyApiClient = {
  isMockMode: true,

  setDevScenario(mode: MockScenarioMode) {
    scenarioMode = mode;
  },
  getDevScenario(): MockScenarioMode {
    return scenarioMode;
  },

  async login(input): Promise<AuthContextPayload> {
    await applyScenarioGate();
    const user = db.users.find((u) => u.email.toLowerCase() === input.email.trim().toLowerCase());
    if (!user || input.password.length < 4) {
      throw makeError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }
    if (user.mfaEnabled && !input.totpCode?.trim()) {
      throw makeError(401, 'MFA_REQUIRED', 'Enter your 6-digit TOTP verification code.');
    }
    const memberships = db.memberships.filter((m) => m.userId === user.id && m.status === 'ACTIVE');
    const firstMembership = memberships[0] ?? null;
    activeUserId = user.id;
    activeMembershipId = firstMembership?.id ?? null;
    recordAudit(
      'USER_LOGIN',
      'Session',
      user.id,
      `Signed in (dev mock mode) as ${firstMembership?.role ?? 'USER'}.`,
    );
    return {
      accessToken: `mock-jwt-${user.id}-${activeMembershipId ?? 'none'}`,
      user: structuredClone(user),
      memberships: structuredClone(memberships),
      activeMembership: structuredClone(firstMembership),
    };
  },

  async refresh(input): Promise<AuthContextPayload> {
    await applyScenarioGate();
    const user = db.users.find((u) => u.id === activeUserId);
    if (!user) {
      throw makeError(401, 'SESSION_REVOKED', 'No active session.');
    }
    const memberships = db.memberships.filter((m) => m.userId === user.id && m.status === 'ACTIVE');
    const target =
      (input.activeMembershipId
        ? memberships.find((m) => m.id === input.activeMembershipId)
        : memberships.find((m) => m.id === activeMembershipId)) ??
      memberships[0] ??
      null;
    if (!target) {
      throw makeError(
        403,
        'MEMBERSHIP_NOT_ACTIVE',
        'Selected organization membership is not active.',
      );
    }
    activeMembershipId = target.id;
    return {
      accessToken: `mock-jwt-${user.id}-${target.id}`,
      user: structuredClone(user),
      memberships: structuredClone(memberships),
      activeMembership: structuredClone(target),
    };
  },

  async logout(): Promise<void> {
    await applyScenarioGate();
    activeUserId = null;
    activeMembershipId = null;
  },

  async getMe(): Promise<AuthContextPayload> {
    await applyScenarioGate();
    const { user, membership } = getAuthState();
    const memberships = db.memberships.filter((m) => m.userId === user.id && m.status === 'ACTIVE');
    return {
      accessToken: `mock-jwt-${user.id}-${membership.id}`,
      user: structuredClone(user),
      memberships: structuredClone(memberships),
      activeMembership: structuredClone(membership),
    };
  },

  async getSessions(): Promise<SessionRecord[]> {
    await applyScenarioGate();
    const { user } = getAuthState();
    return structuredClone(db.sessions.filter((s) => s.userId === user.id));
  },

  async revokeSession(sessionId: string): Promise<void> {
    await applyScenarioGate();
    const { user } = getAuthState();
    db.sessions = db.sessions.filter((s) => !(s.id === sessionId && s.userId === user.id));
    recordAudit('SESSION_REVOKED', 'Session', sessionId, 'Revoked active user session.');
  },

  async registerOrganization(input) {
    await applyScenarioGate();
    if (
      db.organizations.some(
        (o) =>
          o.registrationNumber.toLowerCase() === input.registrationNumber.toLowerCase() &&
          o.orgType === input.orgType,
      )
    ) {
      throw makeError(
        409,
        'TAX_ID_EXISTS',
        'An organization with this registration ID already exists.',
      );
    }
    const org: Organization = {
      id: `org-${Date.now()}`,
      name: input.name,
      orgType: input.orgType,
      status: 'PENDING_VERIFICATION',
      registrationNumber: input.registrationNumber,
      countryCode: input.countryCode,
      awardApprovalMode: 'SINGLE_OFFICER',
      amendmentExtensionHours: 72,
      createdAt: new Date().toISOString(),
    };
    db.organizations.unshift(org);
    recordAudit(
      'ORG_REGISTERED',
      'Organization',
      org.id,
      `Registered ${org.name} (${org.orgType}).`,
    );
    return {
      organization: structuredClone(org),
      message: 'Organization submitted for Platform Administrator verification.',
    };
  },

  async listOrganizations(params): Promise<PaginatedResponse<Organization>> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    let list = [...db.organizations];
    if (membership.role !== 'PLATFORM_ADMIN') {
      list = list.filter((o) => o.status === 'ACTIVE' || o.id === membership.organizationId);
    }
    if (params?.status && params.status !== 'ALL') {
      list = list.filter((o) => o.status === params.status);
    }
    if (params?.q) {
      const q = params.q.toLowerCase();
      list = list.filter(
        (o) => o.name.toLowerCase().includes(q) || o.registrationNumber.toLowerCase().includes(q),
      );
    }
    return {
      data: structuredClone(list),
      meta: { page: 1, limit: 50, total: list.length, totalPages: 1 },
    };
  },

  async updateOrganizationStatus(
    orgId: string,
    status: OrgStatus,
    reason?: string,
  ): Promise<Organization> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    if (membership.role !== 'PLATFORM_ADMIN') {
      throw makeError(
        403,
        'FORBIDDEN',
        'Only Platform Administrators can verify or suspend organizations.',
      );
    }
    const org = db.organizations.find((o) => o.id === orgId);
    if (!org) throw makeError(404, 'NOT_FOUND', 'Organization not found.');
    org.status = status;
    if (status === 'ACTIVE') org.verifiedAt = new Date().toISOString();
    recordAudit(
      'ORG_STATUS_UPDATED',
      'Organization',
      org.id,
      `${org.name} -> ${status}${reason ? ` (${reason})` : ''}`,
    );
    return structuredClone(org);
  },

  async updateOrganizationSettings(orgId, settings): Promise<Organization> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    if (membership.role !== 'ORG_ADMIN' || membership.organizationId !== orgId) {
      throw makeError(
        403,
        'FORBIDDEN',
        'Only your own Organization Administrator may update org policy.',
      );
    }
    const org = db.organizations.find((o) => o.id === orgId);
    if (!org) throw makeError(404, 'NOT_FOUND', 'Organization not found.');
    if (settings.awardApprovalMode) org.awardApprovalMode = settings.awardApprovalMode;
    if (typeof settings.amendmentExtensionHours === 'number') {
      if (settings.amendmentExtensionHours < 24) {
        throw makeError(
          422,
          'INVALID_EXTENSION',
          'Amendment extension window must be >= 24 hours.',
        );
      }
      org.amendmentExtensionHours = settings.amendmentExtensionHours;
    }
    recordAudit(
      'ORG_POLICY_UPDATED',
      'Organization',
      org.id,
      `Award mode: ${org.awardApprovalMode}, Extension: ${org.amendmentExtensionHours}h`,
    );
    return structuredClone(org);
  },

  async listMemberships(orgId: string): Promise<Membership[]> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    if (membership.organizationId !== orgId && membership.role !== 'PLATFORM_ADMIN') {
      throw makeError(403, 'FORBIDDEN', 'Cross-tenant membership access denied.');
    }
    return structuredClone(db.memberships.filter((m) => m.organizationId === orgId));
  },

  async inviteMember(orgId, input): Promise<Membership> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    if (membership.role !== 'ORG_ADMIN' || membership.organizationId !== orgId) {
      throw makeError(403, 'FORBIDDEN', 'Only Organization Administrators can invite members.');
    }
    const org = db.organizations.find((o) => o.id === orgId);
    if (!org) throw makeError(404, 'NOT_FOUND', 'Organization not found.');
    if (
      (org.orgType === 'VENDOR' && !['ORG_ADMIN', 'VENDOR'].includes(input.role)) ||
      (org.orgType === 'BUYER' &&
        !['ORG_ADMIN', 'PROCUREMENT_OFFICER', 'EVALUATOR'].includes(input.role))
    ) {
      throw makeError(
        403,
        'ROLE_TYPE_MISMATCH',
        `Role ${input.role} is invalid for a ${org.orgType} organization.`,
      );
    }
    const created: Membership = {
      id: `mem-${Date.now()}`,
      userId: `user-inv-${Date.now()}`,
      userEmail: input.email,
      userFullName: input.fullName,
      organizationId: orgId,
      organizationName: org.name,
      orgType: org.orgType,
      role: input.role,
      status: 'ACTIVE',
      lastActiveAt: new Date().toISOString(),
    };
    db.memberships.push(created);
    recordAudit(
      'MEMBER_INVITED',
      'Membership',
      created.id,
      `Invited ${input.email} as ${input.role}.`,
    );
    return structuredClone(created);
  },

  async updateMemberRole(orgId: string, membershipId: string, role: RoleType): Promise<Membership> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    if (membership.role !== 'ORG_ADMIN' || membership.organizationId !== orgId) {
      throw makeError(403, 'FORBIDDEN', 'Only Organization Administrators can change roles.');
    }
    const target = db.memberships.find((m) => m.id === membershipId && m.organizationId === orgId);
    if (!target) throw makeError(404, 'NOT_FOUND', 'Membership not found.');
    if (target.role === 'ORG_ADMIN' && role !== 'ORG_ADMIN') {
      const adminCount = db.memberships.filter(
        (m) => m.organizationId === orgId && m.role === 'ORG_ADMIN' && m.status === 'ACTIVE',
      ).length;
      if (adminCount <= 1) {
        throw makeError(
          409,
          'LAST_ADMIN_REMOVAL',
          'Cannot demote the last active Organization Administrator.',
        );
      }
    }
    target.role = role;
    recordAudit(
      'ROLE_ASSIGNED',
      'Membership',
      target.id,
      `Updated ${target.userFullName} role to ${role}.`,
    );
    return structuredClone(target);
  },

  async deactivateMember(orgId: string, membershipId: string): Promise<void> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    if (membership.role !== 'ORG_ADMIN' || membership.organizationId !== orgId) {
      throw makeError(403, 'FORBIDDEN', 'Only Organization Administrators can deactivate members.');
    }
    const target = db.memberships.find((m) => m.id === membershipId && m.organizationId === orgId);
    if (!target) throw makeError(404, 'NOT_FOUND', 'Membership not found.');
    if (target.role === 'ORG_ADMIN') {
      const adminCount = db.memberships.filter(
        (m) => m.organizationId === orgId && m.role === 'ORG_ADMIN' && m.status === 'ACTIVE',
      ).length;
      if (adminCount <= 1) {
        throw makeError(
          409,
          'LAST_ADMIN_REMOVAL',
          'Cannot deactivate the last Organization Administrator.',
        );
      }
    }
    target.status = 'DEACTIVATED';
    recordAudit(
      'MEMBER_DEACTIVATED',
      'Membership',
      target.id,
      `Deactivated ${target.userFullName}.`,
    );
  },

  async getVendorProfile() {
    await applyScenarioGate();
    const { membership } = getAuthState();
    if (membership.orgType !== 'VENDOR') {
      throw makeError(403, 'NOT_VENDOR_ORG', 'Vendor profile requires a Vendor organization.');
    }
    let profile = db.vendorProfiles.find((p) => p.organizationId === membership.organizationId);
    if (!profile) {
      profile = {
        organizationId: membership.organizationId,
        categories: ['Clean Energy & Fleet'],
        summary: '',
        annualTurnover: '0.00',
        currency: 'USD',
        contactEmail: membership.userEmail,
        contactPhone: '',
        complianceVerified: false,
      };
      db.vendorProfiles.push(profile);
    }
    const vaultFiles = db.files.filter(
      (f) => f.organizationId === membership.organizationId && f.visibilityScope === 'VENDOR_VAULT',
    );
    return {
      profile: structuredClone(profile),
      vaultFiles: structuredClone(vaultFiles),
    };
  },

  async updateVendorProfile(input): Promise<VendorProfile> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    if (membership.orgType !== 'VENDOR') {
      throw makeError(403, 'NOT_VENDOR_ORG', 'Vendor profile requires a Vendor organization.');
    }
    const profile = db.vendorProfiles.find((p) => p.organizationId === membership.organizationId);
    if (!profile) throw makeError(404, 'NOT_FOUND', 'Vendor profile not found.');
    Object.assign(profile, input);
    recordAudit(
      'VENDOR_PROFILE_UPDATED',
      'VendorProfile',
      profile.organizationId,
      'Updated vendor organization profile.',
    );
    return structuredClone(profile);
  },

  async listTenders(params: TenderQueryParams = {}): Promise<PaginatedResponse<Tender>> {
    await applyScenarioGate();
    const currentRole = db.memberships.find((m) => m.id === activeMembershipId)?.role ?? null;
    const currentOrgId =
      db.memberships.find((m) => m.id === activeMembershipId)?.organizationId ?? null;

    if (params.scope === 'org' && currentRole === 'PLATFORM_ADMIN') {
      requireNotPlatformAdmin(currentRole);
    }

    let list = db.tenders.filter((t) => {
      if (params.scope === 'org' && currentOrgId) {
        if (currentRole === 'EVALUATOR') {
          const evalRecord = db.evaluations.find((e) => e.tenderId === t.id);
          return Boolean(
            t.buyerOrgId === currentOrgId &&
            evalRecord?.assignments.some((a) => a.membershipId === activeMembershipId),
          );
        }
        return t.buyerOrgId === currentOrgId;
      }
      return t.status !== 'DRAFT';
    });

    if (params.q) {
      const q = params.q.toLowerCase();
      list = list.filter(
        (t) =>
          t.referenceCode.toLowerCase().includes(q) ||
          t.title.toLowerCase().includes(q) ||
          t.buyerOrgName.toLowerCase().includes(q),
      );
    }
    if (params.category && params.category !== 'ALL') {
      list = list.filter((t) => t.category === params.category);
    }
    if (params.buyerOrgId && params.buyerOrgId !== 'ALL') {
      list = list.filter((t) => t.buyerOrgId === params.buyerOrgId);
    }
    if (params.status && params.status !== 'ALL') {
      list = list.filter((t) => t.status === params.status);
    }
    if (params.closingBefore) {
      const cutoff = new Date(params.closingBefore).getTime();
      if (!Number.isNaN(cutoff)) {
        list = list.filter((t) => new Date(t.submissionDeadlineUtc).getTime() <= cutoff);
      }
    }

    const sortBy = params.sortBy ?? 'submissionDeadline';
    const order = params.sortOrder === 'desc' ? -1 : 1;
    list.sort((a, b) => {
      if (sortBy === 'referenceCode') {
        return a.referenceCode.localeCompare(b.referenceCode) * order;
      }
      if (sortBy === 'publishedAt') {
        return (a.publishedAt ?? '').localeCompare(b.publishedAt ?? '') * order;
      }
      return (
        (new Date(a.submissionDeadlineUtc).getTime() -
          new Date(b.submissionDeadlineUtc).getTime()) *
        order
      );
    });

    const page = Math.max(1, params.page ?? 1);
    const limit = Math.max(1, params.limit ?? 10);
    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const slice = list.slice((page - 1) * limit, page * limit).map((t) => {
      const cloned = structuredClone(t);
      if (cloned.buyerOrgId !== currentOrgId || currentRole === 'PLATFORM_ADMIN') {
        delete cloned.submittedCount;
      }
      return cloned;
    });

    return {
      data: slice,
      meta: { page, limit, total, totalPages },
    };
  },

  async getTender(tenderId: string): Promise<Tender> {
    await applyScenarioGate();
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (!tender) throw makeError(404, 'NOT_FOUND', 'Tender not found.');
    const membership = db.memberships.find((m) => m.id === activeMembershipId);
    if (tender.status === 'DRAFT') {
      if (membership?.role === 'PLATFORM_ADMIN') {
        requireNotPlatformAdmin(membership.role);
      }
      if (!membership || membership.organizationId !== tender.buyerOrgId) {
        throw makeError(404, 'NOT_FOUND', 'Tender not found.');
      }
    }
    const cloned = structuredClone(tender);
    if (
      !membership ||
      membership.organizationId !== tender.buyerOrgId ||
      membership.role === 'PLATFORM_ADMIN'
    ) {
      delete cloned.submittedCount;
    }
    return cloned;
  },

  async createTenderDraft(input: TenderDraftInput): Promise<Tender> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    requireNotPlatformAdmin(membership.role);
    if (membership.role !== 'PROCUREMENT_OFFICER') {
      throw makeError(403, 'FORBIDDEN', 'Only Procurement Officers can create tender drafts.');
    }
    const id = `tnd-${Date.now()}`;
    const ref = `TND-2026-${String(Math.floor(200 + Math.random() * 799))}`;
    const draft: Tender = {
      id,
      referenceCode: ref,
      buyerOrgId: membership.organizationId,
      buyerOrgName: membership.organizationName,
      title: input.title,
      category: input.category,
      status: 'DRAFT',
      envelopeMode: input.envelopeMode,
      awardMethod: input.awardMethod,
      currentVersion: 0,
      estimatedValue: input.estimatedValue,
      currency: input.currency || 'USD',
      clarificationDeadlineUtc: input.clarificationDeadlineUtc,
      submissionDeadlineUtc: input.submissionDeadlineUtc,
      openingScheduledUtc: input.openingScheduledUtc,
      submittedCount: 0,
      versions: [
        {
          id: `tv-${id}-0`,
          tenderId: id,
          versionNumber: 0,
          title: input.title,
          scopeSummary: input.scopeSummary,
          clarificationDeadlineUtc: input.clarificationDeadlineUtc,
          submissionDeadlineUtc: input.submissionDeadlineUtc,
          openingScheduledUtc: input.openingScheduledUtc,
          technicalWeight: input.technicalWeight,
          financialWeight: input.financialWeight,
          requirements: input.requirements,
          criteria: input.criteria,
          documentIds: input.documentIds,
          createdAt: new Date().toISOString(),
        },
      ],
      amendments: [],
      clarifications: [],
    };
    db.tenders.unshift(draft);
    recordAudit('TENDER_CREATED', 'Tender', draft.referenceCode, `Created draft "${draft.title}".`);
    return structuredClone(draft);
  },

  async updateTenderDraft(tenderId: string, input: Partial<TenderDraftInput>): Promise<Tender> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (!tender) throw makeError(404, 'NOT_FOUND', 'Tender not found.');
    if (
      tender.buyerOrgId !== membership.organizationId ||
      membership.role !== 'PROCUREMENT_OFFICER'
    ) {
      throw makeError(403, 'FORBIDDEN', 'Unauthorized draft edit.');
    }
    if (tender.status !== 'DRAFT') {
      throw makeError(409, 'TENDER_NOT_DRAFT', 'Published tenders require an Amendment.');
    }
    const latest = tender.versions[0];
    if (!latest) throw makeError(500, 'CORRUPT_TENDER', 'Missing draft version.');
    if (input.title !== undefined) {
      tender.title = input.title;
      latest.title = input.title;
    }
    if (input.category !== undefined) tender.category = input.category;
    if (input.envelopeMode !== undefined) tender.envelopeMode = input.envelopeMode;
    if (input.awardMethod !== undefined) tender.awardMethod = input.awardMethod;
    if (input.estimatedValue !== undefined) tender.estimatedValue = input.estimatedValue;
    if (input.currency !== undefined) tender.currency = input.currency;
    if (input.scopeSummary !== undefined) latest.scopeSummary = input.scopeSummary;
    if (input.clarificationDeadlineUtc !== undefined) {
      tender.clarificationDeadlineUtc = input.clarificationDeadlineUtc;
      latest.clarificationDeadlineUtc = input.clarificationDeadlineUtc;
    }
    if (input.submissionDeadlineUtc !== undefined) {
      tender.submissionDeadlineUtc = input.submissionDeadlineUtc;
      latest.submissionDeadlineUtc = input.submissionDeadlineUtc;
    }
    if (input.openingScheduledUtc !== undefined) {
      tender.openingScheduledUtc = input.openingScheduledUtc;
      latest.openingScheduledUtc = input.openingScheduledUtc;
    }
    if (input.technicalWeight !== undefined) latest.technicalWeight = input.technicalWeight;
    if (input.financialWeight !== undefined) latest.financialWeight = input.financialWeight;
    if (input.requirements !== undefined) latest.requirements = input.requirements;
    if (input.criteria !== undefined) latest.criteria = input.criteria;
    if (input.documentIds !== undefined) latest.documentIds = input.documentIds;
    return structuredClone(tender);
  },

  async publishTender(tenderId: string): Promise<Tender> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (!tender) throw makeError(404, 'NOT_FOUND', 'Tender not found.');
    if (
      tender.buyerOrgId !== membership.organizationId ||
      membership.role !== 'PROCUREMENT_OFFICER'
    ) {
      throw makeError(403, 'FORBIDDEN', 'Only the owning Procurement Officer can publish.');
    }
    if (tender.status !== 'DRAFT') {
      throw makeError(409, 'INVALID_STATE_TRANSITION', 'Tender is already published or closed.');
    }
    const ver = tender.versions[0];
    if (!ver) throw makeError(422, 'MISSING_VERSION', 'Missing draft version.');
    if (ver.documentIds.length === 0) {
      throw makeError(
        422,
        'MISSING_DOCUMENTS',
        'Attach at least one AVAILABLE tender document before publishing.',
      );
    }
    const hasPendingScan = ver.documentIds.some(
      (fid) => db.files.find((f) => f.id === fid)?.status !== 'AVAILABLE',
    );
    if (hasPendingScan) {
      throw makeError(
        422,
        'DOCUMENT_NOT_AVAILABLE',
        'Wait until all attached documents reach AVAILABLE.',
      );
    }
    if (ver.requirements.some((r) => r.confirmationStatus === 'DRAFT_AI')) {
      throw makeError(
        422,
        'UNREVIEWED_AI_REQUIREMENTS',
        'Confirm or dismiss all AI-extracted requirements before publish.',
      );
    }
    const clarif = new Date(tender.clarificationDeadlineUtc).getTime();
    const sub = new Date(tender.submissionDeadlineUtc).getTime();
    const open = new Date(tender.openingScheduledUtc).getTime();
    if (!(Date.now() < clarif && clarif < sub && sub <= open)) {
      throw makeError(
        422,
        'INVALID_DEADLINE_ORDER',
        'Require now < clarification < submission <= opening.',
      );
    }
    if (tender.awardMethod === 'QCBS' && ver.criteria.length > 0) {
      const weights = ver.criteria.map((c) => Number(c.weight));
      const check = validateCriteriaWeights(weights);
      if (!check.valid) {
        throw makeError(
          422,
          'WEIGHTS_NOT_100',
          `Technical criteria weights must sum to 100% (currently ${check.total}%).`,
        );
      }
    }

    tender.status = 'PUBLISHED';
    tender.currentVersion = 1;
    tender.publishedAt = new Date().toISOString();
    ver.versionNumber = 1;
    recordAudit(
      'TENDER_PUBLISHED',
      'Tender',
      tender.referenceCode,
      `Published ${tender.referenceCode} (v1).`,
    );
    return structuredClone(tender);
  },

  async amendTender(tenderId, input): Promise<{ tender: Tender; amendment: TenderAmendment }> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (!tender) throw makeError(404, 'NOT_FOUND', 'Tender not found.');
    if (
      tender.buyerOrgId !== membership.organizationId ||
      membership.role !== 'PROCUREMENT_OFFICER'
    ) {
      throw makeError(403, 'FORBIDDEN', 'Unauthorized amendment.');
    }
    if (tender.status !== 'PUBLISHED') {
      throw makeError(409, 'INVALID_STATE_TRANSITION', 'Only PUBLISHED tenders can be amended.');
    }
    if (input.expectedVersion !== tender.currentVersion) {
      throw makeError(
        409,
        'STALE_TENDER_VERSION',
        'Tender was updated concurrently. Reload latest version.',
      );
    }
    const org = db.organizations.find((o) => o.id === tender.buyerOrgId);
    const extHours = org?.amendmentExtensionHours ?? 72;
    const nowIso = new Date().toISOString();
    if (input.amendmentType === 'SUBSTANTIVE') {
      const rule = computeMinAmendmentDeadlineUtc(tender.submissionDeadlineUtc, nowIso, extHours);
      if (
        rule.withinWindow &&
        new Date(input.submissionDeadlineUtc).getTime() < new Date(rule.minNewDeadlineIso).getTime()
      ) {
        throw makeError(
          422,
          'EXTENSION_REQUIRED_72H',
          `Substantive amendment within ${extHours}h of closing requires submission deadline >= ${rule.minNewDeadlineIso}.`,
        );
      }
    }
    const oldDeadline = tender.submissionDeadlineUtc;
    const nextVersionNum = tender.currentVersion + 1;
    const prevVer = tender.versions[0]!;
    const newVer = {
      ...structuredClone(prevVer),
      id: `tv-${tender.id}-${nextVersionNum}`,
      versionNumber: nextVersionNum,
      scopeSummary: input.scopeSummary ?? prevVer.scopeSummary,
      submissionDeadlineUtc: input.submissionDeadlineUtc,
      openingScheduledUtc: input.openingScheduledUtc,
      createdAt: nowIso,
    };
    const amendment: TenderAmendment = {
      id: `amend-${Date.now()}`,
      tenderId: tender.id,
      fromVersion: tender.currentVersion,
      toVersion: nextVersionNum,
      amendmentType: input.amendmentType,
      summary: input.summary,
      reason: input.reason,
      oldSubmissionDeadlineUtc: oldDeadline,
      newSubmissionDeadlineUtc: input.submissionDeadlineUtc,
      extensionApplied: input.submissionDeadlineUtc !== oldDeadline,
      createdAt: nowIso,
    };
    tender.currentVersion = nextVersionNum;
    tender.submissionDeadlineUtc = input.submissionDeadlineUtc;
    tender.openingScheduledUtc = input.openingScheduledUtc;
    tender.versions.unshift(newVer);
    tender.amendments.unshift(amendment);
    recordAudit(
      'TENDER_AMENDED',
      'Tender',
      tender.referenceCode,
      `Published Amendment v${nextVersionNum}: ${input.summary}`,
    );
    return { tender: structuredClone(tender), amendment };
  },

  async closeSubmissions(tenderId: string): Promise<Tender> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (!tender) throw makeError(404, 'NOT_FOUND', 'Tender not found.');
    if (
      tender.buyerOrgId !== membership.organizationId ||
      membership.role !== 'PROCUREMENT_OFFICER'
    ) {
      throw makeError(403, 'FORBIDDEN', 'Unauthorized.');
    }
    tender.status = 'SUBMISSION_CLOSED';
    recordAudit(
      'TENDER_SUBMISSION_CLOSED',
      'Tender',
      tender.referenceCode,
      'Closed tender submissions.',
    );
    return structuredClone(tender);
  },

  async cancelTender(tenderId: string, reason: string): Promise<Tender> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (!tender) throw makeError(404, 'NOT_FOUND', 'Tender not found.');
    if (
      tender.buyerOrgId !== membership.organizationId ||
      !['PROCUREMENT_OFFICER', 'ORG_ADMIN'].includes(membership.role)
    ) {
      throw makeError(403, 'FORBIDDEN', 'Unauthorized.');
    }
    if (reason.trim().length < 20) {
      throw makeError(
        422,
        'REASON_TOO_SHORT',
        'Cancellation reason must be at least 20 characters.',
      );
    }
    if (tender.status === 'AWARDED' || tender.status === 'CANCELLED') {
      throw makeError(
        409,
        'INVALID_STATE_TRANSITION',
        'Cannot cancel an awarded or already cancelled tender.',
      );
    }
    tender.status = 'CANCELLED';
    tender.cancellationReason = reason.trim();
    db.proposals.forEach((p) => {
      if (
        p.tenderId === tender.id &&
        (p.status === 'SUBMITTED' || p.status === 'UNDER_EVALUATION')
      ) {
        p.status = 'UNSUCCESSFUL';
      }
    });
    recordAudit(
      'TENDER_CANCELLED',
      'Tender',
      tender.referenceCode,
      `Cancelled tender: ${reason.trim()}`,
    );
    return structuredClone(tender);
  },

  async listClarifications(tenderId: string): Promise<ClarificationItem[]> {
    await applyScenarioGate();
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (!tender) throw makeError(404, 'NOT_FOUND', 'Tender not found.');
    const membership = db.memberships.find((m) => m.id === activeMembershipId);
    const isBuyerOwner =
      membership?.organizationId === tender.buyerOrgId && membership.role === 'PROCUREMENT_OFFICER';
    return structuredClone(
      isBuyerOwner
        ? tender.clarifications
        : tender.clarifications.filter((c) => c.status === 'ANSWERED'),
    );
  },

  async submitClarification(tenderId: string, questionText: string): Promise<ClarificationItem> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    if (membership.orgType !== 'VENDOR') {
      throw makeError(403, 'FORBIDDEN', 'Only Vendors can submit clarification queries.');
    }
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (!tender || tender.status !== 'PUBLISHED') {
      throw makeError(
        409,
        'INVALID_STATE',
        'Clarifications are only accepted on published tenders.',
      );
    }
    if (Date.now() >= new Date(tender.clarificationDeadlineUtc).getTime()) {
      throw makeError(409, 'CLARIFICATION_DEADLINE_PASSED', 'Clarification cutoff has passed.');
    }
    const item: ClarificationItem = {
      id: `clarif-${Date.now()}`,
      tenderId,
      anonymizedLabel: `Vendor Query #${tender.clarifications.length + 1}`,
      questionText: questionText.trim(),
      status: 'PENDING',
      submittedAt: new Date().toISOString(),
    };
    tender.clarifications.push(item);
    recordAudit(
      'CLARIFICATION_SUBMITTED',
      'Clarification',
      item.id,
      `Submitted anonymized query on ${tender.referenceCode}.`,
    );
    return structuredClone(item);
  },

  async answerClarification(
    tenderId: string,
    questionId: string,
    answerText: string,
  ): Promise<ClarificationItem> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (!tender) throw makeError(404, 'NOT_FOUND', 'Tender not found.');
    if (
      tender.buyerOrgId !== membership.organizationId ||
      membership.role !== 'PROCUREMENT_OFFICER'
    ) {
      throw makeError(
        403,
        'FORBIDDEN',
        'Only the owning Procurement Officer can publish Q&A answers.',
      );
    }
    const q = tender.clarifications.find((c) => c.id === questionId);
    if (!q) throw makeError(404, 'NOT_FOUND', 'Clarification question not found.');
    q.answerText = answerText.trim();
    q.status = 'ANSWERED';
    q.publishedAt = new Date().toISOString();
    recordAudit(
      'CLARIFICATION_PUBLISHED',
      'Clarification',
      q.id,
      `Published official Q&A response for ${q.anonymizedLabel}.`,
    );
    return structuredClone(q);
  },

  async requestUpload(input): Promise<StoredFile> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    requireNotPlatformAdmin(membership.role);
    const check = validateUploadFileMetadata({
      name: input.originalFilename,
      size: input.byteSize,
    });
    if (!check.valid) {
      throw makeError(422, 'DISALLOWED_MIME_OR_SIZE', check.error ?? 'Invalid file.');
    }
    const file: StoredFile = {
      id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      organizationId: membership.organizationId,
      originalFilename: input.originalFilename,
      declaredMime: input.declaredMime || 'application/pdf',
      byteSize: input.byteSize,
      status: 'PENDING_UPLOAD',
      visibilityScope: input.visibilityScope,
      createdAt: new Date().toISOString(),
    };
    db.files.unshift(file);
    return structuredClone(file);
  },

  async confirmUpload(fileId: string): Promise<StoredFile> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const file = db.files.find(
      (f) => f.id === fileId && f.organizationId === membership.organizationId,
    );
    if (!file) throw makeError(404, 'NOT_FOUND', 'File not found.');
    file.status = 'SCANNING';
    // Simulate async malware scan completion after 400ms
    const lower = file.originalFilename.toLowerCase();
    setTimeout(() => {
      if (lower.includes('quarantine') || lower.includes('eicar') || lower.includes('malware')) {
        file.status = 'QUARANTINED';
        file.rejectionReason = 'Quarantined: simulated malware signature detected.';
      } else if (lower.includes('reject')) {
        file.status = 'REJECTED';
        file.rejectionReason = 'Rejected: magic-byte MIME mismatch.';
      } else {
        file.status = 'AVAILABLE';
        file.sha256Checksum = `sha256-${Math.random().toString(16).slice(2, 18)}`;
        file.s3VersionId = `ver-${Date.now()}`;
      }
    }, 350);
    return structuredClone(file);
  },

  async getDocumentStatus(fileId: string): Promise<StoredFile> {
    await applyScenarioGate();
    const file = db.files.find((f) => f.id === fileId);
    if (!file) throw makeError(404, 'NOT_FOUND', 'File not found.');
    return structuredClone(file);
  },

  async listDocumentsByIds(fileIds: string[]): Promise<StoredFile[]> {
    await applyScenarioGate();
    return structuredClone(db.files.filter((f) => fileIds.includes(f.id)));
  },

  async requestDownloadUrl(fileId: string, tenderId?: string) {
    await applyScenarioGate();
    const file = db.files.find((f) => f.id === fileId);
    if (!file) throw makeError(404, 'NOT_FOUND', 'File not found.');
    if (file.status !== 'AVAILABLE') {
      throw makeError(
        403,
        'FILE_NOT_AVAILABLE',
        `File is ${file.status} and cannot be downloaded.`,
      );
    }
    if (file.visibilityScope === 'PUBLIC_TENDER') {
      return {
        downloadUrl: `https://mock-s3.local/clean/${file.id}?v=${file.s3VersionId ?? '1'}`,
        expiresInSeconds: 90,
      };
    }
    const { membership } = getAuthState();
    requireNotPlatformAdmin(membership.role);
    if (file.organizationId === membership.organizationId) {
      return {
        downloadUrl: `https://mock-s3.local/clean/${file.id}?v=${file.s3VersionId ?? '1'}`,
        expiresInSeconds: 90,
      };
    }
    if (tenderId) {
      const evalState = db.evaluations.find((e) => e.tenderId === tenderId);
      if (membership.role === 'EVALUATOR') {
        const assignment = evalState?.assignments.find(
          (a) => a.membershipId === activeMembershipId,
        );
        if (!assignment || assignment.status !== 'COI_CLEARED') {
          throw makeError(
            403,
            'COI_REQUIRED',
            'COI declaration required before downloading bid documents.',
          );
        }
      }
      if (file.visibilityScope === 'PROPOSAL_COVER_2' && !evalState?.cover2Opened) {
        throw makeError(403, 'ENVELOPE_LOCKED', 'Cover 2 Financial Envelope is sealed.');
      }
      if (file.visibilityScope === 'PROPOSAL_COVER_1' && !evalState?.cover1Opened) {
        throw makeError(403, 'ENVELOPE_LOCKED', 'Cover 1 Technical Envelope is not open yet.');
      }
      return {
        downloadUrl: `https://mock-s3.local/clean/${file.id}?v=${file.s3VersionId ?? '1'}`,
        expiresInSeconds: 90,
      };
    }
    throw makeError(404, 'NOT_FOUND', 'File not found.');
  },

  async getMyProposal(tenderId: string): Promise<Proposal | null> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    requireNotPlatformAdmin(membership.role);
    const active = db.proposals.find(
      (p) => p.tenderId === tenderId && p.vendorOrgId === membership.organizationId,
    );
    return active ? structuredClone(active) : null;
  },

  async listVendorProposals() {
    await applyScenarioGate();
    const { membership } = getAuthState();
    if (membership.orgType !== 'VENDOR') {
      throw makeError(403, 'FORBIDDEN', 'Vendor workspace requires a Vendor organization.');
    }
    return db.proposals
      .filter((p) => p.vendorOrgId === membership.organizationId)
      .map((proposal) => ({
        tender: structuredClone(db.tenders.find((t) => t.id === proposal.tenderId)!),
        proposal: structuredClone(proposal),
      }))
      .filter((x) => Boolean(x.tender));
  },

  async createProposalDraft(
    tenderId: string,
    acknowledgedTenderVersion: number,
  ): Promise<Proposal> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    if (membership.orgType !== 'VENDOR') {
      throw makeError(403, 'FORBIDDEN', 'Only Vendors can create proposals.');
    }
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (!tender || tender.status !== 'PUBLISHED') {
      throw makeError(409, 'INVALID_STATE', 'Tender is not accepting proposals.');
    }
    if (Date.now() >= new Date(tender.submissionDeadlineUtc).getTime()) {
      throw makeError(409, 'DEADLINE_PASSED', 'Submission deadline has passed.');
    }
    const existingActive = db.proposals.find(
      (p) =>
        p.tenderId === tenderId &&
        p.vendorOrgId === membership.organizationId &&
        p.status !== 'WITHDRAWN',
    );
    if (existingActive) {
      throw makeError(409, 'DUPLICATE_ACTIVE_PROPOSAL', 'An active proposal already exists.');
    }

    const previousAttempts = db.proposals.filter(
      (p) => p.tenderId === tenderId && p.vendorOrgId === membership.organizationId,
    ).length;

    const pid = `prop-${Date.now()}`;
    const pvid = `pv-${Date.now()}`;
    const envelopes: Proposal['activeVersion']['envelopes'] =
      tender.envelopeMode === 'SINGLE'
        ? [
            {
              id: `env-${Date.now()}-comb`,
              proposalVersionId: pvid,
              envelopeType: 'COMBINED',
              sealState: 'SEALED',
              fileIds: [],
              currency: tender.currency,
            },
          ]
        : [
            {
              id: `env-${Date.now()}-c1`,
              proposalVersionId: pvid,
              envelopeType: 'COVER_1_TECHNICAL',
              sealState: 'SEALED',
              fileIds: [],
            },
            {
              id: `env-${Date.now()}-c2`,
              proposalVersionId: pvid,
              envelopeType: 'COVER_2_FINANCIAL',
              sealState: 'SEALED',
              fileIds: [],
              currency: tender.currency,
            },
          ];

    const created: Proposal = {
      id: pid,
      tenderId,
      vendorOrgId: membership.organizationId,
      vendorOrgName: membership.organizationName,
      attemptNumber: previousAttempts + 1,
      status: 'DRAFT',
      acknowledgedTenderVersion,
      lockVersion: 1,
      activeVersion: {
        id: pvid,
        proposalId: pid,
        tenderVersionNumber: tender.currentVersion,
        versionNumber: 1,
        isImmutable: false,
        envelopes,
      },
    };
    db.proposals = db.proposals.filter(
      (p) =>
        !(
          p.tenderId === tenderId &&
          p.vendorOrgId === membership.organizationId &&
          p.status === 'WITHDRAWN'
        ),
    );
    db.proposals.unshift(created);
    recordAudit(
      'PROPOSAL_DRAFT_CREATED',
      'Proposal',
      created.id,
      `Created proposal draft for ${tender.referenceCode}.`,
    );
    return structuredClone(created);
  },

  async updateProposalDraft(tenderId, proposalId, input): Promise<Proposal> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    const proposal = db.proposals.find(
      (p) =>
        p.id === proposalId &&
        p.tenderId === tenderId &&
        p.vendorOrgId === membership.organizationId,
    );
    if (!tender || !proposal) throw makeError(404, 'NOT_FOUND', 'Proposal not found.');
    if (proposal.status !== 'DRAFT') {
      throw makeError(409, 'PROPOSAL_IMMUTABLE', 'Only DRAFT proposals can be edited.');
    }
    if (Date.now() >= new Date(tender.submissionDeadlineUtc).getTime()) {
      throw makeError(409, 'DEADLINE_PASSED', 'Submission deadline has passed.');
    }
    if (input.lockVersion !== proposal.lockVersion) {
      throw makeError(409, 'OPTIMISTIC_LOCK_CONFLICT', 'Proposal was modified elsewhere.');
    }
    proposal.acknowledgedTenderVersion = input.acknowledgedTenderVersion;
    proposal.lockVersion += 1;

    if (tender.envelopeMode === 'SINGLE') {
      const comb = proposal.activeVersion.envelopes.find((e) => e.envelopeType === 'COMBINED');
      if (comb) {
        comb.fileIds = input.cover1FileIds;
        comb.technicalNarrative = input.technicalNarrative;
        comb.financialTotal = input.financialTotal;
        comb.currency = input.currency ?? tender.currency;
      }
    } else {
      const c1 = proposal.activeVersion.envelopes.find(
        (e) => e.envelopeType === 'COVER_1_TECHNICAL',
      );
      const c2 = proposal.activeVersion.envelopes.find(
        (e) => e.envelopeType === 'COVER_2_FINANCIAL',
      );
      if (c1) {
        c1.fileIds = input.cover1FileIds;
        c1.technicalNarrative = input.technicalNarrative;
      }
      if (c2) {
        c2.fileIds = input.cover2FileIds;
        c2.financialTotal = input.financialTotal;
        c2.currency = input.currency ?? tender.currency;
      }
    }
    return structuredClone(proposal);
  },

  async submitProposal(tenderId, proposalId, input) {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const idemCacheKey = `${membership.organizationId}:${proposalId}:${input.idempotencyKey}`;
    const cached = submissionIdempotencyCache.get(idemCacheKey);
    if (cached) {
      return structuredClone(cached);
    }

    const tender = db.tenders.find((t) => t.id === tenderId);
    const proposal = db.proposals.find(
      (p) =>
        p.id === proposalId &&
        p.tenderId === tenderId &&
        p.vendorOrgId === membership.organizationId,
    );
    if (!tender || !proposal) throw makeError(404, 'NOT_FOUND', 'Proposal not found.');
    if (
      tender.status !== 'PUBLISHED' ||
      Date.now() >= new Date(tender.submissionDeadlineUtc).getTime()
    ) {
      throw makeError(409, 'DEADLINE_PASSED', 'Submission deadline has passed.');
    }
    if (input.acknowledgedTenderVersion !== tender.currentVersion) {
      throw makeError(
        409,
        'TENDER_VERSION_CHANGED',
        `Tender updated to v${tender.currentVersion}. Acknowledge the amendment before submitting.`,
      );
    }
    if (proposal.status !== 'DRAFT') {
      throw makeError(409, 'INVALID_STATE_TRANSITION', 'Proposal is already submitted.');
    }
    const allFileIds = proposal.activeVersion.envelopes.flatMap((e) => e.fileIds);
    if (allFileIds.length === 0) {
      throw makeError(
        422,
        'MISSING_ENVELOPE_DOCS',
        'Attach at least one scanned AVAILABLE document.',
      );
    }
    if (allFileIds.some((fid) => db.files.find((f) => f.id === fid)?.status !== 'AVAILABLE')) {
      throw makeError(
        422,
        'DOCUMENT_NOT_AVAILABLE',
        'All attached files must complete scanning (AVAILABLE) before submission.',
      );
    }

    const nowIso = new Date().toISOString();
    proposal.status = 'SUBMITTED';
    proposal.acknowledgedTenderVersion = tender.currentVersion;
    proposal.activeVersion.isImmutable = true;
    proposal.activeVersion.idempotencyKey = input.idempotencyKey;
    proposal.activeVersion.submittedAtUtc = nowIso;

    const receipt: SubmissionReceipt = {
      id: `rcpt-${Date.now()}`,
      proposalVersionId: proposal.activeVersion.id,
      tenderId: tender.id,
      tenderReference: tender.referenceCode,
      vendorOrgId: membership.organizationId,
      receiptCode: `RCPT-2026-${tender.referenceCode.slice(-3)}-${String(Math.floor(1000 + Math.random() * 8999))}`,
      bundleSha256: `a94a8fe5ccb19ba61c4c0873d391e987982fbbd3${Date.now().toString(16)}`,
      tenderVersion: tender.currentVersion,
      submittedAtUtc: nowIso,
    };
    proposal.receipt = receipt;
    tender.submittedCount = (tender.submittedCount ?? 0) + 1;

    // Ensure evaluation record tracks this submitted proposal when opened later
    let evalRecord = db.evaluations.find((e) => e.tenderId === tender.id);
    if (!evalRecord) {
      evalRecord = {
        tenderId: tender.id,
        assignments: [
          {
            id: `assign-${tender.id}-1`,
            tenderId: tender.id,
            membershipId: 'mem-evaluator-northstar',
            evaluatorName: 'Dr. Marcus Chen',
            status: 'ASSIGNED',
          },
        ],
        cover1Opened: false,
        cover2Opened: false,
        combinedOpened: false,
        techQualificationLocked: false,
        scores: [],
        results: [],
      };
      db.evaluations.push(evalRecord);
    }
    const finEnv = proposal.activeVersion.envelopes.find(
      (e) => e.envelopeType === 'COVER_2_FINANCIAL' || e.envelopeType === 'COMBINED',
    );
    evalRecord.results.push({
      proposalId: proposal.id,
      vendorRef: `PROPOSAL_${String.fromCharCode(65 + evalRecord.results.length)}`,
      vendorName: membership.organizationName,
      techStatus: 'PENDING',
      technicalScore: '0.00',
      financialScore: '0.00',
      compositeScore: '0.00',
      financialTotal: finEnv?.financialTotal ?? '0.00',
    });

    const result = { proposal: structuredClone(proposal), receipt: structuredClone(receipt) };
    submissionIdempotencyCache.set(idemCacheKey, result);
    recordAudit(
      'PROPOSAL_SUBMITTED',
      'Proposal',
      proposal.id,
      `Submitted binding proposal (${receipt.receiptCode}).`,
    );
    return structuredClone(result);
  },

  async withdrawProposal(tenderId, proposalId, reason): Promise<Proposal> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    const proposal = db.proposals.find(
      (p) =>
        p.id === proposalId &&
        p.tenderId === tenderId &&
        p.vendorOrgId === membership.organizationId,
    );
    if (!tender || !proposal) throw makeError(404, 'NOT_FOUND', 'Proposal not found.');
    if (
      tender.status !== 'PUBLISHED' ||
      Date.now() >= new Date(tender.submissionDeadlineUtc).getTime()
    ) {
      throw makeError(
        409,
        'DEADLINE_PASSED',
        'Withdrawals are locked after the submission deadline.',
      );
    }
    if (proposal.status !== 'SUBMITTED') {
      throw makeError(
        409,
        'INVALID_STATE_TRANSITION',
        'Only submitted proposals can be withdrawn.',
      );
    }
    proposal.status = 'WITHDRAWN';
    proposal.withdrawnAt = new Date().toISOString();
    proposal.withdrawalReason = reason;
    tender.submittedCount = Math.max(0, (tender.submittedCount ?? 1) - 1);
    recordAudit(
      'PROPOSAL_WITHDRAWN',
      'Proposal',
      proposal.id,
      `Withdrew proposal prior to cutoff.`,
    );
    return structuredClone(proposal);
  },

  async getSubmissionReceipt(tenderId, proposalId): Promise<SubmissionReceipt> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    requireNotPlatformAdmin(membership.role);
    const proposal = db.proposals.find((p) => p.id === proposalId && p.tenderId === tenderId);
    if (!proposal?.receipt || proposal.vendorOrgId !== membership.organizationId) {
      throw makeError(404, 'NOT_FOUND', 'Submission receipt not found.');
    }
    return structuredClone(proposal.receipt);
  },

  async openCombinedEnvelope(tenderId: string): Promise<Evaluation> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (
      !tender ||
      tender.buyerOrgId !== membership.organizationId ||
      membership.role !== 'PROCUREMENT_OFFICER'
    ) {
      throw makeError(403, 'FORBIDDEN', 'Only owning Procurement Officer can open bids.');
    }
    if (tender.envelopeMode !== 'SINGLE') {
      throw makeError(409, 'INVALID_MODE', 'Use open-technical for Two-Envelope tenders.');
    }
    tender.status = 'EVALUATION';
    const evalState = db.evaluations.find((e) => e.tenderId === tenderId)!;
    evalState.combinedOpened = true;
    db.proposals.forEach((p) => {
      if (p.tenderId === tenderId && p.status === 'SUBMITTED') {
        p.status = 'UNDER_EVALUATION';
        p.activeVersion.envelopes.forEach((env) => {
          if (env.envelopeType === 'COMBINED') env.sealState = 'OPENED_COMBINED';
        });
      }
    });
    recordAudit(
      'COMBINED_ENVELOPE_OPENED',
      'Tender',
      tender.referenceCode,
      'Opened single-envelope bids for evaluation.',
    );
    return structuredClone(evalState);
  },

  async openTechnicalEnvelope(tenderId: string): Promise<Evaluation> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (
      !tender ||
      tender.buyerOrgId !== membership.organizationId ||
      membership.role !== 'PROCUREMENT_OFFICER'
    ) {
      throw makeError(403, 'FORBIDDEN', 'Only owning Procurement Officer can open Cover 1.');
    }
    tender.status = 'EVALUATION';
    const evalState = db.evaluations.find((e) => e.tenderId === tenderId)!;
    evalState.cover1Opened = true;
    db.proposals.forEach((p) => {
      if (p.tenderId === tenderId && p.status === 'SUBMITTED') {
        p.status = 'UNDER_EVALUATION';
        p.activeVersion.envelopes.forEach((env) => {
          if (env.envelopeType === 'COVER_1_TECHNICAL') env.sealState = 'OPENED_TECHNICAL';
        });
      }
    });
    recordAudit(
      'TECHNICAL_ENVELOPE_OPENED',
      'Tender',
      tender.referenceCode,
      'Opened Cover 1 Technical envelopes.',
    );
    return structuredClone(evalState);
  },

  async qualifyTechnicalProposals(tenderId, decisions): Promise<Evaluation> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (
      !tender ||
      tender.buyerOrgId !== membership.organizationId ||
      membership.role !== 'PROCUREMENT_OFFICER'
    ) {
      throw makeError(
        403,
        'FORBIDDEN',
        'Only owning Procurement Officer can qualify technical bids.',
      );
    }
    const evalState = db.evaluations.find((e) => e.tenderId === tenderId);
    if (!evalState) throw makeError(404, 'NOT_FOUND', 'Evaluation not found.');
    const activeEvaluators = evalState.assignments.filter((a) => a.status !== 'RECUSED');
    const techCriteria =
      tender.versions[0]?.criteria.filter((c) => c.category === 'TECHNICAL') ?? [];
    for (const ev of activeEvaluators) {
      for (const res of evalState.results) {
        const submittedCount = evalState.scores.filter(
          (s) =>
            s.evaluatorAssignmentId === ev.id &&
            s.proposalId === res.proposalId &&
            s.status === 'SUBMITTED',
        ).length;
        if (techCriteria.length > 0 && submittedCount < techCriteria.length) {
          throw makeError(
            422,
            'INCOMPLETE_SCORES',
            `Active evaluator ${ev.evaluatorName} has not submitted all technical scores yet.`,
          );
        }
      }
    }

    decisions.forEach((d) => {
      const target = evalState.results.find((r) => r.proposalId === d.proposalId);
      if (target) {
        target.techStatus = d.techStatus;
        target.qualificationRationale = d.rationale;
      }
      if (d.techStatus === 'TECH_DISQUALIFIED') {
        const prop = db.proposals.find((p) => p.id === d.proposalId);
        prop?.activeVersion.envelopes.forEach((env) => {
          if (env.envelopeType === 'COVER_2_FINANCIAL') env.sealState = 'LOCKED_DISQUALIFIED';
        });
      }
    });
    evalState.techQualificationLocked = true;
    recordAudit(
      'TECH_QUALIFICATION_LOCKED',
      'Tender',
      tender.referenceCode,
      'Locked Technical Qualification decisions.',
    );
    return structuredClone(evalState);
  },

  async openFinancialEnvelope(tenderId: string): Promise<Evaluation> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (
      !tender ||
      tender.buyerOrgId !== membership.organizationId ||
      membership.role !== 'PROCUREMENT_OFFICER'
    ) {
      throw makeError(403, 'FORBIDDEN', 'Only owning Procurement Officer can unlock Cover 2.');
    }
    const evalState = db.evaluations.find((e) => e.tenderId === tenderId);
    if (!evalState?.techQualificationLocked) {
      throw makeError(
        409,
        'TECH_QUAL_INCOMPLETE',
        'Technical Qualification must be locked before unlocking Cover 2.',
      );
    }
    evalState.cover2Opened = true;
    const qualifiedIds = new Set(
      evalState.results.filter((r) => r.techStatus === 'TECH_QUALIFIED').map((r) => r.proposalId),
    );
    db.proposals.forEach((p) => {
      if (p.tenderId === tenderId && qualifiedIds.has(p.id)) {
        p.activeVersion.envelopes.forEach((env) => {
          if (env.envelopeType === 'COVER_2_FINANCIAL') env.sealState = 'OPENED_FINANCIAL';
        });
      }
    });

    // Compute L1 / QCBS rankings
    const qualifiedResults = evalState.results.filter((r) => r.techStatus === 'TECH_QUALIFIED');
    const minFin = Math.min(
      ...qualifiedResults.map((r) => Number(r.financialTotal ?? '999999999')),
    );
    const wT = Number(tender.versions[0]?.technicalWeight ?? '70') / 100;
    const wF = Number(tender.versions[0]?.financialWeight ?? '30') / 100;
    qualifiedResults.forEach((r) => {
      const fBid = Number(r.financialTotal ?? '0');
      const sF = fBid > 0 ? (100 * minFin) / fBid : 0;
      const sT = Number(r.technicalScore);
      const comp = tender.awardMethod === 'L1' ? sF : sT * wT + sF * wF;
      r.financialScore = sF.toFixed(2);
      r.compositeScore = comp.toFixed(2);
    });
    qualifiedResults
      .sort((a, b) =>
        tender.awardMethod === 'L1'
          ? Number(a.financialTotal ?? '0') - Number(b.financialTotal ?? '0')
          : Number(b.compositeScore) - Number(a.compositeScore),
      )
      .forEach((r, idx) => {
        r.rank = idx + 1;
      });

    recordAudit(
      'FINANCIAL_ENVELOPE_OPENED',
      'Tender',
      tender.referenceCode,
      'Unlocked Cover 2 Financial envelopes for qualified vendors.',
    );
    return structuredClone(evalState);
  },

  async getEvaluation(tenderId: string): Promise<Evaluation> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    requireNotPlatformAdmin(membership.role);
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (!tender || tender.buyerOrgId !== membership.organizationId) {
      throw makeError(404, 'NOT_FOUND', 'Evaluation not found.');
    }
    const evalState = db.evaluations.find((e) => e.tenderId === tenderId);
    if (!evalState) throw makeError(404, 'NOT_FOUND', 'Evaluation not initialized.');
    const cloned = structuredClone(evalState);

    if (membership.role === 'EVALUATOR') {
      const myAssignment = cloned.assignments.find((a) => a.membershipId === membership.id);
      if (!myAssignment) throw makeError(403, 'NOT_ASSIGNED', 'Not assigned to this evaluation.');
      if (myAssignment.status !== 'COI_CLEARED') {
        // Return only assignment status so COI gate renders without leaking proposals/scores
        cloned.results = [];
        cloned.scores = [];
        return cloned;
      }
      // Hide peer evaluator scores until evaluator has submitted their own scores
      const mySubmitted = cloned.scores.some(
        (s) => s.evaluatorAssignmentId === myAssignment.id && s.status === 'SUBMITTED',
      );
      if (!mySubmitted) {
        cloned.scores = cloned.scores.filter((s) => s.evaluatorAssignmentId === myAssignment.id);
      }
    }

    // Hide financialTotal until Cover 2 / Combined is opened
    const finAllowed =
      tender.envelopeMode === 'SINGLE' ? cloned.combinedOpened : cloned.cover2Opened;
    if (!finAllowed) {
      cloned.results = cloned.results.map((r) => ({ ...r, financialTotal: undefined }));
    }
    void stripProposalForBuyer;
    return cloned;
  },

  async assignEvaluator(tenderId: string, membershipId: string): Promise<Evaluation> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (
      !tender ||
      tender.buyerOrgId !== membership.organizationId ||
      membership.role !== 'PROCUREMENT_OFFICER'
    ) {
      throw makeError(403, 'FORBIDDEN', 'Unauthorized.');
    }
    const evalState = db.evaluations.find((e) => e.tenderId === tenderId);
    if (!evalState) throw makeError(404, 'NOT_FOUND', 'Evaluation not found.');
    const targetMem = db.memberships.find(
      (m) => m.id === membershipId && m.organizationId === tender.buyerOrgId,
    );
    if (!targetMem) throw makeError(404, 'NOT_FOUND', 'Evaluator membership not found.');
    if (!evalState.assignments.some((a) => a.membershipId === membershipId)) {
      evalState.assignments.push({
        id: `assign-${Date.now()}`,
        tenderId,
        membershipId,
        evaluatorName: targetMem.userFullName,
        status: 'ASSIGNED',
      });
    }
    return structuredClone(evalState);
  },

  async declareCoi(tenderId, input): Promise<Evaluation> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const evalState = db.evaluations.find((e) => e.tenderId === tenderId);
    if (!evalState) throw makeError(404, 'NOT_FOUND', 'Evaluation not found.');
    const assignment = evalState.assignments.find((a) => a.membershipId === membership.id);
    if (!assignment) throw makeError(403, 'NOT_ASSIGNED', 'You are not assigned to this tender.');
    assignment.coiDecision = input.decision;
    assignment.conflictDetails = input.conflictDetails;
    assignment.declaredAtUtc = new Date().toISOString();
    assignment.status = input.decision === 'NO_CONFLICT' ? 'COI_CLEARED' : 'RECUSED';
    recordAudit(
      'COI_DECLARED',
      'EvaluatorAssignment',
      assignment.id,
      `${membership.userFullName} declared ${input.decision} on ${tenderId}.`,
    );
    return this.getEvaluation(tenderId);
  },

  async submitScores(tenderId, proposalId, input): Promise<Evaluation> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    const evalState = db.evaluations.find((e) => e.tenderId === tenderId);
    if (!tender || !evalState) throw makeError(404, 'NOT_FOUND', 'Evaluation not found.');
    const assignment = evalState.assignments.find((a) => a.membershipId === membership.id);
    if (!assignment || assignment.status !== 'COI_CLEARED') {
      throw makeError(403, 'COI_REQUIRED', 'Clear Conflict of Interest before submitting scores.');
    }

    input.scores.forEach((entry) => {
      const idx = evalState.scores.findIndex(
        (s) =>
          s.proposalId === proposalId &&
          s.evaluatorAssignmentId === assignment.id &&
          s.criterionId === entry.criterionId,
      );
      const next = {
        proposalId,
        evaluatorAssignmentId: assignment.id,
        criterionId: entry.criterionId,
        scoreValue: entry.scoreValue,
        comment: entry.comment,
        status: input.submit ? ('SUBMITTED' as const) : ('DRAFT' as const),
      };
      if (idx >= 0) evalState.scores[idx] = next;
      else evalState.scores.push(next);
    });

    // Recompute normalized technical score (0–100) for proposal from active non-recused evaluators
    const criteria = tender.versions[0]?.criteria ?? [];
    const activeAssignments = evalState.assignments.filter((a) => a.status !== 'RECUSED');
    let evalSum = 0;
    let evalCount = 0;
    for (const a of activeAssignments) {
      const aScores = evalState.scores.filter(
        (s) => s.proposalId === proposalId && s.evaluatorAssignmentId === a.id,
      );
      if (aScores.length > 0) {
        let weighted = 0;
        for (const c of criteria) {
          const match = aScores.find((s) => s.criterionId === c.id);
          const raw = Number(match?.scoreValue ?? '0');
          const max = Number(c.maxScore || '100');
          const weight = Number(c.weight);
          weighted += (raw / max) * weight;
        }
        evalSum += weighted;
        evalCount += 1;
      }
    }
    const res = evalState.results.find((r) => r.proposalId === proposalId);
    if (res && evalCount > 0) {
      res.technicalScore = (evalSum / evalCount).toFixed(2);
    }
    if (input.submit) {
      recordAudit(
        'SCORE_SUBMITTED',
        'Proposal',
        proposalId,
        `Submitted technical evaluation scores.`,
      );
    }
    return this.getEvaluation(tenderId);
  },

  async getAward(tenderId: string): Promise<Award | null> {
    await applyScenarioGate();
    const tender = db.tenders.find((t) => t.id === tenderId);
    const award =
      db.awards.find((a) => a.tenderId === tenderId && a.status !== 'REVOKED') ??
      db.awards.find((a) => a.tenderId === tenderId) ??
      null;
    if (!award) return null;
    const role = db.memberships.find((m) => m.id === activeMembershipId)?.role ?? null;
    const orgId = db.memberships.find((m) => m.id === activeMembershipId)?.organizationId ?? null;
    if (
      award.status !== 'PUBLISHED' &&
      (role === 'PLATFORM_ADMIN' || orgId !== tender?.buyerOrgId)
    ) {
      return null;
    }
    return structuredClone(award);
  },

  async recommendAward(tenderId, input): Promise<Award> {
    await applyScenarioGate();
    const { user, membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (
      !tender ||
      tender.buyerOrgId !== membership.organizationId ||
      membership.role !== 'PROCUREMENT_OFFICER'
    ) {
      throw makeError(403, 'FORBIDDEN', 'Only owning Procurement Officer can recommend an award.');
    }
    const evalState = db.evaluations.find((e) => e.tenderId === tenderId);
    const chosen = evalState?.results.find((r) => r.proposalId === input.winningProposalId);
    if (!chosen) throw makeError(404, 'NOT_FOUND', 'Proposal evaluation result not found.');
    if (
      chosen.rank &&
      chosen.rank !== 1 &&
      (input.overrideJustification?.trim().length ?? 0) < 30
    ) {
      throw makeError(
        422,
        'OVERRIDE_JUSTIFICATION_REQUIRED',
        'Selecting a non-Rank-1 proposal requires a justification of at least 30 characters.',
      );
    }
    const org = db.organizations.find((o) => o.id === tender.buyerOrgId);
    const award: Award = {
      id: `award-${Date.now()}`,
      tenderId,
      winningProposalId: input.winningProposalId,
      winningVendorName: chosen.vendorName ?? chosen.vendorRef,
      recommendedByUserId: user.id,
      recommendedByName: user.fullName,
      status: 'RECOMMENDED',
      approvalMode: org?.awardApprovalMode ?? 'SINGLE_OFFICER',
      awardAmount: input.awardAmount,
      currency: input.currency,
      rationale: input.rationale,
      overrideJustification: input.overrideJustification,
      approvals: [],
    };
    db.awards = db.awards.filter((a) => a.tenderId !== tenderId);
    db.awards.unshift(award);
    recordAudit(
      'AWARD_RECOMMENDED',
      'Award',
      award.id,
      `Recommended ${award.winningVendorName} for ${tender.referenceCode}.`,
    );
    return structuredClone(award);
  },

  async approveAward(tenderId, awardId, decision, remarks): Promise<Award> {
    await applyScenarioGate();
    const { user, membership } = getAuthState();
    const award = db.awards.find((a) => a.id === awardId && a.tenderId === tenderId);
    if (!award) throw makeError(404, 'NOT_FOUND', 'Award not found.');
    const check = canUserApproveAward({
      approvalMode: award.approvalMode,
      recommendedByUserId: award.recommendedByUserId,
      currentUserId: user.id,
      currentRole: membership.role,
    });
    if (!check.allowed) {
      throw makeError(403, 'SELF_APPROVAL_FORBIDDEN', check.reason ?? 'Approval forbidden.');
    }
    award.approvals.push({
      id: `appr-${Date.now()}`,
      stepNumber: award.approvals.length + 1,
      approverUserId: user.id,
      approverName: user.fullName,
      approverRole: membership.role,
      decision,
      remarks,
      decidedAtUtc: new Date().toISOString(),
    });
    award.status = decision === 'APPROVED' ? 'APPROVED' : 'REVOKED';
    recordAudit(`AWARD_${decision}`, 'Award', award.id, `${user.fullName} recorded ${decision}.`);
    return structuredClone(award);
  },

  async publishAward(tenderId, awardId, publicSummary): Promise<Award> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    const award = db.awards.find((a) => a.id === awardId && a.tenderId === tenderId);
    if (!tender || !award) throw makeError(404, 'NOT_FOUND', 'Award not found.');
    if (
      tender.buyerOrgId !== membership.organizationId ||
      membership.role !== 'PROCUREMENT_OFFICER'
    ) {
      throw makeError(403, 'FORBIDDEN', 'Only owning Procurement Officer can publish award.');
    }
    if (award.status !== 'APPROVED') {
      throw makeError(409, 'AWARD_NOT_APPROVED', 'Award must be APPROVED before publication.');
    }
    const nowIso = new Date().toISOString();
    award.status = 'PUBLISHED';
    award.publication = {
      id: `pub-${Date.now()}`,
      winningVendorName: award.winningVendorName,
      awardAmount: award.awardAmount,
      currency: award.currency,
      awardDateUtc: nowIso,
      publicSummary,
      publishedAtUtc: nowIso,
    };
    tender.status = 'AWARDED';
    db.proposals.forEach((p) => {
      if (p.tenderId === tenderId && p.status !== 'WITHDRAWN') {
        p.status = p.id === award.winningProposalId ? 'SELECTED' : 'UNSUCCESSFUL';
      }
    });
    recordAudit(
      'AWARD_PUBLISHED',
      'Award',
      award.id,
      `Published Award Notice for ${tender.referenceCode}.`,
    );
    return structuredClone(award);
  },

  async revokeAward(tenderId, awardId, reason): Promise<Award> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    const tender = db.tenders.find((t) => t.id === tenderId);
    const award = db.awards.find((a) => a.id === awardId && a.tenderId === tenderId);
    if (!tender || !award) throw makeError(404, 'NOT_FOUND', 'Award not found.');
    if (
      tender.buyerOrgId !== membership.organizationId ||
      !['PROCUREMENT_OFFICER', 'ORG_ADMIN'].includes(membership.role)
    ) {
      throw makeError(403, 'FORBIDDEN', 'Unauthorized.');
    }
    if (reason.trim().length < 20) {
      throw makeError(422, 'REASON_TOO_SHORT', 'Revocation reason must be at least 20 characters.');
    }
    award.status = 'REVOKED';
    award.revocationReason = reason.trim();
    if (tender.status === 'AWARDED') tender.status = 'EVALUATION';
    recordAudit('AWARD_REVOKED', 'Award', award.id, `Revoked award: ${reason.trim()}`);
    return structuredClone(award);
  },

  async listAiJobsForTender(tenderId: string): Promise<AiJob[]> {
    await applyScenarioGate();
    const role = db.memberships.find((m) => m.id === activeMembershipId)?.role ?? null;
    if (role === 'PLATFORM_ADMIN') {
      requireNotPlatformAdmin(role);
    }
    const tender = db.tenders.find((t) => t.id === tenderId);
    if (!tender) return [];
    const evalState = db.evaluations.find((e) => e.tenderId === tenderId);
    return structuredClone(
      db.aiJobs
        .filter((j) => j.tenderId === tenderId)
        .filter((j) => {
          if (j.jobType === 'TENDER_SUMMARY' && tender.status !== 'DRAFT') return true;
          if (!role || role === 'VENDOR') return false;
          if (j.jobType === 'PROPOSAL_COMPARISON') {
            if (role === 'EVALUATOR') {
              const a = evalState?.assignments.find((x) => x.membershipId === activeMembershipId);
              return Boolean(a && a.status === 'COI_CLEARED');
            }
          }
          return true;
        }),
    );
  },

  async requestAiJob(input: {
    jobType: AiJobType;
    tenderId: string;
    tenderVersionNumber: number;
    idempotencyKey: string;
  }): Promise<AiJob> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    requireNotPlatformAdmin(membership.role);
    const tender = db.tenders.find((t) => t.id === input.tenderId);
    if (!tender) throw makeError(404, 'NOT_FOUND', 'Tender not found.');
    if (input.jobType === 'PROPOSAL_COMPARISON') {
      const evalState = db.evaluations.find((e) => e.tenderId === tender.id);
      if (tender.status !== 'EVALUATION') {
        throw makeError(
          403,
          'AI_CONFIDENTIALITY_BLOCKED',
          'AI Comparison requires Tender status Evaluation.',
        );
      }
      if (membership.role === 'EVALUATOR') {
        const assign = evalState?.assignments.find((a) => a.membershipId === membership.id);
        if (!assign || assign.status !== 'COI_CLEARED') {
          throw makeError(
            403,
            'COI_REQUIRED',
            'Clear Conflict of Interest before requesting AI Comparison.',
          );
        }
      }
    }
    const reusable = db.aiJobs.find(
      (j) =>
        j.tenderId === tender.id &&
        j.jobType === input.jobType &&
        j.tenderVersionNumber === input.tenderVersionNumber &&
        j.status !== 'FAILED',
    );
    if (reusable) return structuredClone(reusable);

    const job: AiJob = {
      id: `ai-${Date.now()}`,
      organizationId: tender.buyerOrgId,
      organizationName: tender.buyerOrgName,
      tenderId: tender.id,
      tenderReference: tender.referenceCode,
      tenderVersionNumber: input.tenderVersionNumber,
      jobType: input.jobType,
      status: 'QUEUED',
      modelName: 'gpt-4o-2024-08-06',
      promptVersion: 'v1',
      tokenInput: 0,
      tokenOutput: 0,
      estimatedCostUsd: '0.000000',
      createdAt: new Date().toISOString(),
    };
    db.aiJobs.unshift(job);

    // Simulate nonterminal progression QUEUED -> PROCESSING -> NEEDS_REVIEW
    setTimeout(() => {
      job.status = 'PROCESSING';
    }, 300);
    setTimeout(() => {
      job.status = 'NEEDS_REVIEW';
      job.tokenInput = 31_400;
      job.tokenOutput = 2_650;
      job.estimatedCostUsd = '0.145000';
      job.completedAt = new Date().toISOString();
      job.result = {
        id: `aires-${Date.now()}`,
        reviewStatus: 'PENDING_REVIEW',
        summaryPayload:
          input.jobType === 'TENDER_SUMMARY'
            ? {
                executiveOverview: `Generated summary for ${tender.referenceCode}: ${tender.title}.`,
                scopeHighlights: [tender.versions[0]?.scopeSummary ?? 'See tender scope PDF.'],
                keyDeadlines: [
                  { label: 'Submission Deadline', value: tender.submissionDeadlineUtc },
                ],
                ambiguities: ['Verify statutory bid validity period in source PDF.'],
              }
            : undefined,
        extractedRequirements:
          input.jobType === 'ELIGIBILITY_EXTRACTION'
            ? [
                {
                  id: `ext-${Date.now()}`,
                  code: 'ELIG-AI-NEW',
                  category: 'CERTIFICATION',
                  title: 'ISO/IEC 27001 or Equivalent Quality Assurance Certificate',
                  mandatory: true,
                  confirmationStatus: 'DRAFT_AI',
                  documentVersion: tender.currentVersion,
                  pageNumber: 6,
                  sectionHeading: '§2.1 Compliance',
                  evidenceExcerpt:
                    'Bidders must enclose current quality & security certifications.',
                  uncertaintyStatus: 'CERTAIN',
                },
              ]
            : undefined,
        comparisonRows:
          input.jobType === 'PROPOSAL_COMPARISON'
            ? [
                {
                  criterionId: tender.versions[0]?.criteria[0]?.id ?? 'crit-1',
                  criterionTitle:
                    tender.versions[0]?.criteria[0]?.title ?? 'Technical Architecture',
                  vendorReference: 'PROPOSAL_A',
                  evidenceStatus: 'FOUND',
                  uncertaintyStatus: 'LOW',
                  observation:
                    'Technical compliance documented in Cover 1 attachment (Cover 2 excluded).',
                },
              ]
            : undefined,
        evidences: [],
      };
    }, 900);

    recordAudit(
      'AI_JOB_QUEUED',
      'AiJob',
      job.id,
      `Queued ${input.jobType} for ${tender.referenceCode}.`,
    );
    return structuredClone(job);
  },

  async getAiJob(jobId: string): Promise<AiJob> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    requireNotPlatformAdmin(membership.role);
    const job = db.aiJobs.find((j) => j.id === jobId);
    if (!job) throw makeError(404, 'NOT_FOUND', 'AI job not found.');
    return structuredClone(job);
  },

  async reviewAiJob(jobId, status, notes): Promise<AiJob> {
    await applyScenarioGate();
    const { user, membership } = getAuthState();
    requireNotPlatformAdmin(membership.role);
    const job = db.aiJobs.find((j) => j.id === jobId);
    if (!job?.result) throw makeError(404, 'NOT_FOUND', 'AI result not found.');
    job.result.reviewStatus = status;
    job.result.reviewedByName = user.fullName;
    job.result.reviewNotes = notes;
    job.result.reviewedAt = new Date().toISOString();
    job.status = 'COMPLETED';
    recordAudit(
      `AI_RESULT_${status}`,
      'AiJob',
      job.id,
      `${user.fullName} marked AI result ${status}.`,
    );
    return structuredClone(job);
  },

  async getAdminAiTelemetry() {
    await applyScenarioGate();
    const { membership } = getAuthState();
    if (membership.role !== 'PLATFORM_ADMIN') {
      throw makeError(403, 'FORBIDDEN', 'Platform Administrator access required.');
    }
    const jobs = db.aiJobs.map((j) => {
      const { result: _omitted, ...metadataOnly } = j;
      void _omitted;
      return structuredClone(metadataOnly);
    });
    const tokenInput = jobs.reduce((acc, j) => acc + j.tokenInput, 0);
    const tokenOutput = jobs.reduce((acc, j) => acc + j.tokenOutput, 0);
    const totalCost = jobs.reduce((acc, j) => acc + Number(j.estimatedCostUsd), 0);
    return {
      totals: {
        jobCount: jobs.length,
        tokenInput,
        tokenOutput,
        estimatedCostUsd: totalCost.toFixed(4),
      },
      jobs,
    };
  },

  async getHealthReady() {
    await applyScenarioGate();
    return {
      db: 'up (mock)',
      s3: 'up (mock)',
      outboxLagSec: 0.4,
      activeOrgs: db.organizations.filter((o) => o.status === 'ACTIVE').length,
    };
  },

  async listNotifications(): Promise<Notification[]> {
    await applyScenarioGate();
    const { user } = getAuthState();
    return structuredClone(
      db.notifications.filter((n) => n.recipientUserId === user.id || n.recipientUserId === 'all'),
    );
  },

  async markNotificationRead(id: string): Promise<Notification> {
    await applyScenarioGate();
    const { user } = getAuthState();
    const n = db.notifications.find((item) => item.id === id && item.recipientUserId === user.id);
    if (!n) throw makeError(404, 'NOT_FOUND', 'Notification not found.');
    n.readAt = new Date().toISOString();
    return structuredClone(n);
  },

  async listAuditEvents(params): Promise<AuditEvent[]> {
    await applyScenarioGate();
    const { membership } = getAuthState();
    let list = [...db.auditEvents];
    if (membership.role === 'PLATFORM_ADMIN') {
      list = list.filter((e) => ['Organization', 'Session', 'Security'].includes(e.resourceType));
    } else if (membership.role === 'VENDOR') {
      list = list.filter((e) => e.organizationId === membership.organizationId);
    } else {
      list = list.filter((e) => e.organizationId === membership.organizationId);
    }
    if (params?.tenderId) {
      list = list.filter((e) => e.resourceId.includes(params.tenderId!));
    }
    if (params?.action && params.action !== 'ALL') {
      list = list.filter((e) => e.action === params.action);
    }
    return structuredClone(list);
  },
};
