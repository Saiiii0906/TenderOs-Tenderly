const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://postgres:postgres@127.0.0.1:5432/tenderly_test?schema=public';

function assertSafeTestDatabaseUrl(url: string): void {
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace('/', '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing destructive DB test setup against non-test DB "${dbName}"`);
  }
}

import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TransactionService } from '../../src/infrastructure/transactions/transaction.service';
import { OutboxService } from '../../src/infrastructure/outbox/outbox.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { TendersService } from '../../src/modules/tenders/tenders.service';
import { OutboxWorkerService } from '../../src/modules/outbox-worker/outbox-worker.service';
import { ConfigService } from '@nestjs/config';
import { AuthenticatedPrincipal } from '../../src/common/types/request-context';
import { DocumentScanService } from '../../src/modules/documents/document-scan.service';

describe('Phase 6 Tender Amendments, Concurrency, 72h Rule & Outbox Integration', () => {
  let prisma: PrismaService;
  let txService: TransactionService;
  let outboxService: OutboxService;
  let auditService: AuditService;
  let tendersService: TendersService;
  let outboxWorker: OutboxWorkerService;

  beforeAll(async () => {
    assertSafeTestDatabaseUrl(TEST_DB_URL);
    process.env.DATABASE_URL = TEST_DB_URL;
    prisma = new PrismaService();
    await prisma.$connect();
    txService = new TransactionService(prisma);
    outboxService = new OutboxService(prisma);
    auditService = new AuditService(prisma);
    tendersService = new TendersService(prisma, txService, outboxService, auditService);
    outboxWorker = new OutboxWorkerService(
      { get: (_k: string, d?: unknown) => d } as unknown as ConfigService,
      outboxService,
      prisma,
      { processScanJob: jest.fn() } as unknown as DocumentScanService,
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        outbox_events,
        notifications,
        clarification_answers,
        clarification_questions,
        tender_amendments,
        tender_documents,
        tender_requirements,
        evaluation_criteria,
        tender_versions,
        tenders,
        stored_files,
        sessions,
        role_assignments,
        memberships,
        organizations,
        users
      RESTART IDENTITY CASCADE;
    `);
  });

  async function createPublishedFixture(hoursUntilDeadline: number) {
    const buyer = await prisma.organization.create({
      data: {
        name: 'Transit Dept',
        orgType: 'BUYER',
        status: 'ACTIVE',
        registrationNumber: `B-${Date.now()}`,
        amendmentExtensionHours: 72,
      },
    });
    const vendorOrg = await prisma.organization.create({
      data: {
        name: 'Grid Vendor',
        orgType: 'VENDOR',
        status: 'ACTIVE',
        registrationNumber: `V-${Date.now()}`,
      },
    });
    const officer = await prisma.user.create({
      data: { email: 'off@phase6.test', passwordHash: 'h', fullName: 'Officer One' },
    });
    const vendorUser = await prisma.user.create({
      data: { email: 'ven@phase6.test', passwordHash: 'h', fullName: 'Vendor User' },
    });
    await prisma.membership.create({
      data: { userId: officer.id, organizationId: buyer.id, status: 'ACTIVE' },
    });
    await prisma.membership.create({
      data: { userId: vendorUser.id, organizationId: vendorOrg.id, status: 'ACTIVE' },
    });

    const cleanDoc = await prisma.storedFile.create({
      data: {
        organizationId: buyer.id,
        uploadedByUserId: officer.id,
        s3Bucket: 'tenderly-documents',
        s3Key: `clean/${buyer.id}/doc.pdf`,
        s3VersionId: 'ver-1',
        originalFilename: 'rfp.pdf',
        declaredMime: 'application/pdf',
        detectedMime: 'application/pdf',
        byteSize: BigInt(1024),
        status: 'AVAILABLE',
        visibilityScope: 'PUBLIC_TENDER',
        sha256Checksum: 'abc123',
      },
    });

    const principal: AuthenticatedPrincipal = {
      userId: officer.id,
      email: officer.email,
      fullName: officer.fullName,
      sessionId: 'sess-1',
      activeMembershipId: 'mem-1',
      activeOrgId: buyer.id,
      activeOrgType: 'BUYER',
      activeRole: 'PROCUREMENT_OFFICER',
      isCookieAuth: false,
    };

    const nowMs = Date.now();
    const draft = await tendersService.createDraft(
      principal,
      {
        title: 'Fleet Charging Infrastructure Package',
        category: 'Clean Energy & Fleet',
        envelopeMode: 'TWO_ENVELOPE',
        awardMethod: 'QCBS',
        currency: 'USD',
        scopeSummary: 'Supply and installation of rapid transit chargers across three depots.',
        clarificationDeadlineUtc: new Date(nowMs + 2 * 3_600_000).toISOString(),
        submissionDeadlineUtc: new Date(nowMs + hoursUntilDeadline * 3_600_000).toISOString(),
        openingScheduledUtc: new Date(nowMs + (hoursUntilDeadline + 24) * 3_600_000).toISOString(),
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
            title: 'Architecture',
            weight: '60',
            maxScore: '100',
          },
          {
            code: 'TECH-02',
            category: 'TECHNICAL',
            title: 'Experience',
            weight: '40',
            maxScore: '100',
          },
        ],
        documentIds: [cleanDoc.id],
      },
      'req-draft',
    );

    const published = await tendersService.publish(principal, draft.id, 'req-pub');
    return { buyer, vendorOrg, vendorUser, officer, principal, cleanDoc, published };
  }

  it('enforces immutable v1, 72h substantive amendment extension rule, and deduplicated notifications', async () => {
    // 24h left -> within 72h rule window
    const { principal, published, vendorUser } = await createPublishedFixture(24);
    expect(published.status).toBe('PUBLISHED');
    expect(published.currentVersion).toBe(1);

    // Direct draft edit rejected once PUBLISHED
    await expect(
      tendersService.updateDraft(principal, published.id, { title: 'Tampered' }, 'req-patch'),
    ).rejects.toMatchObject({ status: 409 });

    // Substantive amendment without >=72h extension must fail 422
    await expect(
      tendersService.amend(
        principal,
        published.id,
        {
          expectedVersion: 1,
          amendmentType: 'SUBSTANTIVE',
          summary: 'Clarified depot voltage specification',
          reason: 'Vendor pre-bid question requested 800V DC clarify.',
          scopeSummary: 'Updated 800V DC bus rapid transit charging scope.',
          submissionDeadlineUtc: new Date(Date.now() + 30 * 3_600_000).toISOString(),
          openingScheduledUtc: new Date(Date.now() + 40 * 3_600_000).toISOString(),
        },
        'req-amend-short',
      ),
    ).rejects.toMatchObject({ status: 422 });

    // Valid extension >= now + 72h succeeds and records v2 preserving v1 snapshot
    const extendedSub = new Date(Date.now() + 73 * 3_600_000).toISOString();
    const extendedOpen = new Date(Date.now() + 80 * 3_600_000).toISOString();
    const { tender: v2Tender, amendment } = await tendersService.amend(
      principal,
      published.id,
      {
        expectedVersion: 1,
        amendmentType: 'SUBSTANTIVE',
        summary: 'Extended deadline under 72h rule + updated 800V specification',
        reason: 'Fair vendor response window under BD-04 policy.',
        scopeSummary: 'Updated 800V DC bus rapid transit charging scope.',
        submissionDeadlineUtc: extendedSub,
        openingScheduledUtc: extendedOpen,
      },
      'req-amend-ok',
    );

    expect(v2Tender.currentVersion).toBe(2);
    expect(amendment.extensionApplied).toBe(true);
    expect(v2Tender.versions).toHaveLength(2);
    const v1Snapshot = v2Tender.versions.find((v) => v.versionNumber === 1);
    const v2Snapshot = v2Tender.versions.find((v) => v.versionNumber === 2);
    expect(v1Snapshot?.scopeSummary).toContain('rapid transit chargers across three depots');
    expect(v2Snapshot?.scopeSummary).toContain('800V DC');

    // Outbox processes published & amended notifications once without duplication
    const processed = await outboxWorker.processPendingBatch(10);
    expect(processed).toBe(2);
    const processedAgain = await outboxWorker.processPendingBatch(10);
    expect(processedAgain).toBe(0);

    const vendorNotifs = await prisma.notification.findMany({
      where: { recipientUserId: vendorUser.id },
    });
    expect(vendorNotifs).toHaveLength(2);
  });

  it('prevents stale version overwrites under concurrent amendments', async () => {
    const { principal, published } = await createPublishedFixture(100);
    const sub = new Date(Date.now() + 120 * 3_600_000).toISOString();
    const open = new Date(Date.now() + 130 * 3_600_000).toISOString();

    const [r1, r2] = await Promise.allSettled([
      tendersService.amend(
        principal,
        published.id,
        {
          expectedVersion: 1,
          amendmentType: 'DEADLINE_ONLY',
          summary: 'Amendment Race A',
          reason: 'Concurrent test A',
          submissionDeadlineUtc: sub,
          openingScheduledUtc: open,
        },
        'req-race-a',
      ),
      tendersService.amend(
        principal,
        published.id,
        {
          expectedVersion: 1,
          amendmentType: 'DEADLINE_ONLY',
          summary: 'Amendment Race B',
          reason: 'Concurrent test B',
          submissionDeadlineUtc: sub,
          openingScheduledUtc: open,
        },
        'req-race-b',
      ),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });
});
