const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://postgres:postgres@127.0.0.1:5432/tenderly_test?schema=public';
const SEED_PASSWORD = process.env.DEV_SEED_PASSWORD ?? 'TenderlyDev!2026';

// Populate test env before AppModule evaluates ConfigModule.forRoot({ validate })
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
process.env.SMTP_HOST = '127.0.0.1';
process.env.SMTP_PORT = '1025';
process.env.SWAGGER_ENABLED = 'true';

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'node:child_process';
import request from 'supertest';
import { configureApp } from '../../src/app.bootstrap';
import { AppModule } from '../../src/app.module';
import { generateTotpCode } from '../../src/common/utilities/crypto.util';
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

describe('Tenderly API E2E Security & Workflow Verification (Real PostgreSQL + MinIO + Mailpit)', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;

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
    configureApp(app, { enableSwagger: true });
    await app.init();

    prisma = app.get(PrismaService);
    const s3 = app.get(S3StorageService);
    await s3.ensureLocalMinioBucket();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  async function loginAs(email: string, password = SEED_PASSWORD) {
    const res = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);

    const cookies = res.headers['set-cookie'];
    const csrfToken = extractCookieValue(cookies, 'tenderly_csrf');
    return {
      body: res.body,
      cookies,
      csrfToken,
      accessToken: res.body.accessToken as string,
    };
  }

  it('1-5, 16. Health checks, Login, Invalid Credentials, Logout, Session Revocation & Unauth 401', async () => {
    await request(app!.getHttpServer()).get('/api/v1/health/live').expect(200);
    const ready = await request(app!.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(ready.body).toEqual(expect.objectContaining({ db: 'up', s3: 'up' }));

    await request(app!.getHttpServer()).get('/api/v1/auth/me').expect(401);

    await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'officer@northstar.dev', password: 'WrongPassword!' })
      .expect(401);

    const officer = await loginAs('officer@northstar.dev');
    expect(officer.body.user.email).toBe('officer@northstar.dev');
    expect(officer.csrfToken.length).toBeGreaterThan(10);

    await request(app!.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .expect(204);

    await request(app!.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${officer.accessToken}`)
      .expect(401);
  });

  it('6, 7, 8, 11. Enforces Platform Admin Blindness and Cross-Tenant Isolation', async () => {
    const admin = await loginAs('platform.admin@tenderly.dev');
    const vendor = await loginAs('vendor@apexcleangrid.dev');

    const telemetry = await request(app!.getHttpServer())
      .get('/api/v1/admin/ai-telemetry')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect(telemetry.body.totals).toBeDefined();

    const blindVendor = await request(app!.getHttpServer())
      .get('/api/v1/vendors/profile')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(403);
    expect(blindVendor.body.errorCode).toBe('PLATFORM_ADMIN_BLINDNESS');

    await request(app!.getHttpServer())
      .post('/api/v1/documents/upload-requests')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        originalFilename: 'peek.pdf',
        declaredMime: 'application/pdf',
        byteSize: 100,
        visibilityScope: 'PUBLIC_TENDER',
      })
      .expect(403);

    const northstarOrgId = '11111111-1111-4111-8111-111111111102';
    await request(app!.getHttpServer())
      .patch(`/api/v1/organizations/${northstarOrgId}/status`)
      .set('Authorization', `Bearer ${vendor.accessToken}`)
      .send({ status: 'SUSPENDED' })
      .expect(403);

    await request(app!.getHttpServer())
      .get(`/api/v1/organizations/${northstarOrgId}`)
      .set('Authorization', `Bearer ${vendor.accessToken}`)
      .expect(403);
  });

  it('9, 10, 12. Org Admin Membership Governance, Role Escalation Prevention & CSRF Rejection', async () => {
    const orgAdmin = await loginAs('org.admin@northstar.dev');
    const northstarOrgId = orgAdmin.body.activeMembership.organizationId;

    const csrfFail = await request(app!.getHttpServer())
      .patch(`/api/v1/organizations/${northstarOrgId}/settings`)
      .set('Cookie', orgAdmin.cookies)
      .send({ awardApprovalMode: 'DUAL_APPROVAL' })
      .expect(403);
    expect(csrfFail.body.errorCode).toBe('CSRF_TOKEN_INVALID');

    await request(app!.getHttpServer())
      .patch(`/api/v1/organizations/${northstarOrgId}/settings`)
      .set('Cookie', orgAdmin.cookies)
      .set('X-CSRF-Token', orgAdmin.csrfToken)
      .send({ awardApprovalMode: 'DUAL_APPROVAL', amendmentExtensionHours: 72 })
      .expect(200);

    await request(app!.getHttpServer())
      .post(`/api/v1/organizations/${northstarOrgId}/memberships`)
      .set('Authorization', `Bearer ${orgAdmin.accessToken}`)
      .send({ email: 'escalate@northstar.dev', fullName: 'Esc Test', role: 'PLATFORM_ADMIN' })
      .expect(403);

    await request(app!.getHttpServer())
      .post(`/api/v1/organizations/${northstarOrgId}/memberships`)
      .set('Authorization', `Bearer ${orgAdmin.accessToken}`)
      .send({ email: 'mismatch@northstar.dev', fullName: 'Vendor Test', role: 'VENDOR' })
      .expect(403);

    const invited = await request(app!.getHttpServer())
      .post(`/api/v1/organizations/${northstarOrgId}/memberships`)
      .set('Authorization', `Bearer ${orgAdmin.accessToken}`)
      .send({
        email: `eval.${Date.now()}@northstar.dev`,
        fullName: 'Dr. Nina Patel',
        role: 'EVALUATOR',
      })
      .expect(201);
    expect(invited.body.role).toBe('EVALUATOR');
  });

  it('14, 15. MinIO Private S3 Staging Upload, Confirmation Quarantine & Safe Audit Records', async () => {
    const vendor = await loginAs('vendor@apexcleangrid.dev');
    const vertex = await loginAs('vendor@vertexgrid.dev');

    const samplePdf = Buffer.from('%PDF-1.4\n%%EOF\n', 'utf8');
    const uploadReq = await request(app!.getHttpServer())
      .post('/api/v1/documents/upload-requests')
      .set('Authorization', `Bearer ${vendor.accessToken}`)
      .send({
        originalFilename: 'iso-compliance.pdf',
        declaredMime: 'application/pdf',
        byteSize: samplePdf.byteLength,
        visibilityScope: 'VENDOR_VAULT',
      })
      .expect(201);

    const putRes = await fetch(uploadReq.body.presignedPutUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: samplePdf,
    });
    expect(putRes.ok).toBe(true);

    const confirmed = await request(app!.getHttpServer())
      .post(`/api/v1/documents/${uploadReq.body.file.id}/confirm`)
      .set('Authorization', `Bearer ${vendor.accessToken}`)
      .expect(202);
    expect(confirmed.body.status).toBe('SCANNING');

    const dlBlocked = await request(app!.getHttpServer())
      .post(`/api/v1/documents/${uploadReq.body.file.id}/download-url`)
      .set('Authorization', `Bearer ${vendor.accessToken}`)
      .expect(403);
    expect(dlBlocked.body.errorCode).toBe('FILE_NOT_AVAILABLE');

    await request(app!.getHttpServer())
      .post(`/api/v1/documents/${uploadReq.body.file.id}/download-url`)
      .set('Authorization', `Bearer ${vertex.accessToken}`)
      .expect(404);

    const auditRes = await request(app!.getHttpServer())
      .get('/api/v1/audit-events')
      .set('Authorization', `Bearer ${vendor.accessToken}`)
      .expect(200);
    expect(auditRes.body.data.length).toBeGreaterThan(0);
  });

  it('MFA Enrollment + Verification, Org Switching Token Rotation & Password Reset via Mailpit', async () => {
    const officer = await loginAs('officer@northstar.dev');
    const metroMem = officer.body.memberships.find(
      (m: { organizationId: string }) =>
        m.organizationId === '11111111-1111-4111-8111-111111111103',
    );
    expect(metroMem).toBeDefined();

    const switched = await request(app!.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', officer.cookies)
      .set('X-CSRF-Token', officer.csrfToken)
      .send({ activeMembershipId: metroMem.id })
      .expect(200);
    expect(switched.body.activeMembership.organizationId).toBe(
      '11111111-1111-4111-8111-111111111103',
    );

    // Enroll + verify TOTP MFA on evaluator
    const evalLogin = await loginAs('evaluator@northstar.dev');
    const enroll = await request(app!.getHttpServer())
      .post('/api/v1/auth/mfa/enroll')
      .set('Authorization', `Bearer ${evalLogin.accessToken}`)
      .expect(201);
    const code = generateTotpCode(enroll.body.secret);

    await request(app!.getHttpServer())
      .post('/api/v1/auth/mfa/verify')
      .set('Authorization', `Bearer ${evalLogin.accessToken}`)
      .send({ totpCode: code })
      .expect(200);

    await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'evaluator@northstar.dev', password: SEED_PASSWORD })
      .expect(401);

    await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'evaluator@northstar.dev', password: SEED_PASSWORD, totpCode: code })
      .expect(200);

    await prisma.user.update({
      where: { email: 'evaluator@northstar.dev' },
      data: { mfaEnabled: false, mfaSecretEnc: null },
    });

    // Verify password reset email lands in Mailpit & revokes sessions
    await request(app!.getHttpServer())
      .post('/api/v1/auth/password-reset/request')
      .send({ email: 'vendor@vertexgrid.dev' })
      .expect(200);

    const mpRes = await fetch('http://127.0.0.1:8025/api/v1/messages?limit=5');
    expect(mpRes.ok).toBe(true);
    const mpBody = (await mpRes.json()) as { messages?: Array<{ ID: string; Snippet: string }> };
    const msgId = mpBody.messages?.[0]?.ID;
    expect(msgId).toBeDefined();

    const msgDetailRes = await fetch(`http://127.0.0.1:8025/api/v1/message/${msgId}`);
    const msgDetail = (await msgDetailRes.json()) as { Text: string };
    const tokenMatch = /resetToken=([^\s&]+)/.exec(msgDetail.Text);
    expect(tokenMatch?.[1]).toBeDefined();
    const rawResetToken = decodeURIComponent(tokenMatch![1]);

    const vertexBefore = await loginAs('vendor@vertexgrid.dev');
    await request(app!.getHttpServer())
      .post('/api/v1/auth/password-reset/confirm')
      .send({ token: rawResetToken, newPassword: 'NewStrongPassword!2026' })
      .expect(200);

    // Prior session must be revoked (401)
    await request(app!.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${vertexBefore.accessToken}`)
      .expect(401);

    // New password works, then restore seed password cleanly
    await loginAs('vendor@vertexgrid.dev', 'NewStrongPassword!2026');
    execSync('npx tsx prisma/seed.ts', {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: TEST_DB_URL },
      stdio: 'pipe',
    });
  });

  it('13. Rate limiting enforces 429 after burst threshold on auth endpoint', async () => {
    let saw429 = false;
    for (let i = 0; i < 20; i += 1) {
      const r = await request(app!.getHttpServer())
        .post('/api/v1/auth/password-reset/request')
        .send({ email: 'nobody@example.com' });
      if (r.status === 429) {
        saw429 = true;
        break;
      }
    }
    expect(saw429).toBe(true);
  });
});
