import type {
  ApiErrorPayload,
  AuditEvent,
  Award,
  Evaluation,
  Membership,
  Notification,
  Organization,
  PaginatedResponse,
  Proposal,
  SessionRecord,
  StoredFile,
  SubmissionReceipt,
  Tender,
  VendorProfile,
} from '../../types/domain';
import type { AuthContextPayload, TenderQueryParams, TenderlyApiClient } from './tenderlyApi';

export class ApiClientError extends Error {
  readonly statusCode: number;
  readonly errorCode: string;
  readonly requestId: string;

  constructor(payload: ApiErrorPayload) {
    super(payload.message);
    this.name = 'ApiClientError';
    this.statusCode = payload.statusCode;
    this.errorCode = payload.errorCode;
    this.requestId = payload.requestId;
  }
}

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|; )${escaped}=([^;]*)`).exec(document.cookie);
  return match?.[1] ? decodeURIComponent(match[1]) : undefined;
}

function notImplementedPhaseError(feature: string, targetPhase: string): ApiClientError {
  return new ApiClientError({
    statusCode: 501,
    errorCode: 'PHASE_NOT_IMPLEMENTED',
    message: `${feature} requires ${targetPhase} backend endpoints. Keep VITE_API_MODE=mock to explore the complete simulated workflow.`,
    requestId: 'client-501',
    timestamp: new Date().toISOString(),
  });
}

/**
 * Real HTTP API client aligned with NestJS `/api/v1` endpoints.
 * Phase 5 connects Auth, Sessions, Password Reset, Organizations, Memberships,
 * Vendors, S3 Storage foundations, Audit Events, Notifications, Health, and Admin AI Telemetry.
 * Phase 6–8 endpoints fail explicitly with 501 PHASE_NOT_IMPLEMENTED (zero silent mock fallback).
 */
export function createHttpApiClient(baseUrl = '/api/v1'): TenderlyApiClient {
  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const method = (init?.method ?? 'GET').toUpperCase();
    const isUnsafe = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
    const csrfToken = isUnsafe ? readCookie('tenderly_csrf') : undefined;

    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        ...init,
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Request-Id': crypto.randomUUID(),
          ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
          ...(init?.headers ?? {}),
        },
      });
    } catch {
      throw new ApiClientError({
        statusCode: 0,
        errorCode: 'NETWORK_FAILURE',
        message: 'Unable to reach the Tenderly API server. Check network or backend availability.',
        requestId: 'network-error',
        timestamp: new Date().toISOString(),
      });
    }

    if (!response.ok) {
      const body = (await response.json().catch(() => ({
        statusCode: response.status,
        errorCode: 'HTTP_ERROR',
        message: response.statusText || 'Request failed',
        requestId: 'unknown',
        timestamp: new Date().toISOString(),
      }))) as ApiErrorPayload;
      throw new ApiClientError(body);
    }

    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  }

  return {
    isMockMode: false,

    // Auth & Sessions
    login(input) {
      return request<AuthContextPayload>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    refresh(input) {
      return request<AuthContextPayload>('/auth/refresh', {
        method: 'POST',
        body: JSON.stringify(input ?? {}),
      });
    },
    logout() {
      return request<void>('/auth/logout', { method: 'POST', body: '{}' });
    },
    getMe() {
      return request<AuthContextPayload>('/auth/me');
    },
    getSessions() {
      return request<SessionRecord[]>('/auth/sessions');
    },
    revokeSession(sessionId) {
      return request<void>(`/auth/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
      });
    },
    requestPasswordReset(email) {
      return request<{ message: string }>('/auth/password-reset/request', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
    },

    // Organizations & Memberships
    registerOrganization(input) {
      return request<{ organization: Organization; message: string }>('/organizations', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    listOrganizations(params) {
      const qs = new URLSearchParams();
      if (params?.status) qs.set('status', params.status);
      if (params?.q) qs.set('q', params.q);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return request<PaginatedResponse<Organization>>(`/organizations${suffix}`);
    },
    updateOrganizationStatus(orgId, status, reason) {
      return request<Organization>(`/organizations/${encodeURIComponent(orgId)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, ...(reason ? { reason } : {}) }),
      });
    },
    updateOrganizationSettings(orgId, settings) {
      return request<Organization>(`/organizations/${encodeURIComponent(orgId)}/settings`, {
        method: 'PATCH',
        body: JSON.stringify(settings),
      });
    },
    listMemberships(orgId) {
      return request<Membership[]>(`/organizations/${encodeURIComponent(orgId)}/memberships`);
    },
    inviteMember(orgId, input) {
      return request<Membership>(`/organizations/${encodeURIComponent(orgId)}/memberships`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    updateMemberRole(orgId, membershipId, role) {
      return request<Membership>(
        `/organizations/${encodeURIComponent(orgId)}/memberships/${encodeURIComponent(membershipId)}/role`,
        {
          method: 'PATCH',
          body: JSON.stringify({ role }),
        },
      );
    },
    deactivateMember(orgId, membershipId) {
      return request<void>(
        `/organizations/${encodeURIComponent(orgId)}/memberships/${encodeURIComponent(membershipId)}`,
        { method: 'DELETE' },
      );
    },

    // Vendor Profile & Vault
    getVendorProfile() {
      return request<{ profile: VendorProfile; vaultFiles: StoredFile[] }>('/vendors/profile');
    },
    updateVendorProfile(input) {
      const body = {
        ...(input.categories !== undefined ? { categories: input.categories } : {}),
        ...(input.summary !== undefined ? { summary: input.summary } : {}),
        ...(input.annualTurnover !== undefined ? { annualTurnover: input.annualTurnover } : {}),
        ...(input.currency !== undefined ? { currency: input.currency } : {}),
      };
      return request<VendorProfile>('/vendors/profile', {
        method: 'PUT',
        body: JSON.stringify(body),
      });
    },

    // Documents (Private S3 Foundation)
    async requestUpload(input) {
      const res = await request<{ file: StoredFile; presignedPutUrl: string }>(
        '/documents/upload-requests',
        {
          method: 'POST',
          body: JSON.stringify(input),
        },
      );
      return { ...res.file, presignedPutUrl: res.presignedPutUrl };
    },
    confirmUpload(fileId) {
      return request<StoredFile>(`/documents/${encodeURIComponent(fileId)}/confirm`, {
        method: 'POST',
        body: '{}',
      });
    },
    retryDocumentScan(fileId) {
      return request<StoredFile>(`/documents/${encodeURIComponent(fileId)}/retry-scan`, {
        method: 'POST',
        body: '{}',
      });
    },
    getDocumentStatus(fileId) {
      return request<StoredFile>(`/documents/${encodeURIComponent(fileId)}/status`);
    },
    listDocumentsByIds(fileIds) {
      if (fileIds.length === 0) return Promise.resolve([]);
      return request<StoredFile[]>(`/documents?ids=${encodeURIComponent(fileIds.join(','))}`);
    },
    requestDownloadUrl(fileId) {
      return request<{ downloadUrl: string; expiresInSeconds: number }>(
        `/documents/${encodeURIComponent(fileId)}/download-url`,
        { method: 'POST', body: '{}' },
      );
    },

    // Notifications, Audit, Telemetry & Health
    listNotifications() {
      return request<Notification[]>('/notifications');
    },
    markNotificationRead(id) {
      return request<Notification>(`/notifications/${encodeURIComponent(id)}/read`, {
        method: 'PATCH',
        body: '{}',
      });
    },
    async listAuditEvents(params) {
      const qs = new URLSearchParams();
      if (params?.tenderId) qs.set('tenderId', params.tenderId);
      if (params?.action) qs.set('action', params.action);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const page = await request<PaginatedResponse<AuditEvent>>(`/audit-events${suffix}`);
      return page.data;
    },
    getAdminAiTelemetry() {
      return request('/admin/ai-telemetry');
    },
    getHealthReady() {
      return request('/health/ready');
    },
    listPublicBuyers() {
      return request<Array<{ id: string; name: string }>>('/organizations/directory/buyers');
    },

    // Phase 6: Tenders, Amendments, Clarifications
    listTenders(params?: TenderQueryParams) {
      const qs = new URLSearchParams();
      if (params?.scope) qs.set('scope', params.scope);
      if (params?.q) qs.set('q', params.q);
      if (params?.category && params.category !== 'ALL') qs.set('category', params.category);
      if (params?.buyerOrgId && params?.buyerOrgId !== 'ALL')
        qs.set('buyerOrgId', params.buyerOrgId);
      if (params?.status && params.status !== 'ALL') qs.set('status', params.status);
      if (params?.closingBefore) qs.set('closingBefore', params.closingBefore);
      if (params?.sortBy) qs.set('sortBy', params.sortBy);
      if (params?.sortOrder) qs.set('sortOrder', params.sortOrder);
      if (params?.page) qs.set('page', String(params.page));
      if (params?.limit) qs.set('limit', String(params.limit));
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return request(`/tenders${suffix}`);
    },
    getTender(tenderId) {
      return request(`/tenders/${encodeURIComponent(tenderId)}`);
    },
    createTenderDraft(input) {
      return request('/tenders', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    updateTenderDraft(tenderId, input) {
      return request(`/tenders/${encodeURIComponent(tenderId)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
    },
    publishTender(tenderId) {
      return request(`/tenders/${encodeURIComponent(tenderId)}/publish`, {
        method: 'POST',
        body: '{}',
      });
    },
    amendTender(tenderId, input) {
      return request(`/tenders/${encodeURIComponent(tenderId)}/amendments`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    closeSubmissions(tenderId) {
      return request(`/tenders/${encodeURIComponent(tenderId)}/close-submissions`, {
        method: 'POST',
        body: '{}',
      });
    },
    cancelTender(tenderId, reason) {
      return request(`/tenders/${encodeURIComponent(tenderId)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
    },
    listClarifications(tenderId) {
      return request(`/tenders/${encodeURIComponent(tenderId)}/clarifications`);
    },
    submitClarification(tenderId, questionText) {
      return request(`/tenders/${encodeURIComponent(tenderId)}/clarifications`, {
        method: 'POST',
        body: JSON.stringify({ questionText }),
      });
    },
    answerClarification(tenderId, questionId, answerText) {
      return request(
        `/tenders/${encodeURIComponent(tenderId)}/clarifications/${encodeURIComponent(questionId)}/answer`,
        {
          method: 'POST',
          body: JSON.stringify({ answerText }),
        },
      );
    },

    // Phase 7: Proposals, Sealed Bidding, Evaluation & Awards
    getMyProposal(tenderId) {
      return request<Proposal | null>(`/tenders/${encodeURIComponent(tenderId)}/proposals/mine`);
    },
    listVendorProposals() {
      return request<Array<{ tender: Tender; proposal: Proposal }>>('/proposals/mine');
    },
    createProposalDraft(tenderId, acknowledgedTenderVersion) {
      return request<Proposal>(`/tenders/${encodeURIComponent(tenderId)}/proposals`, {
        method: 'POST',
        body: JSON.stringify({ acknowledgedTenderVersion }),
      });
    },
    updateProposalDraft(tenderId, proposalId, input) {
      return request<Proposal>(
        `/tenders/${encodeURIComponent(tenderId)}/proposals/${encodeURIComponent(proposalId)}`,
        {
          method: 'PUT',
          body: JSON.stringify(input),
        },
      );
    },
    submitProposal(tenderId, proposalId, input) {
      return request<{ proposal: Proposal; receipt: SubmissionReceipt }>(
        `/tenders/${encodeURIComponent(tenderId)}/proposals/${encodeURIComponent(proposalId)}/submit`,
        {
          method: 'POST',
          headers: { 'Idempotency-Key': input.idempotencyKey },
          body: JSON.stringify(input),
        },
      );
    },
    withdrawProposal(tenderId, proposalId, reason) {
      return request<Proposal>(
        `/tenders/${encodeURIComponent(tenderId)}/proposals/${encodeURIComponent(proposalId)}/withdraw`,
        {
          method: 'POST',
          body: JSON.stringify({ reason }),
        },
      );
    },
    getSubmissionReceipt(tenderId, proposalId) {
      return request<SubmissionReceipt>(
        `/tenders/${encodeURIComponent(tenderId)}/proposals/${encodeURIComponent(proposalId)}/receipt`,
      );
    },
    openCombinedEnvelope(tenderId) {
      return request<Evaluation>(
        `/tenders/${encodeURIComponent(tenderId)}/envelopes/open-combined`,
        { method: 'POST', body: '{}' },
      );
    },
    openTechnicalEnvelope(tenderId) {
      return request<Evaluation>(
        `/tenders/${encodeURIComponent(tenderId)}/envelopes/open-technical`,
        { method: 'POST', body: '{}' },
      );
    },
    qualifyTechnicalProposals(tenderId, decisions) {
      return request<Evaluation>(
        `/tenders/${encodeURIComponent(tenderId)}/envelopes/qualify-technical`,
        {
          method: 'POST',
          body: JSON.stringify({ decisions }),
        },
      );
    },
    openFinancialEnvelope(tenderId) {
      return request<Evaluation>(
        `/tenders/${encodeURIComponent(tenderId)}/envelopes/open-financial`,
        { method: 'POST', body: '{}' },
      );
    },
    getEvaluation(tenderId) {
      return request<Evaluation>(`/tenders/${encodeURIComponent(tenderId)}/evaluation`);
    },
    assignEvaluator(tenderId, membershipId) {
      return request<Evaluation>(`/tenders/${encodeURIComponent(tenderId)}/evaluators`, {
        method: 'POST',
        body: JSON.stringify({ membershipId }),
      });
    },
    declareCoi(tenderId, input) {
      return request<Evaluation>(`/tenders/${encodeURIComponent(tenderId)}/coi-declaration`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    submitScores(tenderId, proposalId, input) {
      return request<Evaluation>(
        `/tenders/${encodeURIComponent(tenderId)}/proposals/${encodeURIComponent(proposalId)}/scores`,
        {
          method: 'PUT',
          body: JSON.stringify(input),
        },
      );
    },
    getAward(tenderId) {
      return request<Award | null>(`/tenders/${encodeURIComponent(tenderId)}/award`);
    },
    recommendAward(tenderId, input) {
      return request<Award>(`/tenders/${encodeURIComponent(tenderId)}/awards`, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    approveAward(tenderId, awardId, decision, remarks) {
      return request<Award>(
        `/tenders/${encodeURIComponent(tenderId)}/awards/${encodeURIComponent(awardId)}/approve`,
        {
          method: 'POST',
          body: JSON.stringify({ decision, remarks }),
        },
      );
    },
    publishAward(tenderId, awardId, publicSummary) {
      return request<Award>(
        `/tenders/${encodeURIComponent(tenderId)}/awards/${encodeURIComponent(awardId)}/publish`,
        {
          method: 'POST',
          body: JSON.stringify({ publicSummary }),
        },
      );
    },
    revokeAward(tenderId, awardId, reason) {
      return request<Award>(
        `/tenders/${encodeURIComponent(tenderId)}/awards/${encodeURIComponent(awardId)}/revoke`,
        {
          method: 'POST',
          body: JSON.stringify({ reason }),
        },
      );
    },

    // Explicit Phase 8 AI deferred boundary (no silent mock fallback)
    listAiJobsForTender: () => Promise.reject(notImplementedPhaseError('AI jobs', 'Phase 8')),
    requestAiJob: () => Promise.reject(notImplementedPhaseError('AI processing', 'Phase 8')),
    getAiJob: () => Promise.reject(notImplementedPhaseError('AI job status', 'Phase 8')),
    reviewAiJob: () => Promise.reject(notImplementedPhaseError('AI human review', 'Phase 8')),
  };
}
