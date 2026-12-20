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

describe('Phase 7 API E2E: Sealed Two-Envelope Bidding, Cover 2 Gates, COI, Evaluations & Awards', () => {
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

  it('executes complete sealed Two-Envelope procurement & enforces Platform Admin Blindness + Cover 2 & COI gates', async () => {
    const officer = await loginAs('officer@northstar.dev', '33333333-3333-4333-8333-333333333303');
    const orgAdmin = await loginAs('org.admin@northstar.dev');
    const evaluator = await loginAs('evaluator@northstar.dev');
    const vendorA = await loginAs('vendor@apexcleangrid.dev');
    const vendorB = await loginAs('vendor@vertexgrid.dev');
    const platformAdmin = await loginAs('platform.admin@tenderly.dev');

    // 1. Officer uploads RFP & publishes TWO_ENVELOPE QCBS tender
    const rfpFileId = await uploadAvailableFile(officer, 'PUBLIC_TENDER', 'phase7-rfp.pdf');

    const now = Date.now();
    const clarifIso = new Date(now + 48 * 3600 * 1000).toISOString();
    const subIso = new Date(now + 96 * 3600 * 1000).toISOString();
    const openIso = new Date(now + 97 * 3600 * 1000).toISOString();

    const draftRes = await request(app!.getHttpServer())
      .post('/api/v1/tenders')
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({
        title: 'Two-Envelope Grid Switchgear Procurement',
        category: 'Clean Energy & Fleet',
        envelopeMode: 'TWO_ENVELOPE',
        awardMethod: 'QCBS',
        estimatedValue: '2500000.00',
        currency: 'USD',
        scopeSummary: 'Supply, install, and commission transit depot high-voltage switchgear.',
        clarificationDeadlineUtc: clarifIso,
        submissionDeadlineUtc: subIso,
        openingScheduledUtc: openIso,
        technicalWeight: '70',
        financialWeight: '30',
        requirements: [
          {
            code: 'ELIG-01',
            category: 'CERTIFICATION',
            title: 'ISO 9001 Certification',
            mandatory: true,
            confirmationStatus: 'HUMAN_CONFIRMED',
          },
        ],
        criteria: [
          {
            code: 'TECH-01',
            category: 'TECHNICAL',
            title: 'Switchgear Architecture',
            weight: '100',
            maxScore: '100',
          },
        ],
        documentIds: [rfpFileId],
      })
      .expect(201);
    const tenderId = draftRes.body.id as string;

    const pubRes = await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/publish`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({})
      .expect(200);
    const critId = pubRes.body.versions[0].criteria[0].id as string;

    // 2. Vendor A drafts, submits, withdraws, revises (attemptNumber=2), and gets Receipt + Idempotency replay
    const aC1 = await uploadAvailableFile(vendorA, 'PROPOSAL_COVER_1', 'apex-tech.pdf');
    const aC2 = await uploadAvailableFile(vendorA, 'PROPOSAL_COVER_2', 'apex-boq.pdf');
    const bC1 = await uploadAvailableFile(vendorB, 'PROPOSAL_COVER_1', 'vertex-tech.pdf');
    const bC2 = await uploadAvailableFile(vendorB, 'PROPOSAL_COVER_2', 'vertex-boq.pdf');

    const aDraft1 = await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/proposals`)
      .set('Cookie', vendorA.cookies)
      .set('X-CSRF-Token', vendorA.csrf)
      .send({ acknowledgedTenderVersion: 1 })
      .expect(201);

    // Cross-vendor read of Vendor A's proposal must return 404
    await request(app!.getHttpServer())
      .get(`/api/v1/tenders/${tenderId}/proposals/${aDraft1.body.id}/receipt`)
      .set('Cookie', vendorB.cookies)
      .expect(404);

    // Put Cover 2 file accidentally into Cover 1 must be rejected (scope isolation)
    await request(app!.getHttpServer())
      .put(`/api/v1/tenders/${tenderId}/proposals/${aDraft1.body.id}`)
      .set('Cookie', vendorA.cookies)
      .set('X-CSRF-Token', vendorA.csrf)
      .send({
        acknowledgedTenderVersion: 1,
        cover1FileIds: [aC2],
        cover2FileIds: [],
        financialTotal: '2150000.00',
        currency: 'USD',
        lockVersion: 1,
      })
      .expect(422);

    const aUpd1 = await request(app!.getHttpServer())
      .put(`/api/v1/tenders/${tenderId}/proposals/${aDraft1.body.id}`)
      .set('Cookie', vendorA.cookies)
      .set('X-CSRF-Token', vendorA.csrf)
      .send({
        acknowledgedTenderVersion: 1,
        cover1FileIds: [aC1],
        cover2FileIds: [aC2],
        technicalNarrative: 'Apex initial submission',
        financialTotal: '2150000.00',
        currency: 'USD',
        lockVersion: 1,
      })
      .expect(200);

    const aSub1 = await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/proposals/${aUpd1.body.id}/submit`)
      .set('Cookie', vendorA.cookies)
      .set('X-CSRF-Token', vendorA.csrf)
      .set('Idempotency-Key', 'e2e-apex-submit-1')
      .send({ acknowledgedTenderVersion: 1 })
      .expect(201);
    expect(aSub1.body.receipt.receiptCode).toMatch(/^RCPT-/);

    // Withdraw before deadline & start attemptNumber = 2
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/proposals/${aUpd1.body.id}/withdraw`)
      .set('Cookie', vendorA.cookies)
      .set('X-CSRF-Token', vendorA.csrf)
      .send({ reason: 'Updating BOQ spare breaker counts prior to cutoff.' })
      .expect(200);

    const aDraft2 = await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/proposals`)
      .set('Cookie', vendorA.cookies)
      .set('X-CSRF-Token', vendorA.csrf)
      .send({ acknowledgedTenderVersion: 1 })
      .expect(201);
    expect(aDraft2.body.attemptNumber).toBe(2);

    await request(app!.getHttpServer())
      .put(`/api/v1/tenders/${tenderId}/proposals/${aDraft2.body.id}`)
      .set('Cookie', vendorA.cookies)
      .set('X-CSRF-Token', vendorA.csrf)
      .send({
        acknowledgedTenderVersion: 1,
        cover1FileIds: [aC1],
        cover2FileIds: [aC2],
        technicalNarrative: 'Apex revised submission',
        financialTotal: '2100000.00',
        currency: 'USD',
        lockVersion: 1,
      })
      .expect(200);

    const aSub2 = await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/proposals/${aDraft2.body.id}/submit`)
      .set('Cookie', vendorA.cookies)
      .set('X-CSRF-Token', vendorA.csrf)
      .set('Idempotency-Key', 'e2e-apex-submit-2')
      .send({ acknowledgedTenderVersion: 1 })
      .expect(201);

    // Submit Vendor B as well (will fail technical qualification later)
    const bDraft = await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/proposals`)
      .set('Cookie', vendorB.cookies)
      .set('X-CSRF-Token', vendorB.csrf)
      .send({ acknowledgedTenderVersion: 1 })
      .expect(201);
    await request(app!.getHttpServer())
      .put(`/api/v1/tenders/${tenderId}/proposals/${bDraft.body.id}`)
      .set('Cookie', vendorB.cookies)
      .set('X-CSRF-Token', vendorB.csrf)
      .send({
        acknowledgedTenderVersion: 1,
        cover1FileIds: [bC1],
        cover2FileIds: [bC2],
        technicalNarrative: 'Vertex standard architecture',
        financialTotal: '1800000.00',
        currency: 'USD',
        lockVersion: 1,
      })
      .expect(200);
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/proposals/${bDraft.body.id}/submit`)
      .set('Cookie', vendorB.cookies)
      .set('X-CSRF-Token', vendorB.csrf)
      .set('Idempotency-Key', 'e2e-vertex-submit-1')
      .send({ acknowledgedTenderVersion: 1 })
      .expect(201);

    // 3. Platform Admin Blindness checks
    await request(app!.getHttpServer())
      .get('/api/v1/proposals/mine')
      .set('Cookie', platformAdmin.cookies)
      .expect(403);
    await request(app!.getHttpServer())
      .get(`/api/v1/tenders/${tenderId}/evaluation`)
      .set('Cookie', platformAdmin.cookies)
      .expect(403);
    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${aC1}/download-url`)
      .set('Cookie', platformAdmin.cookies)
      .set('X-CSRF-Token', platformAdmin.csrf)
      .send({})
      .expect(403);

    // 4. Advance tender deadline & opening time, trigger automated deadline closure, open Cover 1 ONLY
    await prisma.tender.update({
      where: { id: tenderId },
      data: {
        clarificationDeadline: new Date(Date.now() - 20_000),
        submissionDeadline: new Date(Date.now() - 10_000),
        openingScheduledAt: new Date(Date.now() + 60_000),
      },
    });
    await worker.processPendingBatch();

    // Opening BEFORE scheduled opening time must fail 409 BEFORE_OPENING_TIME
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/envelopes/open-technical`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({})
      .expect(409);

    // Advance openingScheduledAt to past and open Cover 1 Technical
    await prisma.tender.update({
      where: { id: tenderId },
      data: { openingScheduledAt: new Date(Date.now() - 5_000) },
    });
    const openedC1 = await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/envelopes/open-technical`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({ notes: 'Public Cover 1 session' })
      .expect(200);
    expect(openedC1.body.cover1Opened).toBe(true);
    expect(openedC1.body.cover2Opened).toBe(false);
    // Pre-opening financial quotes are strictly omitted
    expect(
      openedC1.body.results.every((r: Record<string, unknown>) => r.financialTotal === undefined),
    ).toBe(true);

    // 5. Assign Dr. Marcus Chen, verify COI Gate + Cover 2 document seal blocks
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/evaluators`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({ membershipId: '33333333-3333-4333-8333-333333333305' })
      .expect(201);

    // Before COI clearance: evaluator cannot download Cover 1 or view proposals
    const evalPreCoi = await request(app!.getHttpServer())
      .get(`/api/v1/tenders/${tenderId}/evaluation`)
      .set('Cookie', evaluator.cookies)
      .expect(200);
    expect(evalPreCoi.body.results).toHaveLength(0);

    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${aC1}/download-url`)
      .set('Cookie', evaluator.cookies)
      .set('X-CSRF-Token', evaluator.csrf)
      .send({})
      .expect(403);

    // Officer cannot download Cover 2 before open-financial
    const c2BlockedOff = await request(app!.getHttpServer())
      .post(`/api/v1/documents/${aC2}/download-url`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({})
      .expect(403);
    expect(c2BlockedOff.body.errorCode).toBe('ENVELOPE_LOCKED');

    // Declare COI -> Unlocks Cover 1 download, Cover 2 STILL blocked!
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/coi-declaration`)
      .set('Cookie', evaluator.cookies)
      .set('X-CSRF-Token', evaluator.csrf)
      .send({ decision: 'NO_CONFLICT' })
      .expect(201);

    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${aC1}/download-url`)
      .set('Cookie', evaluator.cookies)
      .set('X-CSRF-Token', evaluator.csrf)
      .send({})
      .expect(200);

    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${aC2}/download-url`)
      .set('Cookie', evaluator.cookies)
      .set('X-CSRF-Token', evaluator.csrf)
      .send({})
      .expect(403);

    // Qualify prior to score submission must reject 422 INCOMPLETE_SCORES
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/envelopes/qualify-technical`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({
        decisions: [
          {
            proposalId: aSub2.body.proposal.id,
            techStatus: 'TECH_QUALIFIED',
            rationale: 'Premature',
          },
          { proposalId: bDraft.body.id, techStatus: 'TECH_DISQUALIFIED', rationale: 'Premature' },
        ],
      })
      .expect(422);

    // Submit Evaluator technical scores for both proposals
    await request(app!.getHttpServer())
      .put(`/api/v1/tenders/${tenderId}/proposals/${aSub2.body.proposal.id}/scores`)
      .set('Cookie', evaluator.cookies)
      .set('X-CSRF-Token', evaluator.csrf)
      .send({
        submit: true,
        scores: [{ criterionId: critId, scoreValue: '92.00', comment: 'Meets all OCPP specs.' }],
      })
      .expect(200);

    await request(app!.getHttpServer())
      .put(`/api/v1/tenders/${tenderId}/proposals/${bDraft.body.id}/scores`)
      .set('Cookie', evaluator.cookies)
      .set('X-CSRF-Token', evaluator.csrf)
      .send({
        submit: true,
        scores: [
          { criterionId: critId, scoreValue: '45.00', comment: 'Missing fault isolation test.' },
        ],
      })
      .expect(200);

    // Qualify Vendor A, Disqualify Vendor B -> Open Cover 2 Financial
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/envelopes/qualify-technical`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({
        decisions: [
          {
            proposalId: aSub2.body.proposal.id,
            techStatus: 'TECH_QUALIFIED',
            rationale: 'Exceeds 70% technical floor cleanly.',
          },
          {
            proposalId: bDraft.body.id,
            techStatus: 'TECH_DISQUALIFIED',
            rationale: 'Score 45/100 falls below technical cut-off.',
          },
        ],
      })
      .expect(200);

    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/envelopes/open-financial`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({})
      .expect(200);

    // Qualified Vendor A Cover 2 IS now downloadable; Disqualified Vendor B Cover 2 STAYS PERMANENTLY LOCKED (403)
    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${aC2}/download-url`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({})
      .expect(200);

    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${bC2}/download-url`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({})
      .expect(403);

    // 6. Award: Single-bid justification + DUAL_APPROVAL SoD + Public Notice + Revocation
    // Without >= 30 char overrideJustification for single qualified bid -> 422
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/awards`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({
        winningProposalId: aSub2.body.proposal.id,
        awardAmount: '2100000.00',
        currency: 'USD',
        rationale: 'Top qualified QCBS scorer.',
      })
      .expect(422);

    const recAward = await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/awards`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({
        winningProposalId: aSub2.body.proposal.id,
        awardAmount: '2100000.00',
        currency: 'USD',
        rationale:
          'Apex CleanGrid achieved 92.00 technical score and passed financial envelope verification.',
        overrideJustification:
          'Only one bidder achieved technical qualification; independent cost estimate confirmed price reasonableness.',
      })
      .expect(201);
    const awardId = recAward.body.id as string;

    // Platform Admin & public cannot see unpublished RECOMMENDED award
    const anonPrePub = await request(app!.getHttpServer())
      .get(`/api/v1/tenders/${tenderId}/award`)
      .expect(200);
    expect(
      anonPrePub.text === 'null' ||
        anonPrePub.body === null ||
        Object.keys(anonPrePub.body).length === 0,
    ).toBe(true);

    // Officer cannot self-approve under Northstar DUAL_APPROVAL -> 403 SELF_APPROVAL_FORBIDDEN
    const selfAppr = await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/awards/${awardId}/approve`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({ decision: 'APPROVED', remarks: 'Attempting self-approval' })
      .expect(403);
    expect(selfAppr.body.errorCode).toBe('SELF_APPROVAL_FORBIDDEN');

    // Distinct Org Admin approves & Officer publishes
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/awards/${awardId}/approve`)
      .set('Cookie', orgAdmin.cookies)
      .set('X-CSRF-Token', orgAdmin.csrf)
      .send({ decision: 'APPROVED', remarks: 'Dual approval governance verified.' })
      .expect(200);

    const pubAward = await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/awards/${awardId}/publish`)
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrf)
      .send({ publicSummary: 'Contract awarded to Apex CleanGrid Systems at USD 2,100,000.00.' })
      .expect(200);
    expect(pubAward.body.status).toBe('PUBLISHED');

    // Public user now sees clean Award Notice without internal remarks
    const pubNotice = await request(app!.getHttpServer())
      .get(`/api/v1/tenders/${tenderId}/award`)
      .expect(200);
    expect(pubNotice.body.winningVendorName).toBe('Apex CleanGrid Systems');
    expect(pubNotice.body.approvals).toEqual([]);

    // Verify tender status = AWARDED & proposals status = SELECTED / UNSUCCESSFUL
    const finalTender = await prisma.tender.findUniqueOrThrow({ where: { id: tenderId } });
    expect(finalTender.status).toBe('AWARDED');
    const propA = await prisma.proposal.findUniqueOrThrow({
      where: { id: aSub2.body.proposal.id },
    });
    const propB = await prisma.proposal.findUniqueOrThrow({ where: { id: bDraft.body.id } });
    expect(propA.status).toBe('SELECTED');
    expect(propB.status).toBe('UNSUCCESSFUL');

    // Revoke award cleanly
    await request(app!.getHttpServer())
      .post(`/api/v1/tenders/${tenderId}/awards/${awardId}/revoke`)
      .set('Cookie', orgAdmin.cookies)
      .set('X-CSRF-Token', orgAdmin.csrf)
      .send({ reason: 'Post-award bond irregularity uncovered during contract execution review.' })
      .expect(200);
    const revertedTender = await prisma.tender.findUniqueOrThrow({ where: { id: tenderId } });
    expect(revertedTender.status).toBe('EVALUATION');
  });
});
