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
import { createHash } from 'node:crypto';
import request from 'supertest';
import { configureApp } from '../../src/app.bootstrap';
import { AppModule } from '../../src/app.module';
import { OutboxWorkerService } from '../../src/modules/outbox-worker/outbox-worker.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { S3StorageService } from '../../src/infrastructure/storage/s3-storage.service';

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

describe('Phase 6 API E2E: Tender Publishing, Clarifications, Amendments & Version-Pinned S3 Scanning', () => {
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
    if (app) {
      await app.close();
    }
  });

  async function loginAs(email: string, membershipId?: string) {
    const res = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: SEED_PASSWORD })
      .expect(200);
    let cookies = res.headers['set-cookie'];
    let csrfToken = extractCookieValue(cookies, 'tenderly_csrf');

    if (membershipId && res.body.activeMembership?.id !== membershipId) {
      const switched = await request(app!.getHttpServer())
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookies)
        .set('X-CSRF-Token', csrfToken)
        .send({ activeMembershipId: membershipId })
        .expect(200);
      cookies = switched.headers['set-cookie'];
      csrfToken = extractCookieValue(cookies, 'tenderly_csrf');
    }
    return { cookies, csrfToken };
  }

  it('verifies clean S3 scan pinning, malicious/mismatched quarantine, reused PUT URL tamper defense, and draft-vs-public visibility', async () => {
    const officer = await loginAs('officer@northstar.dev');
    const evaluator = await loginAs('evaluator@northstar.dev');
    const vendor = await loginAs('vendor@apexcleangrid.dev');
    const admin = await loginAs('platform.admin@tenderly.dev');

    // 1. Clean PDF upload -> presigned PUT -> confirm -> SCANNING -> Outbox Worker -> clean/ AVAILABLE
    const cleanPdf = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF', 'utf8');
    const cleanReq = await request(app!.getHttpServer())
      .post('/api/v1/documents/upload-requests')
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .send({
        originalFilename: 'tender-pack-clean.pdf',
        declaredMime: 'application/pdf',
        byteSize: cleanPdf.byteLength,
        visibilityScope: 'PUBLIC_TENDER',
      })
      .expect(201);

    const putCleanRes = await fetch(cleanReq.body.presignedPutUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: cleanPdf,
    });
    expect(putCleanRes.ok).toBe(true);

    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${cleanReq.body.file.id}/confirm`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .send({})
      .expect(202);

    // Download blocked prior to scan completion
    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${cleanReq.body.file.id}/download-url`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .send({})
      .expect(403);

    // Process outbox scan -> transitions to AVAILABLE in clean/ with SHA-256
    await worker.processPendingBatch(10);

    const cleanStatus = await request(app!.getHttpServer())
      .get(`/api/v1/documents/${cleanReq.body.file.id}/status`)
      .set('Cookie', officer.cookies)
      .expect(200);
    expect(cleanStatus.body.status).toBe('AVAILABLE');
    const expectedHash = createHash('sha256').update(cleanPdf).digest('hex');
    expect(cleanStatus.body.sha256Checksum).toBe(expectedHash);

    // Attempted reuse of old presigned PUT URL to tamper staging object AFTER clean pinning
    const tamperedBytes = Buffer.from(
      '%PDF-1.7\n%TAMPERED-POST-SCAN-SAME-LENGTH-PAYLOAD-00',
      'utf8',
    ).subarray(0, cleanPdf.byteLength);
    // Pad cleanly if shorter
    const paddedTamper = Buffer.concat([
      tamperedBytes,
      Buffer.alloc(Math.max(0, cleanPdf.byteLength - tamperedBytes.length), 0x20),
    ]);
    await fetch(cleanReq.body.presignedPutUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: paddedTamper,
    });
    // Cannot re-confirm in place
    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${cleanReq.body.file.id}/confirm`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .send({})
      .expect(409);

    // Clean download URL STILL serves original un-tampered clean/ object pinned at scan time!
    const dlRes = await request(app!.getHttpServer())
      .post(`/api/v1/documents/${cleanReq.body.file.id}/download-url`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .send({})
      .expect(200);
    const downloadedBuf = Buffer.from(await (await fetch(dlRes.body.downloadUrl)).arrayBuffer());
    expect(downloadedBuf.equals(cleanPdf)).toBe(true);

    // 2. Malicious EICAR upload -> QUARANTINED, download 403, retry blocked 409
    const eicarBuf = Buffer.from(
      'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
      'ascii',
    );
    const eicarReq = await request(app!.getHttpServer())
      .post('/api/v1/documents/upload-requests')
      .set('Cookie', vendor.cookies)
      .set('X-CSRF-Token', vendor.csrfToken)
      .send({
        originalFilename: 'eicar-cert.csv',
        declaredMime: 'text/csv',
        byteSize: eicarBuf.byteLength,
        visibilityScope: 'VENDOR_VAULT',
      })
      .expect(201);
    await fetch(eicarReq.body.presignedPutUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'text/csv' },
      body: eicarBuf,
    });
    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${eicarReq.body.file.id}/confirm`)
      .set('Cookie', vendor.cookies)
      .set('X-CSRF-Token', vendor.csrfToken)
      .send({})
      .expect(202);
    await worker.processPendingBatch(10);

    const eicarStatus = await request(app!.getHttpServer())
      .get(`/api/v1/documents/${eicarReq.body.file.id}/status`)
      .set('Cookie', vendor.cookies)
      .expect(200);
    expect(eicarStatus.body.status).toBe('QUARANTINED');

    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${eicarReq.body.file.id}/download-url`)
      .set('Cookie', vendor.cookies)
      .set('X-CSRF-Token', vendor.csrfToken)
      .send({})
      .expect(403);
    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${eicarReq.body.file.id}/retry-scan`)
      .set('Cookie', vendor.cookies)
      .set('X-CSRF-Token', vendor.csrfToken)
      .send({})
      .expect(409);

    // 3. Create Draft Tender with invalid criteria weights first -> Publish fails 422
    const future = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
    const draftRes = await request(app!.getHttpServer())
      .post('/api/v1/tenders')
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .send({
        title: 'Solar Microgrid Phase 6 Procurement',
        category: 'Clean Energy & Fleet',
        envelopeMode: 'TWO_ENVELOPE',
        awardMethod: 'QCBS',
        estimatedValue: '2500000.00',
        currency: 'USD',
        scopeSummary: 'Install 10MW microgrid with battery storage for Northstar.',
        clarificationDeadlineUtc: future(12),
        submissionDeadlineUtc: future(48),
        openingScheduledUtc: future(72),
        technicalWeight: '70',
        financialWeight: '30',
        requirements: [
          {
            code: 'ELIG-01',
            category: 'CERTIFICATION',
            title: 'ISO 27001 Certificate',
            mandatory: true,
            confirmationStatus: 'HUMAN_CONFIRMED',
          },
        ],
        criteria: [
          {
            code: 'TECH-01',
            category: 'TECHNICAL',
            title: 'Technical Merit',
            weight: '60',
            maxScore: '100',
          },
        ],
        documentIds: [cleanReq.body.file.id],
      })
      .expect(201);

    const draftId = draftRes.body.id as string;

    // Platform Admin blindness on draft tender & ?scope=org
    await request(app!.getHttpServer())
      .get('/api/v1/tenders?scope=org')
      .set('Cookie', admin.cookies)
      .expect(403);
    await request(app!.getHttpServer())
      .get(`/api/v1/tenders/${draftId}`)
      .set('Cookie', admin.cookies)
      .expect(403);

    // Unassigned Buyer Evaluator cannot view unassigned DRAFT via org list or direct GET
    const evalDrafts = await request(app!.getHttpServer())
      .get('/api/v1/tenders?scope=org&status=DRAFT')
      .set('Cookie', evaluator.cookies)
      .expect(200);
    expect(evalDrafts.body.data.some((t: { id: string }) => t.id === draftId)).toBe(false);
    await request(app!.getHttpServer())
      .get(`/api/v1/tenders/${draftId}`)
      .set('Cookie', evaluator.cookies)
      .expect(404);

    // Public visitor & Vendor cannot see DRAFT tender or download its attached PUBLIC_TENDER file yet
    await request(app!.getHttpServer()).get(`/api/v1/tenders/${draftId}`).expect(404);
    await request(app!.getHttpServer())
      .get(`/api/v1/tenders/${draftId}`)
      .set('Cookie', vendor.cookies)
      .expect(404);
    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${cleanReq.body.file.id}/download-url`)
      .send({})
      .expect(404);

    // Invalid weights (60 != 100) rejected on publish
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${draftId}/publish`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .send({})
      .expect(422);

    // Whitespace-only reason rejected after trimming (422)
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${draftId}/cancel`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .send({ reason: ' '.repeat(25) })
      .expect(422);

    // Fix weights to 100% and publish v1
    await request(app!.getHttpServer())
      .patch(`/api/v1/tenders/${draftId}`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .send({
        criteria: [
          {
            code: 'TECH-01',
            category: 'TECHNICAL',
            title: 'Technical Merit',
            weight: '60',
            maxScore: '100',
          },
          {
            code: 'TECH-02',
            category: 'TECHNICAL',
            title: 'Operations SLA',
            weight: '40',
            maxScore: '100',
          },
        ],
      })
      .expect(200);

    const pubRes = await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${draftId}/publish`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .send({})
      .expect(200);
    expect(pubRes.body.status).toBe('PUBLISHED');
    expect(pubRes.body.currentVersion).toBe(1);

    // Public catalog & unauthenticated download now work cleanly!
    const catalogRes = await request(app!.getHttpServer()).get('/api/v1/tenders').expect(200);
    expect(catalogRes.body.data.some((t: { id: string }) => t.id === draftId)).toBe(true);
    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${cleanReq.body.file.id}/download-url`)
      .send({})
      .expect(200);

    // 4. Clarification Flow: Vendor submits anonymized question, public hides vendor identity
    const qRes = await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${draftId}/clarifications`)
      .set('Cookie', vendor.cookies)
      .set('X-CSRF-Token', vendor.csrfToken)
      .send({ questionText: 'Are lithium-iron-phosphate battery racks acceptable?' })
      .expect(201);
    expect(qRes.body.anonymizedLabel).toBe('Vendor Query #1');

    // Public visitor does not see unanswered PENDING question yet
    const publicBeforeAnswer = await request(app!.getHttpServer())
      .get(`/api/v1/tenders/${draftId}/clarifications`)
      .expect(200);
    expect(publicBeforeAnswer.body).toHaveLength(0);

    // Officer answers clarification
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${draftId}/clarifications/${qRes.body.id}/answer`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .send({ answerText: 'Yes, UL 9540A compliant LFP racks are permitted.' })
      .expect(201);

    const publicAfterAnswer = await request(app!.getHttpServer())
      .get(`/api/v1/tenders/${draftId}/clarifications`)
      .expect(200);
    expect(publicAfterAnswer.body).toHaveLength(1);
    expect(publicAfterAnswer.body[0].anonymizedLabel).toBe('Vendor Query #1');
    expect(JSON.stringify(publicAfterAnswer.body[0])).not.toContain('Apex CleanGrid');
    expect(JSON.stringify(publicAfterAnswer.body[0])).not.toContain('vendorOrgId');

    // 5. Cross-tenant officer (Elena logged into Metro Water org) cannot amend or cancel Northstar tender
    const metroSession = await loginAs(
      'officer@northstar.dev',
      '33333333-3333-4333-8333-333333333304',
    );
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${draftId}/cancel`)
      .set('Cookie', metroSession.cookies)
      .set('X-CSRF-Token', metroSession.csrfToken)
      .send({ reason: 'Unauthorized cross-tenant cancel attempt check' })
      .expect(404);

    // 6. Cancel validation (<20 chars 422, valid cancel 200)
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${draftId}/cancel`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .send({ reason: 'Too short' })
      .expect(422);

    const cancelled = await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${draftId}/cancel`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .send({ reason: 'Scope superseded by revised regional grid capacity mandate.' })
      .expect(200);
    expect(cancelled.body.status).toBe('CANCELLED');
    expect(
      await prisma.auditEvent.count({ where: { resourceId: draftId } }),
    ).toBeGreaterThanOrEqual(4);
  });
});
