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

import { createHash } from 'node:crypto';
import { AuthenticatedPrincipal } from '../../src/common/types/request-context';
import { OutboxService } from '../../src/infrastructure/outbox/outbox.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TransactionService } from '../../src/infrastructure/transactions/transaction.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { AwardsService } from '../../src/modules/awards/awards.service';
import { EnvelopeOpeningService } from '../../src/modules/envelope-opening/envelope-opening.service';
import { EvaluationsService } from '../../src/modules/evaluations/evaluations.service';
import { ProposalsService } from '../../src/modules/proposals/proposals.service';
import { TendersService } from '../../src/modules/tenders/tenders.service';

describe('Phase 9B Integration: Concurrency Races, Duplicate Requests & Award Approvals', () => {
  let prisma: PrismaService;
  let txService: TransactionService;
  let outboxService: OutboxService;
  let auditService: AuditService;
  let tendersService: TendersService;
  let proposalsService: ProposalsService;
  let evaluationsService: EvaluationsService;
  let openingService: EnvelopeOpeningService;
  let awardsService: AwardsService;

  beforeAll(async () => {
    assertSafeTestDatabaseUrl(TEST_DB_URL);
    process.env.DATABASE_URL = TEST_DB_URL;
    prisma = new PrismaService();
    await prisma.$connect();
    txService = new TransactionService(prisma);
    outboxService = new OutboxService(prisma);
    auditService = new AuditService(prisma);
    tendersService = new TendersService(prisma, txService, outboxService, auditService);
    proposalsService = new ProposalsService(
      prisma,
      txService,
      outboxService,
      auditService,
      tendersService,
    );
    evaluationsService = new EvaluationsService(prisma, txService, outboxService, auditService);
    openingService = new EnvelopeOpeningService(txService, auditService, evaluationsService);
    awardsService = new AwardsService(prisma, txService, outboxService, auditService);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        award_publications,
        award_approvals,
        awards,
        evaluation_results,
        evaluation_comments,
        evaluation_scores,
        coi_declarations,
        evaluator_assignments,
        envelope_opening_events,
        submission_receipts,
        proposal_documents,
        proposal_envelopes,
        proposal_versions,
        proposals,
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

  async function seedConcurrencyScenario(deadlineOffsetMs = 3600_000) {
    const uid = Math.random().toString(36).slice(2, 7);
    const buyer = await prisma.organization.create({
      data: {
        name: `Buyer Concurrency ${uid}`,
        orgType: 'BUYER',
        status: 'ACTIVE',
        registrationNumber: `B-CONC-${uid}`,
        countryCode: 'US',
        awardApprovalMode: 'DUAL_APPROVAL',
        amendmentExtensionHours: 72,
      },
    });
    const vendor = await prisma.organization.create({
      data: {
        name: `Vendor Concurrency ${uid}`,
        orgType: 'VENDOR',
        status: 'ACTIVE',
        registrationNumber: `V-CONC-${uid}`,
        countryCode: 'US',
      },
    });
    const officerUser = await prisma.user.create({
      data: { email: `off-${uid}@t.dev`, fullName: 'Officer', passwordHash: 'h', status: 'ACTIVE' },
    });
    const adminUser = await prisma.user.create({
      data: { email: `adm-${uid}@t.dev`, fullName: 'Admin', passwordHash: 'h', status: 'ACTIVE' },
    });
    const evalUser = await prisma.user.create({
      data: { email: `ev-${uid}@t.dev`, fullName: 'Eval', passwordHash: 'h', status: 'ACTIVE' },
    });
    const vendorUser = await prisma.user.create({
      data: { email: `vnd-${uid}@t.dev`, fullName: 'Vendor', passwordHash: 'h', status: 'ACTIVE' },
    });

    const offMem = await prisma.membership.create({
      data: { userId: officerUser.id, organizationId: buyer.id, status: 'ACTIVE' },
    });
    await prisma.roleAssignment.create({
      data: {
        membershipId: offMem.id,
        role: 'PROCUREMENT_OFFICER',
        active: true,
        assignedByUserId: officerUser.id,
      },
    });
    const admMem = await prisma.membership.create({
      data: { userId: adminUser.id, organizationId: buyer.id, status: 'ACTIVE' },
    });
    await prisma.roleAssignment.create({
      data: {
        membershipId: admMem.id,
        role: 'ORG_ADMIN',
        active: true,
        assignedByUserId: officerUser.id,
      },
    });
    const evMem = await prisma.membership.create({
      data: { userId: evalUser.id, organizationId: buyer.id, status: 'ACTIVE' },
    });
    await prisma.roleAssignment.create({
      data: {
        membershipId: evMem.id,
        role: 'EVALUATOR',
        active: true,
        assignedByUserId: officerUser.id,
      },
    });
    const vMem = await prisma.membership.create({
      data: { userId: vendorUser.id, organizationId: vendor.id, status: 'ACTIVE' },
    });
    await prisma.roleAssignment.create({
      data: {
        membershipId: vMem.id,
        role: 'VENDOR',
        active: true,
        assignedByUserId: vendorUser.id,
      },
    });

    const now = Date.now();
    const subDeadline = new Date(now + deadlineOffsetMs);
    const tender = await prisma.tender.create({
      data: {
        buyerOrgId: buyer.id,
        createdByUserId: officerUser.id,
        referenceCode: `TND-9B-${uid}`,
        title: 'Concurrency Verification Tender',
        category: 'Cybersecurity',
        status: 'PUBLISHED',
        envelopeMode: 'SINGLE',
        awardMethod: 'L1',
        currentVersion: 1,
        estimatedValue: '500000.00',
        currency: 'USD',
        clarificationDeadline: new Date(subDeadline.getTime() - 600_000),
        submissionDeadline: subDeadline,
        openingScheduledAt: new Date(subDeadline.getTime() + 60_000),
        publishedAt: new Date(now - 3600_000),
      },
    });
    const ver = await prisma.tenderVersion.create({
      data: {
        tenderId: tender.id,
        versionNumber: 1,
        title: tender.title,
        scopeSummary: 'Concurrency scope.',
        clarificationDeadline: tender.clarificationDeadline,
        submissionDeadline: tender.submissionDeadline,
        openingScheduledAt: tender.openingScheduledAt,
        technicalWeight: '100.00',
        financialWeight: '0.00',
        snapshotHash: createHash('sha256').update(tender.id).digest('hex'),
        publishedByUserId: officerUser.id,
      },
    });
    const crit = await prisma.evaluationCriteria.create({
      data: {
        tenderVersionId: ver.id,
        code: 'FIN-1',
        category: 'FINANCIAL',
        title: 'Cost',
        weight: '100.00',
        maxScore: '100.00',
        displayOrder: 0,
      },
    });
    const vFile = await prisma.storedFile.create({
      data: {
        organizationId: vendor.id,
        uploadedByUserId: vendorUser.id,
        s3Bucket: 'tenderly-documents',
        s3Key: `clean/${vendor.id}/combined-${uid}.pdf`,
        originalFilename: 'combined.pdf',
        declaredMime: 'application/pdf',
        detectedMime: 'application/pdf',
        byteSize: BigInt(1024),
        status: 'AVAILABLE',
        visibilityScope: 'PROPOSAL_COVER_1',
        s3VersionId: 'v1-int-9b',
        sha256Checksum: createHash('sha256').update('combined').digest('hex'),
      },
    });

    const pOfficer: AuthenticatedPrincipal = {
      userId: officerUser.id,
      email: officerUser.email,
      fullName: officerUser.fullName,
      sessionId: 's-off',
      activeMembershipId: offMem.id,
      activeOrgId: buyer.id,
      activeOrgType: 'BUYER',
      activeRole: 'PROCUREMENT_OFFICER',
      isCookieAuth: true,
    };
    const pAdmin: AuthenticatedPrincipal = {
      ...pOfficer,
      userId: adminUser.id,
      email: adminUser.email,
      fullName: adminUser.fullName,
      sessionId: 's-adm',
      activeMembershipId: admMem.id,
      activeRole: 'ORG_ADMIN',
    };
    const pEval: AuthenticatedPrincipal = {
      ...pOfficer,
      userId: evalUser.id,
      email: evalUser.email,
      fullName: evalUser.fullName,
      sessionId: 's-ev',
      activeMembershipId: evMem.id,
      activeRole: 'EVALUATOR',
    };
    const pVendor: AuthenticatedPrincipal = {
      userId: vendorUser.id,
      email: vendorUser.email,
      fullName: vendorUser.fullName,
      sessionId: 's-vnd',
      activeMembershipId: vMem.id,
      activeOrgId: vendor.id,
      activeOrgType: 'VENDOR',
      activeRole: 'VENDOR',
      isCookieAuth: true,
    };

    return {
      tender,
      crit,
      vFile,
      evMem,
      pOfficer,
      pAdmin,
      pEval,
      pVendor,
    };
  }

  it('handles 5 concurrent duplicate submissions with same Idempotency-Key & rejects distinct-key duplicates', async () => {
    const ctx = await seedConcurrencyScenario(3600_000);
    const draft = await proposalsService.createDraft(
      ctx.pVendor,
      ctx.tender.id,
      { acknowledgedTenderVersion: 1 },
      'req-draft',
    );
    await proposalsService.updateDraft(
      ctx.pVendor,
      ctx.tender.id,
      draft.id,
      {
        acknowledgedTenderVersion: 1,
        lockVersion: draft.lockVersion,
        cover1FileIds: [ctx.vFile.id],
        cover2FileIds: [],
        financialTotal: '150000.00',
        currency: 'USD',
      },
      'req-upd',
    );

    // 5 concurrent identical submissions sharing same Idempotency-Key -> all return same single receipt
    const sameKey = 'idem-concurrent-same-key-9b';
    const parallelSame = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        proposalsService.submit(
          ctx.pVendor,
          ctx.tender.id,
          draft.id,
          { acknowledgedTenderVersion: 1 },
          sameKey,
          `req-sub-${idx}`,
        ),
      ),
    );
    const receiptCodes = new Set(parallelSame.map((r) => r.receipt.receiptCode));
    expect(receiptCodes.size).toBe(1);
    expect(await prisma.submissionReceipt.count({ where: { tenderId: ctx.tender.id } })).toBe(1);

    // Concurrent distinct-key submissions on already-submitted proposal must reject cleanly
    const parallelDiff = await Promise.allSettled(
      Array.from({ length: 3 }, (_, idx) =>
        proposalsService.submit(
          ctx.pVendor,
          ctx.tender.id,
          draft.id,
          { acknowledgedTenderVersion: 1 },
          `idem-distinct-${idx}-${Date.now()}`,
          `req-diff-${idx}`,
        ),
      ),
    );
    expect(parallelDiff.every((r) => r.status === 'rejected')).toBe(true);
    expect(await prisma.submissionReceipt.count({ where: { tenderId: ctx.tender.id } })).toBe(1);
  });

  it('rejects submission waiting on tender row lock once post-lock clock_timestamp() passes deadline', async () => {
    // Complete all fixture & draft setup BEFORE setting the short 250ms cutoff
    const ctx = await seedConcurrencyScenario(3600_000);
    const draft = await proposalsService.createDraft(
      ctx.pVendor,
      ctx.tender.id,
      { acknowledgedTenderVersion: 1 },
      'req-draft-race',
    );
    await proposalsService.updateDraft(
      ctx.pVendor,
      ctx.tender.id,
      draft.id,
      {
        acknowledgedTenderVersion: 1,
        lockVersion: draft.lockVersion,
        cover1FileIds: [ctx.vFile.id],
        cover2FileIds: [],
        financialTotal: '140000.00',
        currency: 'USD',
      },
      'req-upd-race',
    );

    const deadlineAt = Date.now() + 250;
    await prisma.tender.update({
      where: { id: ctx.tender.id },
      data: {
        clarificationDeadline: new Date(deadlineAt - 600_000),
        submissionDeadline: new Date(deadlineAt),
        openingScheduledAt: new Date(deadlineAt + 60_000),
      },
    });

    let signalLockAcquired!: () => void;
    const lockAcquired = new Promise<void>((resolve) => {
      signalLockAcquired = resolve;
    });

    // Hold FOR UPDATE row lock across the deadline, releasing strictly after deadlineAt
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM tenders WHERE id = ${ctx.tender.id}::uuid FOR UPDATE`;
      signalLockAcquired();
      const waitMs = Math.max(50, deadlineAt + 120 - Date.now());
      await new Promise((r) => setTimeout(r, waitMs));
    });

    await lockAcquired;
    // Submit starts strictly BEFORE cutoff and blocks on the FOR UPDATE row lock
    expect(Date.now()).toBeLessThan(deadlineAt);

    let settledBeforeRelease = false;
    const lateSubmitPromise = proposalsService
      .submit(
        ctx.pVendor,
        ctx.tender.id,
        draft.id,
        { acknowledgedTenderVersion: 1 },
        'idem-lock-across-deadline',
        'req-late-lock',
      )
      .finally(() => {
        settledBeforeRelease = true;
      });

    // Confirm submission is blocked waiting on the lock while deadline passes
    await new Promise((r) => setTimeout(r, 80));
    expect(settledBeforeRelease).toBe(false);

    await expect(lateSubmitPromise).rejects.toThrow(/deadline|cutoff|passed/i);
    await holder;
    expect(await prisma.submissionReceipt.count({ where: { tenderId: ctx.tender.id } })).toBe(0);
  });

  it('prevents duplicate concurrent award approvals in DUAL_APPROVAL mode', async () => {
    const ctx = await seedConcurrencyScenario(3600_000);
    const draft = await proposalsService.createDraft(
      ctx.pVendor,
      ctx.tender.id,
      { acknowledgedTenderVersion: 1 },
      'req-d',
    );
    await proposalsService.updateDraft(
      ctx.pVendor,
      ctx.tender.id,
      draft.id,
      {
        acknowledgedTenderVersion: 1,
        lockVersion: draft.lockVersion,
        cover1FileIds: [ctx.vFile.id],
        cover2FileIds: [],
        financialTotal: '200000.00',
        currency: 'USD',
      },
      'req-u',
    );
    await proposalsService.submit(
      ctx.pVendor,
      ctx.tender.id,
      draft.id,
      { acknowledgedTenderVersion: 1 },
      'idem-award-race',
      'req-s',
    );

    await prisma.tender.update({
      where: { id: ctx.tender.id },
      data: {
        status: 'SUBMISSION_CLOSED',
        clarificationDeadline: new Date(Date.now() - 180_000),
        submissionDeadline: new Date(Date.now() - 120_000),
        openingScheduledAt: new Date(Date.now() - 60_000),
      },
    });
    await openingService.openCombined(ctx.pOfficer, ctx.tender.id, { notes: 'Open' }, 'req-open');
    await evaluationsService.assignEvaluator(
      ctx.pOfficer,
      ctx.tender.id,
      { membershipId: ctx.evMem.id, scope: 'ALL' },
      'req-assign',
    );
    await evaluationsService.declareCoi(
      ctx.pEval,
      ctx.tender.id,
      { decision: 'NO_CONFLICT' },
      'req-coi',
    );
    await evaluationsService.submitScores(
      ctx.pEval,
      ctx.tender.id,
      draft.id,
      {
        submit: true,
        scores: [{ criterionId: ctx.crit.id, scoreValue: '95', comment: 'Strong proposal' }],
      },
      'req-score',
    );
    await openingService.qualifyTechnical(
      ctx.pOfficer,
      ctx.tender.id,
      {
        decisions: [
          {
            proposalId: draft.id,
            techStatus: 'TECH_QUALIFIED',
            rationale: 'Meets all mandatory technical & compliance requirements cleanly.',
          },
        ],
      },
      'req-qual',
    );

    const award = await awardsService.recommend(
      ctx.pOfficer,
      ctx.tender.id,
      {
        winningProposalId: draft.id,
        awardAmount: '200000.00',
        currency: 'USD',
        rationale: 'Lowest evaluated compliant single bidder.',
        overrideJustification: 'Single compliant bidder verified against market benchmark pricing.',
      },
      'req-rec',
    );

    const results = await Promise.allSettled([
      awardsService.approve(
        ctx.pAdmin,
        ctx.tender.id,
        award.id,
        { decision: 'APPROVED', remarks: 'Approved #1' },
        'req-app-1',
      ),
      awardsService.approve(
        ctx.pAdmin,
        ctx.tender.id,
        award.id,
        { decision: 'APPROVED', remarks: 'Approved #2' },
        'req-app-2',
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(await prisma.awardApproval.count({ where: { awardId: award.id } })).toBe(1);
  });
});
