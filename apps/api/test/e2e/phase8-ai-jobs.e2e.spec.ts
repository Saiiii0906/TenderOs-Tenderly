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
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { S3StorageService } from '../../src/infrastructure/storage/s3-storage.service';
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

describe('Phase 8 API E2E: AI Job Authorization, Confidentiality, Cover 2 Exclusion, Review & Telemetry', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;
  let worker: OutboxWorkerService;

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

  async function uploadAvailableFile(
    auth: { cookies: string[]; csrf: string },
    visibilityScope: string,
    filename: string,
  ): Promise<string> {
    const payload = Buffer.from(`%PDF-1.4\n% Tenderly ${filename}\n`, 'utf8');
    const reqUp = await request(app!.getHttpServer())
      .post('/api/v1/documents/upload-requests')
      .set('Cookie', auth.cookies)
      .set('X-CSRF-Token', auth.csrf)
      .send({
        originalFilename: filename,
        declaredMime: 'application/pdf',
        byteSize: payload.length,
        visibilityScope,
      })
      .expect(201);

    const fileId = reqUp.body.file.id as string;
    const putRes = await fetch(reqUp.body.presignedPutUrl as string, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: payload,
    });
    expect(putRes.ok).toBe(true);

    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${fileId}/confirm`)
      .set('Cookie', auth.cookies)
      .set('X-CSRF-Token', auth.csrf)
      .send({})
      .expect(202);

    await worker.processPendingBatch();
    return fileId;
  }

  it('enforces Platform Admin blindness, COI gates, Cover 2 evidence exclusion, idempotency, retries & human review', async () => {
    const officer = await loginAs('officer@northstar.dev', '33333333-3333-4333-8333-333333333303');
    const evaluator = await loginAs('evaluator@northstar.dev');
    const vendor = await loginAs('vendor@apexcleangrid.dev');
    const platformAdmin = await loginAs('platform.admin@tenderly.dev');

    const rfpFileId = await uploadAvailableFile(officer, 'PUBLIC_TENDER', 'phase8-rfp.pdf');

    const now = Date.now();
    const draftRes = await request(app!.getHttpServer())
      .post('/api/v1/tenders')
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({
        title: 'AI Security Verification Tender',
        category: 'IT & Cybersecurity',
        envelopeMode: 'TWO_ENVELOPE',
        awardMethod: 'QCBS',
        estimatedValue: '1200000.00',
        currency: 'USD',
        scopeSummary: 'Battery storage telemetry platform.',
        clarificationDeadlineUtc: new Date(now + 36 * 3600 * 1000).toISOString(),
        submissionDeadlineUtc: new Date(now + 72 * 3600 * 1000).toISOString(),
        openingScheduledUtc: new Date(now + 73 * 3600 * 1000).toISOString(),
        technicalWeight: '70',
        financialWeight: '30',
        requirements: [
          {
            code: 'ELIG-01',
            category: 'CERTIFICATION',
            title: 'ISO 27001 Certification',
            mandatory: true,
            confirmationStatus: 'HUMAN_CONFIRMED',
          },
        ],
        criteria: [
          {
            code: 'TECH-01',
            category: 'TECHNICAL',
            title: 'Architecture & Security',
            weight: '100',
            maxScore: '100',
          },
        ],
        documentIds: [rfpFileId],
      })
      .expect(201);
    const tenderId = draftRes.body.id as string;

    // Draft tender blocks Vendors and Platform Admin cleanly
    await request(app!.getHttpServer())
      .post('/api/v1/ai/jobs')
      .set('Cookie', platformAdmin.cookies)
      .set('X-CSRF-Token', platformAdmin.csrf)
      .send({
        jobType: 'ELIGIBILITY_EXTRACTION',
        tenderId,
        tenderVersionNumber: 0,
      })
      .expect(403);

    await request(app!.getHttpServer())
      .get(`/api/v1/tenders/${tenderId}/ai-jobs`)
      .set('Cookie', platformAdmin.cookies)
      .expect(403);

    await request(app!.getHttpServer())
      .post('/api/v1/ai/jobs')
      .set('Cookie', vendor.cookies)
      .set('X-CSRF-Token', vendor.csrf)
      .send({
        jobType: 'ELIGIBILITY_EXTRACTION',
        tenderId,
        tenderVersionNumber: 0,
      })
      .expect(404);

    // Officer queues ELIGIBILITY_EXTRACTION on draft v0 cleanly & verifies Idempotency-Key deduplication
    const eligJob1 = await request(app!.getHttpServer())
      .post('/api/v1/ai/jobs')
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .set('Idempotency-Key', 'phase8-elig-idem-1')
      .send({
        jobType: 'ELIGIBILITY_EXTRACTION',
        tenderId,
        tenderVersionNumber: 0,
      })
      .expect(202);

    const eligJob2 = await request(app!.getHttpServer())
      .post('/api/v1/ai/jobs')
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .set('Idempotency-Key', 'phase8-elig-idem-1')
      .send({
        jobType: 'ELIGIBILITY_EXTRACTION',
        tenderId,
        tenderVersionNumber: 0,
      })
      .expect(202);
    expect(eligJob2.body.id).toBe(eligJob1.body.id);

    // Mark job FAILED -> retrying with fresh key creates new QUEUED job (respects partial index uq_reusable_ai_job)
    await prisma.aiJob.update({
      where: { id: eligJob1.body.id },
      data: { status: 'FAILED', errorCode: 'OPENAI_TIMEOUT', errorMessage: 'Upstream timeout' },
    });
    const eligRetry = await request(app!.getHttpServer())
      .post('/api/v1/ai/jobs')
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .set('Idempotency-Key', 'phase8-elig-idem-retry')
      .send({
        jobType: 'ELIGIBILITY_EXTRACTION',
        tenderId,
        tenderVersionNumber: 0,
      })
      .expect(202);
    expect(eligRetry.body.id).not.toBe(eligJob1.body.id);

    // Publish tender -> Verify Proposal Comparison confidentiality gates
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/publish`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({})
      .expect(200);

    // Proposal Comparison denied during PUBLISHED (403 AI_CONFIDENTIALITY_BLOCKED)
    await request(app!.getHttpServer())
      .post('/api/v1/ai/jobs')
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({
        jobType: 'PROPOSAL_COMPARISON',
        tenderId,
        tenderVersionNumber: 1,
      })
      .expect(403);

    // Vendor uploads Cover 1 + Cover 2 and submits
    const vC1 = await uploadAvailableFile(vendor, 'PROPOSAL_COVER_1', 'apex-tech.pdf');
    const vC2 = await uploadAvailableFile(vendor, 'PROPOSAL_COVER_2', 'apex-fin.pdf');
    const pDraft = await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/proposals`)
      .set('Cookie', vendor.cookies)
      .set('X-CSRF-Token', vendor.csrf)
      .send({ acknowledgedTenderVersion: 1 })
      .expect(201);
    await request(app!.getHttpServer())
      .put(`/api/v1/tenders/${tenderId}/proposals/${pDraft.body.id}`)
      .set('Cookie', vendor.cookies)
      .set('X-CSRF-Token', vendor.csrf)
      .send({
        acknowledgedTenderVersion: 1,
        cover1FileIds: [vC1],
        cover2FileIds: [vC2],
        financialTotal: '900000.00',
        currency: 'USD',
        lockVersion: 1,
      })
      .expect(200);
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/proposals/${pDraft.body.id}/submit`)
      .set('Cookie', vendor.cookies)
      .set('X-CSRF-Token', vendor.csrf)
      .set('Idempotency-Key', 'phase8-prop-submit-1')
      .send({ acknowledgedTenderVersion: 1 })
      .expect(201);

    // Advance deadlines -> close submissions -> open Cover 1 ONLY -> assign Evaluator
    await prisma.tender.update({
      where: { id: tenderId },
      data: {
        clarificationDeadline: new Date(Date.now() - 20_000),
        submissionDeadline: new Date(Date.now() - 10_000),
        openingScheduledAt: new Date(Date.now() - 5_000),
      },
    });
    await worker.processPendingBatch();

    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/envelopes/open-technical`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({})
      .expect(200);

    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/evaluators`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({ membershipId: '33333333-3333-4333-8333-333333333305' })
      .expect(201);

    // Un-cleared Evaluator blocked from PROPOSAL_COMPARISON (403 COI_REQUIRED)
    await request(app!.getHttpServer())
      .post('/api/v1/ai/jobs')
      .set('Cookie', evaluator.cookies)
      .set('X-CSRF-Token', evaluator.csrf)
      .send({
        jobType: 'PROPOSAL_COMPARISON',
        tenderId,
        tenderVersionNumber: 1,
      })
      .expect(403);

    // Evaluator clears COI -> queues PROPOSAL_COMPARISON cleanly
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/coi-declaration`)
      .set('Cookie', evaluator.cookies)
      .set('X-CSRF-Token', evaluator.csrf)
      .send({ decision: 'NO_CONFLICT' })
      .expect(201);

    const compJob = await request(app!.getHttpServer())
      .post('/api/v1/ai/jobs')
      .set('Cookie', evaluator.cookies)
      .set('X-CSRF-Token', evaluator.csrf)
      .set('Idempotency-Key', 'phase8-comp-job-1')
      .send({
        jobType: 'PROPOSAL_COMPARISON',
        tenderId,
        tenderVersionNumber: 1,
      })
      .expect(202);

    // Defensive retrieval test: simulate AiResult referencing BOTH Cover 1 & Cover 2 before Cover 2 opening
    const resId = randomUUID();
    await prisma.aiResult.create({
      data: {
        id: resId,
        aiJobId: compJob.body.id,
        reviewStatus: 'PENDING_REVIEW',
        structuredPayload: { comparisonRows: [] },
        evidences: {
          create: [
            {
              storedFileId: vC1,
              claimPath: 'comparison.rows[0]',
              documentVersion: 1,
              pageNumber: 1,
              sectionHeading: 'Page 1',
              excerptText: 'Cover 1 technical statement',
              evidenceStatus: 'FOUND',
            },
            {
              storedFileId: vC2,
              claimPath: 'comparison.rows[1]',
              documentVersion: 1,
              pageNumber: 1,
              sectionHeading: 'Page 1',
              excerptText: 'Secret Cover 2 price schedule',
              evidenceStatus: 'FOUND',
            },
          ],
        },
      },
    });
    await prisma.aiJob.update({
      where: { id: compJob.body.id },
      data: {
        status: 'NEEDS_REVIEW',
        tokenInput: 1500,
        tokenOutput: 400,
        estimatedCostUsd: '0.007750',
      },
    });

    const retrieved = await request(app!.getHttpServer())
      .get(`/api/v1/ai/jobs/${compJob.body.id}`)
      .set('Cookie', evaluator.cookies)
      .expect(200);
    // Cover 2 evidence MUST be stripped by retrieval filter while Cover 2 is sealed!
    expect(
      retrieved.body.result.evidences.map((e: { storedFileId: string }) => e.storedFileId),
    ).toEqual([vC1]);

    // Human review APPROVED marks job COMPLETED & emits AI_RESULT_APPROVED audit
    const reviewed = await request(app!.getHttpServer())
      .patch(`/api/v1/ai/jobs/${compJob.body.id}/review`)
      .set('Cookie', evaluator.cookies)
      .set('X-CSRF-Token', evaluator.csrf)
      .send({ reviewStatus: 'APPROVED', reviewNotes: 'Verified against Cover 1 PDF page 1.' })
      .expect(200);
    expect(reviewed.body.status).toBe('COMPLETED');
    expect(reviewed.body.result.reviewStatus).toBe('APPROVED');

    // Platform Admin blindness blocks private GET /ai/jobs/:id, while /admin/ai-telemetry shows aggregate cost only (zero result payload)
    await request(app!.getHttpServer())
      .get(`/api/v1/ai/jobs/${compJob.body.id}`)
      .set('Cookie', platformAdmin.cookies)
      .expect(403);

    const telemetry = await request(app!.getHttpServer())
      .get('/api/v1/admin/ai-telemetry')
      .set('Cookie', platformAdmin.cookies)
      .expect(200);
    expect(telemetry.body.totals.jobCount).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(telemetry.body)).not.toContain('Cover 1 technical statement');
    expect(JSON.stringify(telemetry.body)).not.toContain('Secret Cover 2 price schedule');
  });
});
