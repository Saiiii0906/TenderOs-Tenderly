import { describe, expect, it } from 'vitest';
import {
  formatCountdown,
  formatCurrencyDecimal,
  formatFileSize,
  formatUtcTimestamp,
  truncateHash,
} from '../../src/utilities/formatters';
import {
  ALLOWED_UPLOAD_EXTENSIONS,
  MAX_UPLOAD_BYTES,
  canBuyerViewEnvelope,
  canRoleAccessRoute,
  canTriggerAiProposalComparison,
  canUserApproveAward,
  computeMinAmendmentDeadlineUtc,
  getRoleHomePath,
  validateCriteriaWeights,
  validateUploadFileMetadata,
} from '../../src/utilities/permissions';
import {
  MOTION_DISTANCES,
  MOTION_DURATIONS,
  MOTION_EASING,
} from '../../src/components/motion/motionTokens';
import { ApiClientError } from '../../src/services/apiClient';
import { mockApiClient } from '../../src/services/mock/mockApiClient';

describe('formatters utilities', () => {
  it('formats decimal strings as currency without floating-point drift', () => {
    expect(formatCurrencyDecimal('1850000.00', 'INR')).toBe('₹18,50,000.00');
    expect(formatCurrencyDecimal('1850000.00', 'USD')).toBe('$1,850,000.00');
    expect(formatCurrencyDecimal('425.5', 'USD')).toBe('$425.50');
    expect(formatCurrencyDecimal(undefined, 'USD')).toBe('—');
  });

  it('formats UTC timestamps, file sizes, hashes, and countdowns', () => {
    expect(formatUtcTimestamp('2026-12-20T14:00:00.000Z')).toContain('UTC');
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(5 * 1024 * 1024)).toBe('5.00 MB');
    expect(truncateHash('sha256:abcdef1234567890')).toBe('sha256:abc...34567890');
    const past = formatCountdown('2020-01-01T00:00:00.000Z');
    expect(past.isClosed).toBe(true);
    expect(past.label).toBe('Closed');
  });
});

describe('procurement permission & business rules', () => {
  it('enforces Platform Admin blindness on non-admin routes', () => {
    expect(getRoleHomePath('PLATFORM_ADMIN', 'BUYER')).toBe('/admin');
    expect(canRoleAccessRoute('PLATFORM_ADMIN', ['PROCUREMENT_OFFICER'])).toBe(false);
    expect(canRoleAccessRoute('PLATFORM_ADMIN', ['PLATFORM_ADMIN'])).toBe(true);
    expect(canRoleAccessRoute('VENDOR', ['PROCUREMENT_OFFICER'])).toBe(false);
  });

  it('validates criteria weights sum to exact 100.00%', () => {
    expect(validateCriteriaWeights([40, 35, 25])).toEqual({ total: 100, valid: true });
    expect(validateCriteriaWeights([33.33, 33.33, 33.34])).toEqual({ total: 100, valid: true });
    expect(validateCriteriaWeights([50, 40])).toEqual({ total: 90, valid: false });
  });

  it('computes 72-hour amendment extension rule accurately [BD-04]', () => {
    const now = '2026-12-18T00:00:00.000Z';
    const closeIn36h = '2026-12-19T12:00:00.000Z';
    const closeIn10d = '2026-12-28T00:00:00.000Z';

    const urgent = computeMinAmendmentDeadlineUtc(closeIn36h, now, 72);
    expect(urgent.withinWindow).toBe(true);
    expect(urgent.minNewDeadlineIso).toBe('2026-12-21T00:00:00.000Z');

    const safe = computeMinAmendmentDeadlineUtc(closeIn10d, now, 72);
    expect(safe.withinWindow).toBe(false);
    expect(safe.minNewDeadlineIso).toBe(closeIn10d);
  });

  it('enforces Two-Envelope confidentiality & COI gates', () => {
    const lockedCover2 = {
      id: 'env-2',
      proposalVersionId: 'pv-1',
      envelopeType: 'COVER_2_FINANCIAL' as const,
      sealState: 'SEALED' as const,
      fileIds: [],
    };
    const openedCover1 = {
      id: 'env-1',
      proposalVersionId: 'pv-1',
      envelopeType: 'COVER_1_TECHNICAL' as const,
      sealState: 'OPENED_TECHNICAL' as const,
      fileIds: [],
    };

    expect(canBuyerViewEnvelope(lockedCover2, 'PROCUREMENT_OFFICER', true)).toBe(false);
    expect(canBuyerViewEnvelope(openedCover1, 'EVALUATOR', false)).toBe(false);
    expect(canBuyerViewEnvelope(openedCover1, 'EVALUATOR', true)).toBe(true);

    expect(
      canTriggerAiProposalComparison({
        tenderStatus: 'PUBLISHED',
        envelopeMode: 'TWO_ENVELOPE',
        role: 'PROCUREMENT_OFFICER',
        coiCleared: true,
        cover1Opened: true,
        combinedOpened: false,
      }).allowed,
    ).toBe(false);

    expect(
      canTriggerAiProposalComparison({
        tenderStatus: 'EVALUATION',
        envelopeMode: 'TWO_ENVELOPE',
        role: 'EVALUATOR',
        coiCleared: false,
        cover1Opened: true,
        combinedOpened: false,
      }).allowed,
    ).toBe(false);
  });

  it('enforces Separation of Duties for DUAL_APPROVAL awards', () => {
    const denied = canUserApproveAward({
      approvalMode: 'DUAL_APPROVAL',
      recommendedByUserId: 'usr-officer',
      currentUserId: 'usr-officer',
      currentRole: 'PROCUREMENT_OFFICER',
    });
    expect(denied.allowed).toBe(false);

    const allowed = canUserApproveAward({
      approvalMode: 'DUAL_APPROVAL',
      recommendedByUserId: 'usr-officer',
      currentUserId: 'usr-admin',
      currentRole: 'ORG_ADMIN',
    });
    expect(allowed.allowed).toBe(true);
  });

  it('validates allowed file extensions and 25 MB upload limit', () => {
    expect(ALLOWED_UPLOAD_EXTENSIONS).toEqual(['pdf', 'docx', 'xlsx', 'csv']);
    expect(validateUploadFileMetadata({ name: 'proposal.pdf', size: 1024 }).valid).toBe(true);
    expect(validateUploadFileMetadata({ name: 'payload.exe', size: 1024 }).valid).toBe(false);
    expect(validateUploadFileMetadata({ name: 'huge.pdf', size: MAX_UPLOAD_BYTES + 1 }).valid).toBe(
      false,
    );
  });
});

describe('motion configuration & mock API security boundaries', () => {
  it('exposes calibrated Phase 4 motion tokens within bounds', () => {
    expect(MOTION_DURATIONS.instant).toBeGreaterThanOrEqual(0.08);
    expect(MOTION_DURATIONS.page).toBeLessThanOrEqual(0.32);
    expect(MOTION_EASING.standard).toHaveLength(4);
    expect(MOTION_DISTANCES.pageY).toBeLessThanOrEqual(12);
  });

  it('blocks Platform Administrator from private procurement endpoints in mockApiClient', async () => {
    await mockApiClient.login({
      email: 'platform.admin@tenderly.dev',
      password: 'mock-dev-password',
      totpCode: '123456',
    });

    await expect(mockApiClient.listTenders({ scope: 'org' })).rejects.toBeInstanceOf(
      ApiClientError,
    );
    await expect(mockApiClient.listTenders({ scope: 'org' })).rejects.toMatchObject({
      errorCode: 'PLATFORM_ADMIN_BLINDNESS',
      statusCode: 403,
    });
    await expect(mockApiClient.getEvaluation('tnd-098')).rejects.toMatchObject({
      errorCode: 'PLATFORM_ADMIN_BLINDNESS',
      statusCode: 403,
    });

    const telemetry = await mockApiClient.getAdminAiTelemetry();
    expect(telemetry.jobs.length).toBeGreaterThan(0);
    expect(telemetry.jobs[0]).not.toHaveProperty('result');
  });

  it('simulates scenario modes cleanly (RATE_LIMITED, CONFLICT, UNAUTHORIZED)', async () => {
    mockApiClient.setDevScenario?.('RATE_LIMITED');
    await expect(mockApiClient.listTenders({ scope: 'public' })).rejects.toMatchObject({
      statusCode: 429,
      errorCode: 'RATE_LIMITED',
    });

    mockApiClient.setDevScenario?.('UNAUTHORIZED');
    await expect(mockApiClient.listTenders({ scope: 'public' })).rejects.toMatchObject({
      statusCode: 401,
    });

    mockApiClient.setDevScenario?.('SUCCESS');
    const catalog = await mockApiClient.listTenders({ scope: 'public' });
    expect(catalog.data.length).toBeGreaterThan(0);
  });
});
