const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://postgres:postgres@127.0.0.1:5432/tenderly_test?schema=public';
const SEED_PASSWORD = process.env.DEV_SEED_PASSWORD ?? 'TenderlyDev!2026';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = TEST_DB_URL;
process.env.DIRECT_DATABASE_URL = TEST_DB_URL;
process.env.ALLOW_DEV_SEED = 'true';
process.env.DEV_SEED_PASSWORD = SEED_PASSWORD;
process.env.JWT_ACCESS_SECRET = 'e2e-jwt-secret-minimum-32-chars-tenderly';
process.env.SESSION_SECRET = 'e2e-session-secret-minimum-32-chars-tenderly';
process.env.MFA_ENCRYPTION_KEY = 'e2e-mfa-key-minimum-32-chars-tenderly!!';
process.env.COOKIE_SECURE = 'false';
process.env.S3_ENDPOINT = 'http://127.0.0.1:9000';
process.env.S3_PUBLIC_ENDPOINT = 'http://127.0.0.1:9000';
process.env.S3_BUCKET = 'tenderly-documents';
process.env.S3_ACCESS_KEY_ID = 'minioadmin';
process.env.S3_SECRET_ACCESS_KEY = 'minioadmin123';
process.env.SCANNER_MODE = 'dev_signature';
process.env.OUTBOX_WORKER_ENABLED = 'false';
process.env.SMTP_HOST = '127.0.0.1';
process.env.SMTP_PORT = '1025';
process.env.SWAGGER_ENABLED = 'false';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { configureApp } from '../../src/app.bootstrap';
import { AppModule } from '../../src/app.module';
import { generateTotpCode } from '../../src/common/utilities/crypto.util';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { S3StorageService } from '../../src/infrastructure/storage/s3-storage.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { OutboxWorkerService } from '../../src/modules/outbox-worker/outbox-worker.service';

function extractCookieValue(setCookieHeaders: string[] | string | undefined, name: string): string {
  const list = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];
  const found = list.find((c) => c.startsWith(`${name}=`));
  if (!found) return '';
  return found.slice(name.length + 1).split(';')[0];
}

describe('Phase 9A Security Audit Regressions', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;
  let worker: OutboxWorkerService;
  let auditService: AuditService;

  beforeAll(async () => {
    execSync('npx tsx prisma/seed.ts', {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: TEST_DB_URL },
      stdio: 'pipe',
    });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ bufferLogs: true });
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    worker = app.get(OutboxWorkerService);
    auditService = app.get(AuditService);
    await app.get(S3StorageService).ensureLocalMinioBucket();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  async function loginAs(email: string, membershipId?: string) {
    const res = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: SEED_PASSWORD })
      .expect(200);
    let rawCookies = res.headers['set-cookie'];
    let cookies = Array.isArray(rawCookies) ? rawCookies : rawCookies ? [rawCookies] : [];
    let csrf = extractCookieValue(cookies, 'tenderly_csrf');

    if (membershipId && res.body.activeMembership?.id !== membershipId) {
      const switched = await request(app!.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookies)
        .set('X-CSRF-Token', csrf)
        .send({ activeMembershipId: membershipId })
        .expect(200);
      rawCookies = switched.headers['set-cookie'];
      cookies = Array.isArray(rawCookies) ? rawCookies : rawCookies ? [rawCookies] : [];
      csrf = extractCookieValue(cookies, 'tenderly_csrf');
    }

    return { cookies, csrf, body: res.body };
  }

  it('enrolls, enforces re-enroll block, and cleanly disables TOTP MFA', async () => {
    const vendor = await loginAs('vendor@apexcleangrid.dev');

    const enrolled = await request(app!.getHttpServer())
      .post('/api/v1/auth/mfa/enroll')
      .set('Cookie', vendor.cookies)
      .set('X-CSRF-Token', vendor.csrf)
      .send({})
      .expect(201);

    const code1 = generateTotpCode(enrolled.body.secret as string);
    await request(app!.getHttpServer())
      .post('/api/v1/auth/mfa/verify')
      .set('Cookie', vendor.cookies)
      .set('X-CSRF-Token', vendor.csrf)
      .send({ totpCode: code1 })
      .expect(200);

    // Re-enrolling while already enabled must return 409
    await request(app!.getHttpServer())
      .post('/api/v1/auth/mfa/enroll')
      .set('Cookie', vendor.cookies)
      .set('X-CSRF-Token', vendor.csrf)
      .send({})
      .expect(409);

    // Disabling with valid password and TOTP must succeed (regression: previously returned 409)
    const code2 = generateTotpCode(enrolled.body.secret as string);
    const disabled = await request(app!.getHttpServer())
      .post('/api/v1/auth/mfa/disable')
      .set('Cookie', vendor.cookies)
      .set('X-CSRF-Token', vendor.csrf)
      .send({ currentPassword: SEED_PASSWORD, totpCode: code2 })
      .expect(200);
    expect(disabled.body.mfaEnabled).toBe(false);
  });

  it('enforces Evaluator isolation across draft documents, audit events, CSV formula safety & AI overrides', async () => {
    const officer = await loginAs('officer@northstar.dev', '33333333-3333-4333-8333-333333333303');
    const evaluator = await loginAs('evaluator@northstar.dev');
    const vendor = await loginAs('vendor@apexcleangrid.dev');

    // 1. Officer uploads a PRIVATE_TENDER_DRAFT document
    const draftPdf = Buffer.from('%PDF-1.4\n% Private draft specification\n', 'utf8');
    const upReq = await request(app!.getHttpServer())
      .post('/api/v1/documents/upload-requests')
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({
        originalFilename: 'private-draft.pdf',
        declaredMime: 'application/pdf',
        byteSize: draftPdf.length,
        visibilityScope: 'PRIVATE_TENDER_DRAFT',
      })
      .expect(201);
    const draftFileId = upReq.body.file.id as string;

    const putDraft = await fetch(upReq.body.presignedPutUrl as string, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: draftPdf,
    });
    expect(putDraft.ok).toBe(true);

    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${draftFileId}/confirm`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({})
      .expect(202);
    await worker.processPendingBatch();

    // Unassigned Buyer Evaluator cannot list, inspect status, or request download URL for private draft file
    const evalList = await request(app!.getHttpServer())
      .get(`/api/v1/documents?ids=${draftFileId}`)
      .set('Cookie', evaluator.cookies)
      .expect(200);
    expect(evalList.body).toEqual([]);

    await request(app!.getHttpServer())
      .get(`/api/v1/documents/${draftFileId}/status`)
      .set('Cookie', evaluator.cookies)
      .expect(404);

    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${draftFileId}/download-url`)
      .set('Cookie', evaluator.cookies)
      .set('X-CSRF-Token', evaluator.csrf)
      .expect(404);

    // 2. Officer creates DRAFT tender and public RFP tender
    const pubPdf = Buffer.from('%PDF-1.4\n% Public tender spec\n', 'utf8');
    const pubUp = await request(app!.getHttpServer())
      .post('/api/v1/documents/upload-requests')
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({
        originalFilename: 'public-rfp.pdf',
        declaredMime: 'application/pdf',
        byteSize: pubPdf.length,
        visibilityScope: 'PUBLIC_TENDER',
      })
      .expect(201);
    const pubFileId = pubUp.body.file.id as string;
    await fetch(pubUp.body.presignedPutUrl as string, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: pubPdf,
    });
    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${pubFileId}/confirm`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({})
      .expect(202);
    await worker.processPendingBatch();

    const now = Date.now();
    const draftTenderRes = await request(app!.getHttpServer())
      .post('/api/v1/tenders')
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({
        title: 'Phase 9A Audit Security Tender',
        category: 'Cybersecurity',
        envelopeMode: 'TWO_ENVELOPE',
        awardMethod: 'QCBS',
        estimatedValue: '500000.00',
        currency: 'USD',
        technicalWeight: '70',
        financialWeight: '30',
        clarificationDeadlineUtc: new Date(now + 24 * 3600_000).toISOString(),
        submissionDeadlineUtc: new Date(now + 96 * 3600_000).toISOString(),
        openingScheduledUtc: new Date(now + 97 * 3600_000).toISOString(),
        scopeSummary: 'Audit regression test tender scope.',
        requirements: [
          {
            code: 'REQ-1',
            category: 'LEGAL',
            title: 'Valid registration',
            mandatory: true,
            confirmationStatus: 'HUMAN_CONFIRMED',
          },
        ],
        criteria: [
          {
            code: 'TECH-1',
            category: 'TECHNICAL',
            title: 'Architecture',
            weight: '100',
            maxScore: '100',
          },
        ],
        documentIds: [pubFileId],
      })
      .expect(201);
    const tenderId = draftTenderRes.body.id as string;

    // Unassigned Evaluator cannot inspect AI jobs on DRAFT tender (404)
    await request(app!.getHttpServer())
      .get(`/api/v1/tenders/${tenderId}/ai-jobs`)
      .set('Cookie', evaluator.cookies)
      .expect(404);

    // Unassigned Evaluator cannot read another tender's Buyer audit events
    const evalAudit = await request(app!.getHttpServer())
      .get(`/api/v1/audit-events?tenderId=${tenderId}`)
      .set('Cookie', evaluator.cookies)
      .expect(200);
    expect(evalAudit.body.data).toEqual([]);

    // Publish tender & create AI summary marked OVERRIDDEN -> must NOT leak to public or vendors
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/publish`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({})
      .expect(200);

    const summaryJob = await request(app!.getHttpServer())
      .post('/api/v1/ai/jobs')
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({ jobType: 'TENDER_SUMMARY', tenderId, tenderVersionNumber: 1 })
      .expect(202);
    const jobId = summaryJob.body.id as string;

    await prisma.aiJob.update({ where: { id: jobId }, data: { status: 'NEEDS_REVIEW' } });
    await prisma.aiResult.create({
      data: {
        id: randomUUID(),
        aiJobId: jobId,
        reviewStatus: 'PENDING_REVIEW',
        structuredPayload: {
          summaryPayload: {
            executiveOverview: 'Draft summary later rejected/overridden by officer.',
            scopeHighlights: [],
            keyDeadlines: [],
            ambiguities: [],
          },
        },
      },
    });

    await request(app!.getHttpServer())
      .patch(`/api/v1/ai/jobs/${jobId}/review`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({ reviewStatus: 'OVERRIDDEN', reviewNotes: 'Rejected unapproved summary text' })
      .expect(200);

    // Public anonymous user & Vendor do NOT see OVERRIDDEN summary
    const pubJobs = await request(app!.getHttpServer())
      .get(`/api/v1/tenders/${tenderId}/ai-jobs`)
      .expect(200);
    expect(pubJobs.body.some((j: { id: string }) => j.id === jobId)).toBe(false);

    const vendorJobs = await request(app!.getHttpServer())
      .get(`/api/v1/tenders/${tenderId}/ai-jobs`)
      .set('Cookie', vendor.cookies)
      .expect(200);
    expect(vendorJobs.body.some((j: { id: string }) => j.id === jobId)).toBe(false);

    // 3. CSV export formula neutralization & AuditService metadata redaction
    await auditService.append({
      actorUserId: officer.body.user.id as string,
      actorRole: 'PROCUREMENT_OFFICER',
      organizationId: '11111111-1111-4111-8111-111111111102',
      action: 'SECURITY_CSV_TEST',
      resourceType: 'Tender',
      resourceId: tenderId,
      requestId: randomUUID(),
      metadataJson: {
        presignedPutUrl: 'https://minio.local/secret-signed-url',
        downloadUrl: 'https://minio.local/secret-dl-url',
        financialBidAmount: '999999.00',
        summary: '=CMD("calc") Formula Payload',
      },
    });

    const csvRes = await request(app!.getHttpServer())
      .get(`/api/v1/audit-events?tenderId=${tenderId}&format=csv`)
      .set('Cookie', officer.cookies)
      .expect(200);
    expect(csvRes.text).toContain(`"'=CMD(""calc"") Formula Payload"`);

    const storedEvent = await prisma.auditEvent.findFirst({
      where: { action: 'SECURITY_CSV_TEST', resourceId: tenderId },
    });
    expect(storedEvent?.metadataJson).toMatchObject({
      presignedPutUrl: '[REDACTED]',
      downloadUrl: '[REDACTED]',
      financialBidAmount: '[REDACTED]',
    });
  });
});
