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

import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { AuthenticatedPrincipal } from '../../src/common/types/request-context';
import { OutboxService } from '../../src/infrastructure/outbox/outbox.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TransactionService } from '../../src/infrastructure/transactions/transaction.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { AwardsService } from '../../src/modules/awards/awards.service';
import { DocumentScanService } from '../../src/modules/documents/document-scan.service';
import { EnvelopeOpeningService } from '../../src/modules/envelope-opening/envelope-opening.service';
import { EvaluationsService } from '../../src/modules/evaluations/evaluations.service';
import { OutboxWorkerService } from '../../src/modules/outbox-worker/outbox-worker.service';
import { ProposalsService } from '../../src/modules/proposals/proposals.service';
import { TendersService } from '../../src/modules/tenders/tenders.service';

describe('Phase 7 Integration: Deadline Automation, Race Locks, Decimal L1/QCBS & SoD', () => {
  let prisma: PrismaService;
  let txService: TransactionService;
  let outboxService: OutboxService;
  let auditService: AuditService;
  let tendersService: TendersService;
  let proposalsService: ProposalsService;
  let evaluationsService: EvaluationsService;
  let openingService: EnvelopeOpeningService;
  let awardsService: AwardsService;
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
    outboxWorker = new OutboxWorkerService(
      { get: (_k: string, d?: unknown) => d } as unknown as ConfigService,
      outboxService,
      prisma,
      { processScanJob: jest.fn() } as unknown as DocumentScanService,
      tendersService,
    );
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

  async function seedDomainScenario(options?: {
    awardApprovalMode?: 'SINGLE_OFFICER' | 'DUAL_APPROVAL';
    awardMethod?: 'L1' | 'QCBS' | 'HIGHEST_TECH';
    envelopeMode?: 'SINGLE' | 'TWO_ENVELOPE';
    deadlineOffsetMs?: number;
  }) {
    const uid = Math.random().toString(36).slice(2, 7);
    const buyer = await prisma.organization.create({
      data: {
        name: `Metro Procurement Authority ${uid}`,
        orgType: 'BUYER',
        status: 'ACTIVE',
        registrationNumber: `BUYER-INT-${uid}`,
        countryCode: 'US',
        awardApprovalMode: options?.awardApprovalMode ?? 'DUAL_APPROVAL',
        amendmentExtensionHours: 72,
      },
    });
    const vendorA = await prisma.organization.create({
      data: {
        name: `Vendor Alpha Corp ${uid}`,
        orgType: 'VENDOR',
        status: 'ACTIVE',
        registrationNumber: `VND-INT-A-${uid}`,
        countryCode: 'US',
      },
    });
    const vendorB = await prisma.organization.create({
      data: {
        name: `Vendor Beta LLC ${uid}`,
        orgType: 'VENDOR',
        status: 'ACTIVE',
        registrationNumber: `VND-INT-B-${uid}`,
        countryCode: 'US',
      },
    });

    const officerUser = await prisma.user.create({
      data: {
        email: `officer-int-${uid}@test.dev`,
        fullName: 'Officer One',
        passwordHash: 'hash',
        status: 'ACTIVE',
      },
    });
    const adminUser = await prisma.user.create({
      data: {
        email: `admin-int-${uid}@test.dev`,
        fullName: 'Org Admin Two',
        passwordHash: 'hash',
        status: 'ACTIVE',
      },
    });
    const eval1User = await prisma.user.create({
      data: {
        email: `eval1-int-${uid}@test.dev`,
        fullName: 'Evaluator One',
        passwordHash: 'hash',
        status: 'ACTIVE',
      },
    });
    const eval2User = await prisma.user.create({
      data: {
        email: `eval2-int-${uid}@test.dev`,
        fullName: 'Evaluator Two',
        passwordHash: 'hash',
        status: 'ACTIVE',
      },
    });
    const v1User = await prisma.user.create({
      data: {
        email: `v1-int-${uid}@test.dev`,
        fullName: 'Vendor User A',
        passwordHash: 'hash',
        status: 'ACTIVE',
      },
    });
    const v2User = await prisma.user.create({
      data: {
        email: `v2-int-${uid}@test.dev`,
        fullName: 'Vendor User B',
        passwordHash: 'hash',
        status: 'ACTIVE',
      },
    });

    const officerMem = await prisma.membership.create({
      data: { userId: officerUser.id, organizationId: buyer.id, status: 'ACTIVE' },
    });
    await prisma.roleAssignment.create({
      data: {
        membershipId: officerMem.id,
        role: 'PROCUREMENT_OFFICER',
        active: true,
        assignedByUserId: officerUser.id,
      },
    });

    const adminMem = await prisma.membership.create({
      data: { userId: adminUser.id, organizationId: buyer.id, status: 'ACTIVE' },
    });
    await prisma.roleAssignment.create({
      data: {
        membershipId: adminMem.id,
        role: 'ORG_ADMIN',
        active: true,
        assignedByUserId: officerUser.id,
      },
    });

    const eval1Mem = await prisma.membership.create({
      data: { userId: eval1User.id, organizationId: buyer.id, status: 'ACTIVE' },
    });
    await prisma.roleAssignment.create({
      data: {
        membershipId: eval1Mem.id,
        role: 'EVALUATOR',
        active: true,
        assignedByUserId: officerUser.id,
      },
    });

    const eval2Mem = await prisma.membership.create({
      data: { userId: eval2User.id, organizationId: buyer.id, status: 'ACTIVE' },
    });
    await prisma.roleAssignment.create({
      data: {
        membershipId: eval2Mem.id,
        role: 'EVALUATOR',
        active: true,
        assignedByUserId: officerUser.id,
      },
    });

    const v1Mem = await prisma.membership.create({
      data: { userId: v1User.id, organizationId: vendorA.id, status: 'ACTIVE' },
    });
    await prisma.roleAssignment.create({
      data: { membershipId: v1Mem.id, role: 'VENDOR', active: true, assignedByUserId: v1User.id },
    });

    const v2Mem = await prisma.membership.create({
      data: { userId: v2User.id, organizationId: vendorB.id, status: 'ACTIVE' },
    });
    await prisma.roleAssignment.create({
      data: { membershipId: v2Mem.id, role: 'VENDOR', active: true, assignedByUserId: v2User.id },
    });

    const now = Date.now();
    const deadlineMs = now + (options?.deadlineOffsetMs ?? 24 * 3600 * 1000);
    const clarif = new Date(deadlineMs - 12 * 3600 * 1000);
    const sub = new Date(deadlineMs);
    const open = new Date(deadlineMs + 60 * 1000);

    const tender = await prisma.tender.create({
      data: {
        buyerOrgId: buyer.id,
        createdByUserId: officerUser.id,
        referenceCode: `TND-INT-${Date.now().toString().slice(-5)}`,
        title: 'Integration Verification Procurement',
        category: 'IT & Cybersecurity',
        status: 'PUBLISHED',
        envelopeMode: options?.envelopeMode ?? 'TWO_ENVELOPE',
        awardMethod: options?.awardMethod ?? 'QCBS',
        currentVersion: 1,
        estimatedValue: '1000000.00',
        currency: 'USD',
        clarificationDeadline: clarif,
        submissionDeadline: sub,
        openingScheduledAt: open,
        publishedAt: new Date(now - 3600 * 1000),
      },
    });

    const tVer = await prisma.tenderVersion.create({
      data: {
        tenderId: tender.id,
        versionNumber: 1,
        title: tender.title,
        scopeSummary: 'Full compliance engineering scope.',
        clarificationDeadline: clarif,
        submissionDeadline: sub,
        openingScheduledAt: open,
        technicalWeight: options?.awardMethod === 'QCBS' ? '70.00' : '100.00',
        financialWeight: options?.awardMethod === 'QCBS' ? '30.00' : '0.00',
        snapshotHash: createHash('sha256').update(tender.id).digest('hex'),
        publishedByUserId: officerUser.id,
      },
    });

    const c1Crit = await prisma.evaluationCriteria.create({
      data: {
        tenderVersionId: tVer.id,
        code: 'TECH-01',
        category: 'TECHNICAL',
        title: 'Architecture & Delivery',
        weight: '60.00',
        maxScore: '100.00',
        displayOrder: 0,
      },
    });
    const c2Crit = await prisma.evaluationCriteria.create({
      data: {
        tenderVersionId: tVer.id,
        code: 'TECH-02',
        category: 'TECHNICAL',
        title: 'Cybersecurity Controls',
        weight: '40.00',
        maxScore: '50.00',
        displayOrder: 1,
      },
    });

    const makeAvailFile = (
      orgId: string,
      userId: string,
      scope: 'PROPOSAL_COVER_1' | 'PROPOSAL_COVER_2',
      name: string,
    ) =>
      prisma.storedFile.create({
        data: {
          organizationId: orgId,
          uploadedByUserId: userId,
          s3Bucket: 'tenderly-documents',
          s3Key: `clean/${orgId}/${Date.now()}-${Math.random()}-${name}`,
          s3VersionId: `v-${Math.random()}`,
          originalFilename: name,
          declaredMime: 'application/pdf',
          detectedMime: 'application/pdf',
          byteSize: BigInt(1024),
          status: 'AVAILABLE',
          visibilityScope: scope,
          sha256Checksum: createHash('sha256')
            .update(name + orgId)
            .digest('hex'),
        },
      });

    const v1Cover1 = await makeAvailFile(vendorA.id, v1User.id, 'PROPOSAL_COVER_1', 'v1-c1.pdf');
    const v1Cover2 = await makeAvailFile(vendorA.id, v1User.id, 'PROPOSAL_COVER_2', 'v1-c2.pdf');
    const v2Cover1 = await makeAvailFile(vendorB.id, v2User.id, 'PROPOSAL_COVER_1', 'v2-c1.pdf');
    const v2Cover2 = await makeAvailFile(vendorB.id, v2User.id, 'PROPOSAL_COVER_2', 'v2-c2.pdf');

    const officerPrincipal: AuthenticatedPrincipal = {
      userId: officerUser.id,
      email: officerUser.email,
      fullName: officerUser.fullName,
      sessionId: 'sess-off',
      activeOrgId: buyer.id,
      activeOrgType: 'BUYER',
      activeMembershipId: officerMem.id,
      activeRole: 'PROCUREMENT_OFFICER',
      isCookieAuth: false,
    };
    const adminPrincipal: AuthenticatedPrincipal = {
      userId: adminUser.id,
      email: adminUser.email,
      fullName: adminUser.fullName,
      sessionId: 'sess-adm',
      activeOrgId: buyer.id,
      activeOrgType: 'BUYER',
      activeMembershipId: adminMem.id,
      activeRole: 'ORG_ADMIN',
      isCookieAuth: false,
    };
    const eval1Principal: AuthenticatedPrincipal = {
      userId: eval1User.id,
      email: eval1User.email,
      fullName: eval1User.fullName,
      sessionId: 'sess-e1',
      activeOrgId: buyer.id,
      activeOrgType: 'BUYER',
      activeMembershipId: eval1Mem.id,
      activeRole: 'EVALUATOR',
      isCookieAuth: false,
    };
    const eval2Principal: AuthenticatedPrincipal = {
      userId: eval2User.id,
      email: eval2User.email,
      fullName: eval2User.fullName,
      sessionId: 'sess-e2',
      activeOrgId: buyer.id,
      activeOrgType: 'BUYER',
      activeMembershipId: eval2Mem.id,
      activeRole: 'EVALUATOR',
      isCookieAuth: false,
    };
    const v1Principal: AuthenticatedPrincipal = {
      userId: v1User.id,
      email: v1User.email,
      fullName: v1User.fullName,
      sessionId: 'sess-v1',
      activeOrgId: vendorA.id,
      activeOrgType: 'VENDOR',
      activeMembershipId: v1Mem.id,
      activeRole: 'VENDOR',
      isCookieAuth: false,
    };
    const v2Principal: AuthenticatedPrincipal = {
      userId: v2User.id,
      email: v2User.email,
      fullName: v2User.fullName,
      sessionId: 'sess-v2',
      activeOrgId: vendorB.id,
      activeOrgType: 'VENDOR',
      activeMembershipId: v2Mem.id,
      activeRole: 'VENDOR',
      isCookieAuth: false,
    };

    return {
      tender,
      criteria: [c1Crit, c2Crit],
      eval1Mem,
      eval2Mem,
      v1Cover1,
      v1Cover2,
      v2Cover1,
      v2Cover2,
      officerPrincipal,
      adminPrincipal,
      eval1Principal,
      eval2Principal,
      v1Principal,
      v2Principal,
    };
  }

  it('closes expired PUBLISHED tenders idempotently via row locks & clock_timestamp()', async () => {
    const expired = await seedDomainScenario({ deadlineOffsetMs: -5000 });
    const future = await seedDomainScenario({ deadlineOffsetMs: 3600 * 1000 });

    const closedFirst = await outboxWorker.processPendingBatch();
    expect(closedFirst).toBeGreaterThanOrEqual(1); // tender.submission_closed outbox dispatched

    const updatedExpired = await prisma.tender.findUniqueOrThrow({
      where: { id: expired.tender.id },
    });
    const updatedFuture = await prisma.tender.findUniqueOrThrow({
      where: { id: future.tender.id },
    });

    expect(updatedExpired.status).toBe('SUBMISSION_CLOSED');
    expect(updatedFuture.status).toBe('PUBLISHED');

    // Second worker tick is strictly idempotent (zero duplicate transitions or notifications)
    const closedSecond = await outboxWorker.processPendingBatch();
    expect(closedSecond).toBe(0);

    const closeAudits = await prisma.auditEvent.count({
      where: { resourceId: expired.tender.id, action: 'TENDER_SUBMISSIONS_CLOSED' },
    });
    expect(closeAudits).toBe(1);
  });

  it('prevents concurrent duplicate active drafts, double submits, and replays Idempotency-Key safely', async () => {
    const ctx = await seedDomainScenario();

    // Concurrent createProposalDraft calls for same vendor hit lock/partial unique constraint
    const draftResults = await Promise.allSettled([
      proposalsService.createDraft(
        ctx.v1Principal,
        ctx.tender.id,
        { acknowledgedTenderVersion: 1 },
        'req-d1',
      ),
      proposalsService.createDraft(
        ctx.v1Principal,
        ctx.tender.id,
        { acknowledgedTenderVersion: 1 },
        'req-d2',
      ),
    ]);
    const succeeded = draftResults.filter((r) => r.status === 'fulfilled');
    const rejected = draftResults.filter((r) => r.status === 'rejected');
    expect(succeeded).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const draft = (
      succeeded[0] as PromiseFulfilledResult<Awaited<ReturnType<ProposalsService['createDraft']>>>
    ).value;
    const saved = await proposalsService.updateDraft(
      ctx.v1Principal,
      ctx.tender.id,
      draft.id,
      {
        acknowledgedTenderVersion: 1,
        cover1FileIds: [ctx.v1Cover1.id],
        cover2FileIds: [ctx.v1Cover2.id],
        technicalNarrative: 'Architecture details',
        financialTotal: '950000.00',
        currency: 'USD',
        lockVersion: draft.lockVersion,
      },
      'req-upd',
    );

    // Identical Idempotency-Key concurrent submit produces exactly ONE receipt
    const subResults = await Promise.all([
      proposalsService.submit(
        ctx.v1Principal,
        ctx.tender.id,
        saved.id,
        { acknowledgedTenderVersion: 1 },
        'idem-submit-key-001',
        'req-s1',
      ),
      proposalsService.submit(
        ctx.v1Principal,
        ctx.tender.id,
        saved.id,
        { acknowledgedTenderVersion: 1 },
        'idem-submit-key-001',
        'req-s2',
      ),
    ]);
    expect(subResults[0].receipt.receiptCode).toBe(subResults[1].receipt.receiptCode);

    // Different Idempotency-Key after submission must reject as ALREADY SUBMITTED (409)
    await expect(
      proposalsService.submit(
        ctx.v1Principal,
        ctx.tender.id,
        saved.id,
        { acknowledgedTenderVersion: 1 },
        'idem-submit-key-999',
        'req-s3',
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('calculates exact Decimal QCBS rankings, excludes RECUSED evaluators, and enforces DUAL_APPROVAL SoD', async () => {
    const ctx = await seedDomainScenario({
      awardApprovalMode: 'DUAL_APPROVAL',
      awardMethod: 'QCBS',
    });

    // Submit Vendor A (Tech stronger: will score 90/100 on CRIT-1 and 45/50 = 90/100 on CRIT-2 => 90.00 tech; Financial = $1,000,000)
    const d1 = await proposalsService.createDraft(
      ctx.v1Principal,
      ctx.tender.id,
      { acknowledgedTenderVersion: 1 },
      'r1',
    );
    const s1 = await proposalsService.updateDraft(
      ctx.v1Principal,
      ctx.tender.id,
      d1.id,
      {
        acknowledgedTenderVersion: 1,
        cover1FileIds: [ctx.v1Cover1.id],
        cover2FileIds: [ctx.v1Cover2.id],
        financialTotal: '1000000.00',
        currency: 'USD',
        lockVersion: d1.lockVersion,
      },
      'r2',
    );
    await proposalsService.submit(
      ctx.v1Principal,
      ctx.tender.id,
      s1.id,
      { acknowledgedTenderVersion: 1 },
      'idem-v1-qcbs',
      'r3',
    );

    // Submit Vendor B (Tech = 60/100 on CRIT-1 and 30/50 = 60/100 on CRIT-2 => 60.00 tech; Financial = $800,000)
    const d2 = await proposalsService.createDraft(
      ctx.v2Principal,
      ctx.tender.id,
      { acknowledgedTenderVersion: 1 },
      'r4',
    );
    const s2 = await proposalsService.updateDraft(
      ctx.v2Principal,
      ctx.tender.id,
      d2.id,
      {
        acknowledgedTenderVersion: 1,
        cover1FileIds: [ctx.v2Cover1.id],
        cover2FileIds: [ctx.v2Cover2.id],
        financialTotal: '800000.00',
        currency: 'USD',
        lockVersion: d2.lockVersion,
      },
      'r5',
    );
    await proposalsService.submit(
      ctx.v2Principal,
      ctx.tender.id,
      s2.id,
      { acknowledgedTenderVersion: 1 },
      'idem-v2-qcbs',
      'r6',
    );

    // Fast-forward tender deadline & opening time to trigger closure & Cover 1 open
    await prisma.tender.update({
      where: { id: ctx.tender.id },
      data: {
        clarificationDeadline: new Date(Date.now() - 20_000),
        submissionDeadline: new Date(Date.now() - 10_000),
        openingScheduledAt: new Date(Date.now() - 5_000),
      },
    });
    await outboxWorker.processPendingBatch();

    await openingService.openTechnical(ctx.officerPrincipal, ctx.tender.id, {}, 'r7');
    await evaluationsService.assignEvaluator(
      ctx.officerPrincipal,
      ctx.tender.id,
      { membershipId: ctx.eval1Mem.id },
      'r8',
    );
    await evaluationsService.assignEvaluator(
      ctx.officerPrincipal,
      ctx.tender.id,
      { membershipId: ctx.eval2Mem.id },
      'r9',
    );

    // Evaluator 2 declares conflict -> RECUSED forever
    const recusedView = await evaluationsService.declareCoi(
      ctx.eval2Principal,
      ctx.tender.id,
      {
        decision: 'DECLARED_CONFLICT',
        conflictDetails: 'Prior consulting engagement with Vendor Beta',
      },
      'r10',
    );
    expect(recusedView.results).toHaveLength(0);

    // Evaluator 1 clears COI & scores both proposals
    await evaluationsService.declareCoi(
      ctx.eval1Principal,
      ctx.tender.id,
      { decision: 'NO_CONFLICT' },
      'r11',
    );
    await evaluationsService.submitScores(
      ctx.eval1Principal,
      ctx.tender.id,
      s1.id,
      {
        submit: true,
        scores: [
          { criterionId: ctx.criteria[0].id, scoreValue: '90.00', comment: 'Strong design' },
          { criterionId: ctx.criteria[1].id, scoreValue: '45.00', comment: 'Zero trust verified' },
        ],
      },
      'r12',
    );
    await evaluationsService.submitScores(
      ctx.eval1Principal,
      ctx.tender.id,
      s2.id,
      {
        submit: true,
        scores: [
          { criterionId: ctx.criteria[0].id, scoreValue: '60.00', comment: 'Adequate' },
          { criterionId: ctx.criteria[1].id, scoreValue: '30.00', comment: 'Basic controls' },
        ],
      },
      'r13',
    );

    // Submitted scores cannot be altered or reverted to draft after submission
    await expect(
      evaluationsService.submitScores(
        ctx.eval1Principal,
        ctx.tender.id,
        s1.id,
        {
          submit: false,
          scores: [
            {
              criterionId: ctx.criteria[0].id,
              scoreValue: '10.00',
              comment: 'Attempted downgrade',
            },
          ],
        },
        'r13-b',
      ),
    ).rejects.toMatchObject({ status: 409 });

    // Qualify both technically; Cover 2 still locked prior to openFinancial
    await openingService.qualifyTechnical(
      ctx.officerPrincipal,
      ctx.tender.id,
      {
        decisions: [
          {
            proposalId: s1.id,
            techStatus: 'TECH_QUALIFIED',
            rationale: 'Passed technical threshold cleanly',
          },
          {
            proposalId: s2.id,
            techStatus: 'TECH_QUALIFIED',
            rationale: 'Passed minimum technical score',
          },
        ],
      },
      'r14',
    );

    // Second qualification call is rejected once qualification is locked
    await expect(
      openingService.qualifyTechnical(
        ctx.officerPrincipal,
        ctx.tender.id,
        {
          decisions: [
            { proposalId: s1.id, techStatus: 'TECH_DISQUALIFIED', rationale: 'Attempted override' },
            { proposalId: s2.id, techStatus: 'TECH_QUALIFIED', rationale: 'Attempted override' },
          ],
        },
        'r14-b',
      ),
    ).rejects.toMatchObject({ status: 409 });

    const evalAfterOpenFin = await openingService.openFinancial(
      ctx.officerPrincipal,
      ctx.tender.id,
      {},
      'r15',
    );

    // Verify exact QCBS math (70% Tech + 30% Fin):
    // Vendor A: S_T=90, S_F = 100 * 800000 / 1000000 = 80.00 => Composite = 90*0.7 + 80*0.3 = 63 + 24 = 87.00 (Rank #1!)
    // Vendor B: S_T=60, S_F = 100 * 800000 / 800000 = 100.00 => Composite = 60*0.7 + 100*0.3 = 42 + 30 = 72.00 (Rank #2!)
    const rA = evalAfterOpenFin.results.find((r) => r.proposalId === s1.id)!;
    const rB = evalAfterOpenFin.results.find((r) => r.proposalId === s2.id)!;
    expect(rA.technicalScore).toBe('90.00');
    expect(rA.financialScore).toBe('80.00');
    expect(rA.compositeScore).toBe('87.00');
    expect(rA.rank).toBe(1);

    expect(rB.technicalScore).toBe('60.00');
    expect(rB.financialScore).toBe('100.00');
    expect(rB.compositeScore).toBe('72.00');
    expect(rB.rank).toBe(2);

    // Officer recommends Rank #1
    const rec = await awardsService.recommend(
      ctx.officerPrincipal,
      ctx.tender.id,
      {
        winningProposalId: s1.id,
        awardAmount: '1000000.00',
        currency: 'USD',
        rationale: 'Highest QCBS composite score (87.00) with superior cybersecurity design.',
      },
      'r16',
    );

    // DUAL_APPROVAL blocks recommending Officer from self-approving
    await expect(
      awardsService.approve(
        ctx.officerPrincipal,
        ctx.tender.id,
        rec.id,
        { decision: 'APPROVED', remarks: 'Trying self-approval' },
        'r17',
      ),
    ).rejects.toMatchObject({ status: 403 });

    // Org Admin approves cleanly
    const approved = await awardsService.approve(
      ctx.adminPrincipal,
      ctx.tender.id,
      rec.id,
      { decision: 'APPROVED', remarks: 'Verified independent committee ranking & budget.' },
      'r18',
    );
    expect(approved.status).toBe('APPROVED');
  });
});
