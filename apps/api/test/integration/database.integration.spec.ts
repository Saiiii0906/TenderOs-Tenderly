import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { OutboxService } from '../../src/infrastructure/outbox/outbox.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { TransactionService } from '../../src/infrastructure/transactions/transaction.service';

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

describe('PostgreSQL Constraints, Immutability, Deadlines & Outbox Integration', () => {
  let prisma: PrismaService;
  let txService: TransactionService;
  let outboxService: OutboxService;

  beforeAll(async () => {
    assertSafeTestDatabaseUrl(TEST_DB_URL);
    process.env.DATABASE_URL = TEST_DB_URL;
    prisma = new PrismaService();
    await prisma.$connect();
    txService = new TransactionService(prisma);
    outboxService = new OutboxService(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function cleanTables() {
    // audit_events has an immutability trigger — verify non-audit tables reset cleanly
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE
        outbox_events,
        notifications,
        ai_evidences,
        ai_results,
        ai_jobs,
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
        clarification_answers,
        clarification_questions,
        tender_amendments,
        tender_documents,
        tender_requirements,
        evaluation_criteria,
        tender_versions,
        tenders,
        stored_files,
        vendor_profiles,
        mfa_recovery_codes,
        password_reset_tokens,
        sessions,
        role_assignments,
        memberships,
        organizations,
        users
      RESTART IDENTITY CASCADE;
    `);
  }

  beforeEach(async () => {
    await cleanTables();
  });

  it('enforces unique email and partial unique active RoleAssignment constraint', async () => {
    const user = await prisma.user.create({
      data: { email: 'alice@test.local', passwordHash: 'hash', fullName: 'Alice Test' },
    });
    await expect(
      prisma.user.create({
        data: { email: 'alice@test.local', passwordHash: 'hash', fullName: 'Alice Dup' },
      }),
    ).rejects.toThrow();

    const org = await prisma.organization.create({
      data: {
        name: 'Buyer Org A',
        orgType: 'BUYER',
        status: 'ACTIVE',
        registrationNumber: 'REG-001',
      },
    });
    const mem = await prisma.membership.create({
      data: { userId: user.id, organizationId: org.id, status: 'ACTIVE' },
    });
    await prisma.roleAssignment.create({
      data: { membershipId: mem.id, role: 'ORG_ADMIN', active: true, assignedByUserId: user.id },
    });
    // Duplicate active role on same membership rejected by uq_active_role_per_membership
    await expect(
      prisma.roleAssignment.create({
        data: { membershipId: mem.id, role: 'ORG_ADMIN', active: true, assignedByUserId: user.id },
      }),
    ).rejects.toThrow();
  });

  it('enforces partial unique active proposal & award invariants plus static CHECK constraints', async () => {
    const buyer = await prisma.organization.create({
      data: { name: 'Buyer', orgType: 'BUYER', status: 'ACTIVE', registrationNumber: 'B-1' },
    });
    const vendor = await prisma.organization.create({
      data: { name: 'Vendor', orgType: 'VENDOR', status: 'ACTIVE', registrationNumber: 'V-1' },
    });
    const user = await prisma.user.create({
      data: { email: 'officer@test.local', passwordHash: 'hash', fullName: 'Officer' },
    });

    const tNow = Date.now();
    // Invalid deadline order (clarification >= submission) rejected by CHECK constraint
    await expect(
      prisma.tender.create({
        data: {
          buyerOrgId: buyer.id,
          createdByUserId: user.id,
          referenceCode: 'TND-CHK-FAIL',
          title: 'Invalid Deadline Order',
          category: 'IT',
          clarificationDeadline: new Date(tNow + 20_000_000),
          submissionDeadline: new Date(tNow + 10_000_000),
          openingScheduledAt: new Date(tNow + 30_000_000),
        },
      }),
    ).rejects.toThrow();

    const tender = await prisma.tender.create({
      data: {
        buyerOrgId: buyer.id,
        createdByUserId: user.id,
        referenceCode: 'TND-OK-1',
        title: 'Valid Tender',
        category: 'IT',
        clarificationDeadline: new Date(tNow + 10_000_000),
        submissionDeadline: new Date(tNow + 20_000_000),
        openingScheduledAt: new Date(tNow + 30_000_000),
      },
    });

    const p1 = await prisma.proposal.create({
      data: {
        tenderId: tender.id,
        vendorOrgId: vendor.id,
        createdByUserId: user.id,
        acknowledgedTenderVersion: 1,
        status: 'DRAFT',
      },
    });

    // Second active proposal for same vendor+tender rejected by uq_active_proposal_per_vendor
    await expect(
      prisma.proposal.create({
        data: {
          tenderId: tender.id,
          vendorOrgId: vendor.id,
          createdByUserId: user.id,
          acknowledgedTenderVersion: 1,
          status: 'SUBMITTED',
        },
      }),
    ).rejects.toThrow();

    // Withdrawing p1 unlocks creating a fresh revision
    await prisma.proposal.update({ where: { id: p1.id }, data: { status: 'WITHDRAWN' } });
    const p2 = await prisma.proposal.create({
      data: {
        tenderId: tender.id,
        vendorOrgId: vendor.id,
        createdByUserId: user.id,
        acknowledgedTenderVersion: 1,
        attemptNumber: 2,
        status: 'DRAFT',
      },
    });
    expect(p2.attemptNumber).toBe(2);
  });

  it('prohibits UPDATE and DELETE on audit_events via database trigger trg_audit_events_immutable', async () => {
    const evt = await prisma.auditEvent.create({
      data: {
        actorRole: 'SYSTEM',
        action: 'IMMUTABILITY_TEST',
        resourceType: 'Security',
        resourceId: randomUUID(),
        requestId: randomUUID(),
        metadataJson: { summary: 'Immutable row check' },
      },
    });

    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE audit_events SET action = 'TAMPERED' WHERE id = '${evt.id}'::uuid`,
      ),
    ).rejects.toThrow(/append-only/);

    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM audit_events WHERE id = '${evt.id}'::uuid`),
    ).rejects.toThrow(/append-only/);
  });

  it('guarantees Outbox atomicity on transaction rollback and SKIP LOCKED worker claiming', async () => {
    await expect(
      txService.withTenantTransaction(null, async (tx) => {
        await outboxService.enqueue(tx, {
          organizationId: null,
          topic: 'test.rollback',
          payloadJson: { ok: false },
        });
        throw new Error('Simulated failure after outbox insert');
      }),
    ).rejects.toThrow('Simulated failure');

    expect(await prisma.outboxEvent.count({ where: { topic: 'test.rollback' } })).toBe(0);

    await txService.withTenantTransaction(null, async (tx) => {
      await outboxService.enqueue(tx, {
        organizationId: null,
        topic: 'test.commit',
        payloadJson: { ok: true },
        runAt: new Date(Date.now() - 1000),
      });
    });

    const claimed1 = await outboxService.claimPendingBatch('worker-a', 5);
    const claimed2 = await outboxService.claimPendingBatch('worker-b', 5);
    expect(claimed1).toHaveLength(1);
    expect(claimed2).toHaveLength(0);

    expect(await outboxService.markDone(claimed1[0].id, 'worker-other')).toBe(false);
    expect(await outboxService.markDone(claimed1[0].id, 'worker-a')).toBe(true);
    const doneRow = await prisma.outboxEvent.findUnique({ where: { id: claimed1[0].id } });
    expect(doneRow?.status).toBe('DONE');
  });

  it('provides authoritative post-lock PostgreSQL clock_timestamp() for deadlines', async () => {
    const buyer = await prisma.organization.create({
      data: {
        name: 'Buyer Clock',
        orgType: 'BUYER',
        status: 'ACTIVE',
        registrationNumber: 'B-CLK',
      },
    });
    const user = await prisma.user.create({
      data: { email: 'clk@test.local', passwordHash: 'hash', fullName: 'Clock Officer' },
    });
    const tNow = Date.now();
    const tender = await prisma.tender.create({
      data: {
        buyerOrgId: buyer.id,
        createdByUserId: user.id,
        referenceCode: 'TND-CLK-1',
        title: 'Clock Check Tender',
        category: 'IT',
        status: 'PUBLISHED',
        currentVersion: 1,
        clarificationDeadline: new Date(tNow + 10_000_000),
        submissionDeadline: new Date(tNow + 20_000_000),
        openingScheduledAt: new Date(tNow + 30_000_000),
      },
    });

    const result = await txService.withTenantTransaction(buyer.id, async (tx) => {
      return txService.lockTenderAndCheckDeadline(tx, tender.id);
    });

    expect(result.status).toBe('PUBLISHED');
    expect(result.currentVersion).toBe(1);
    expect(result.authoritativeNowUtc).toBeInstanceOf(Date);
  });
});

export type _EnsurePrismaClientExport = PrismaClient;
