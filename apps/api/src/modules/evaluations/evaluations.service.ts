import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TransactionService } from '../../infrastructure/transactions/transaction.service';
import { AuditService } from '../audit/audit.service';
import { AssignEvaluatorDto, DeclareCoiDto, SubmitScoresDto } from './evaluations.dto';

@Injectable()
export class EvaluationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly txService: TransactionService,
    private readonly outboxService: OutboxService,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Computes normalized technical scores (0–100) from COI_CLEARED evaluators'
   * SUBMITTED scores (excluding RECUSED evaluators), and calculates L1/QCBS/HIGHEST_TECH
   * financial scores, composite scores, and sequential rankings for TECH_QUALIFIED bids.
   */
  async recomputeEvaluationMetrics(tx: Prisma.TransactionClient, tenderId: string): Promise<void> {
    const tender = await tx.tender.findUniqueOrThrow({
      where: { id: tenderId },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
          include: { criteria: { orderBy: { displayOrder: 'asc' } } },
        },
        openingEvents: true,
        evaluatorAssignments: true,
        evaluationResults: {
          include: {
            proposal: {
              include: {
                versions: {
                  where: { isImmutable: true },
                  orderBy: { versionNumber: 'desc' },
                  take: 1,
                  include: { envelopes: true },
                },
              },
            },
          },
        },
      },
    });

    if (tender.evaluationResults.length === 0) return;

    const latestVer = tender.versions[0];
    const allCriteria = latestVer?.criteria ?? [];
    const techCriteria = allCriteria.filter((c) => c.category === 'TECHNICAL');
    const activeCriteria = techCriteria.length > 0 ? techCriteria : allCriteria;

    let sumWeights = new Prisma.Decimal(0);
    for (const c of activeCriteria) {
      sumWeights = sumWeights.add(c.weight);
    }

    // Strictly include only COI_CLEARED evaluators; RECUSED evaluators are excluded
    const clearedAssignmentIds = tender.evaluatorAssignments
      .filter((a) => a.status === 'COI_CLEARED')
      .map((a) => a.id);

    const submittedScores = await tx.evaluationScore.findMany({
      where: {
        evaluatorAssignmentId: {
          in:
            clearedAssignmentIds.length > 0
              ? clearedAssignmentIds
              : ['00000000-0000-0000-0000-000000000000'],
        },
        proposalId: { in: tender.evaluationResults.map((r) => r.proposalId) },
        status: 'SUBMITTED',
      },
    });

    const techScoreByProposal = new Map<string, Prisma.Decimal>();

    for (const res of tender.evaluationResults) {
      let evaluatorSum = new Prisma.Decimal(0);
      let evaluatorCount = 0;

      for (const assignId of clearedAssignmentIds) {
        const evalProposalScores = submittedScores.filter(
          (s) => s.proposalId === res.proposalId && s.evaluatorAssignmentId === assignId,
        );
        if (evalProposalScores.length === 0) continue;

        let weightedSum = new Prisma.Decimal(0);
        for (const criterion of activeCriteria) {
          const match = evalProposalScores.find((s) => s.criteriaId === criterion.id);
          if (!match) continue;
          const contribution = match.scoreValue.div(criterion.maxScore).mul(criterion.weight);
          weightedSum = weightedSum.add(contribution);
        }
        const normalized100 = sumWeights.gt(0)
          ? weightedSum.div(sumWeights).mul(100)
          : new Prisma.Decimal(0);
        evaluatorSum = evaluatorSum.add(normalized100);
        evaluatorCount += 1;
      }

      const avgTech =
        evaluatorCount > 0
          ? evaluatorSum.div(evaluatorCount).toDecimalPlaces(4)
          : res.technicalScore;
      techScoreByProposal.set(res.proposalId, avgTech);
    }

    const combinedOpened = tender.openingEvents.some((e) => e.envelopeType === 'COMBINED');
    const cover2Opened = tender.openingEvents.some((e) => e.envelopeType === 'COVER_2_FINANCIAL');
    const techQualComplete =
      tender.evaluationResults.length > 0 &&
      tender.evaluationResults.every((r) => r.techStatus !== 'PENDING');

    const readyForFinancialRanking =
      (tender.envelopeMode === 'SINGLE' && combinedOpened && techQualComplete) ||
      (tender.envelopeMode === 'TWO_ENVELOPE' && cover2Opened);

    if (!readyForFinancialRanking) {
      for (const res of tender.evaluationResults) {
        const tScore = techScoreByProposal.get(res.proposalId) ?? new Prisma.Decimal(0);
        await tx.evaluationResult.update({
          where: { id: res.id },
          data: {
            technicalScore: tScore,
            computedAt: new Date(),
          },
        });
      }
      return;
    }

    const qualifiedRows = tender.evaluationResults
      .filter((r) => r.techStatus === 'TECH_QUALIFIED')
      .map((r) => {
        const envs = r.proposal.versions[0]?.envelopes ?? [];
        const finEnv = envs.find((e) =>
          tender.envelopeMode === 'SINGLE'
            ? e.envelopeType === 'COMBINED'
            : e.envelopeType === 'COVER_2_FINANCIAL',
        );
        const finTotal = finEnv?.financialTotal ?? new Prisma.Decimal(0);
        const techScore = techScoreByProposal.get(r.proposalId) ?? r.technicalScore;
        const submittedAt = r.proposal.versions[0]?.submittedAt ?? new Date(0);
        return {
          resultId: r.id,
          proposalId: r.proposalId,
          financialTotal: finTotal,
          technicalScore: techScore,
          submittedAt,
        };
      });

    let minFin: Prisma.Decimal | null = null;
    for (const row of qualifiedRows) {
      if (row.financialTotal.gt(0)) {
        if (minFin === null || row.financialTotal.lt(minFin)) {
          minFin = row.financialTotal;
        }
      }
    }

    const wT = latestVer ? latestVer.technicalWeight.div(100) : new Prisma.Decimal('0.70');
    const wF = latestVer ? latestVer.financialWeight.div(100) : new Prisma.Decimal('0.30');

    const computedQualified = qualifiedRows.map((row) => {
      const sF =
        minFin !== null && row.financialTotal.gt(0)
          ? new Prisma.Decimal(100).mul(minFin).div(row.financialTotal).toDecimalPlaces(4)
          : new Prisma.Decimal(0);

      let composite: Prisma.Decimal;
      if (tender.awardMethod === 'L1') {
        composite = sF;
      } else if (tender.awardMethod === 'QCBS') {
        composite = row.technicalScore.mul(wT).add(sF.mul(wF)).toDecimalPlaces(4);
      } else {
        // HIGHEST_TECH
        composite = row.technicalScore.toDecimalPlaces(4);
      }

      return {
        ...row,
        financialScore: sF,
        compositeScore: composite,
      };
    });

    computedQualified.sort((a, b) => {
      if (tender.awardMethod === 'L1') {
        const cmpPrice = a.financialTotal.cmp(b.financialTotal);
        if (cmpPrice !== 0) return cmpPrice;
        const cmpTech = b.technicalScore.cmp(a.technicalScore);
        if (cmpTech !== 0) return cmpTech;
      } else if (tender.awardMethod === 'QCBS') {
        const cmpComp = b.compositeScore.cmp(a.compositeScore);
        if (cmpComp !== 0) return cmpComp;
        const cmpTech = b.technicalScore.cmp(a.technicalScore);
        if (cmpTech !== 0) return cmpTech;
        const cmpPrice = a.financialTotal.cmp(b.financialTotal);
        if (cmpPrice !== 0) return cmpPrice;
      } else {
        // HIGHEST_TECH
        const cmpTech = b.technicalScore.cmp(a.technicalScore);
        if (cmpTech !== 0) return cmpTech;
        const cmpPrice = a.financialTotal.cmp(b.financialTotal);
        if (cmpPrice !== 0) return cmpPrice;
      }
      const cmpSub = a.submittedAt.getTime() - b.submittedAt.getTime();
      if (cmpSub !== 0) return cmpSub;
      return a.proposalId.localeCompare(b.proposalId);
    });

    const rankByResultId = new Map<
      string,
      { finScore: Prisma.Decimal; compScore: Prisma.Decimal; rank: number }
    >();
    computedQualified.forEach((row, idx) => {
      rankByResultId.set(row.resultId, {
        finScore: row.financialScore,
        compScore: row.compositeScore,
        rank: idx + 1,
      });
    });

    for (const res of tender.evaluationResults) {
      const tScore = techScoreByProposal.get(res.proposalId) ?? res.technicalScore;
      const qualifiedCalc = rankByResultId.get(res.id);
      if (qualifiedCalc) {
        await tx.evaluationResult.update({
          where: { id: res.id },
          data: {
            technicalScore: tScore,
            financialScore: qualifiedCalc.finScore,
            compositeScore: qualifiedCalc.compScore,
            rank: qualifiedCalc.rank,
            computedAt: new Date(),
          },
        });
      } else {
        await tx.evaluationResult.update({
          where: { id: res.id },
          data: {
            technicalScore: tScore,
            financialScore: new Prisma.Decimal(0),
            compositeScore: new Prisma.Decimal(0),
            rank: null,
            computedAt: new Date(),
          },
        });
      }
    }
  }

  async getEvaluation(principal: AuthenticatedPrincipal, tenderId: string) {
    if (!principal.activeOrgId || principal.activeOrgType !== 'BUYER') {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Evaluation not found.' });
    }

    const tender = await this.prisma.tender.findFirst({
      where: {
        id: tenderId,
        buyerOrgId: principal.activeOrgId,
        deletedAt: null,
      },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
          include: { criteria: { orderBy: { displayOrder: 'asc' } } },
        },
        openingEvents: true,
        evaluatorAssignments: {
          include: {
            membership: {
              include: { user: { select: { id: true, fullName: true } } },
            },
            coiDeclaration: true,
          },
          orderBy: { assignedAt: 'asc' },
        },
        evaluationResults: {
          include: {
            proposal: {
              include: {
                vendorOrg: { select: { id: true, name: true } },
                versions: {
                  where: { isImmutable: true },
                  orderBy: { versionNumber: 'desc' },
                  take: 1,
                  include: {
                    envelopes: {
                      include: { documents: { orderBy: { attachedAt: 'asc' } } },
                    },
                  },
                },
              },
            },
          },
          orderBy: [{ proposal: { createdAt: 'asc' } }, { proposalId: 'asc' }],
        },
      },
    });

    if (!tender) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Evaluation not found.' });
    }

    const combinedOpened = tender.openingEvents.some((e) => e.envelopeType === 'COMBINED');
    const cover1Opened = tender.openingEvents.some((e) => e.envelopeType === 'COVER_1_TECHNICAL');
    const cover2Opened = tender.openingEvents.some((e) => e.envelopeType === 'COVER_2_FINANCIAL');
    const techQualificationLocked =
      tender.evaluationResults.length > 0 &&
      tender.evaluationResults.every((r) => r.techStatus !== 'PENDING');

    const assignments = tender.evaluatorAssignments.map((a) => ({
      id: a.id,
      tenderId: a.tenderId,
      membershipId: a.membershipId,
      evaluatorName: a.membership.user.fullName,
      status: a.status as 'ASSIGNED' | 'COI_CLEARED' | 'RECUSED',
      ...(a.coiDeclaration
        ? {
            coiDecision: a.coiDeclaration.decision as 'NO_CONFLICT' | 'DECLARED_CONFLICT',
            ...(a.coiDeclaration.conflictDetails
              ? { conflictDetails: a.coiDeclaration.conflictDetails }
              : {}),
            declaredAtUtc: a.coiDeclaration.declaredAtUtc.toISOString(),
          }
        : {}),
    }));

    const basePayload = {
      tenderId: tender.id,
      assignments,
      cover1Opened,
      cover2Opened,
      combinedOpened,
      techQualificationLocked,
    };

    const allCriteria = tender.versions[0]?.criteria ?? [];
    const techCriteriaCount = allCriteria.filter((c) => c.category === 'TECHNICAL').length;
    const expectedSubmittedPerProposal =
      techCriteriaCount > 0 ? techCriteriaCount : allCriteria.length;

    const allScores = await this.prisma.evaluationScore.findMany({
      where: {
        proposalId: { in: tender.evaluationResults.map((r) => r.proposalId) },
      },
    });

    if (principal.activeRole === 'EVALUATOR') {
      const myAssignment = tender.evaluatorAssignments.find(
        (a) => a.membership.userId === principal.userId,
      );
      if (!myAssignment) {
        throw new ForbiddenException({
          errorCode: 'NOT_ASSIGNED',
          message: 'You are not assigned to evaluate this tender.',
        });
      }
      if (myAssignment.status !== 'COI_CLEARED') {
        // Strict COI / Recusal gate: zero proposal data or scores leave the server
        return {
          ...basePayload,
          scores: [],
          results: [],
        };
      }

      // Peer score hiding: evaluator sees only their own scores until all of their own scores are SUBMITTED
      const proposalIds = tender.evaluationResults.map((r) => r.proposalId);
      const hasSubmittedAllProposals =
        proposalIds.length > 0 &&
        expectedSubmittedPerProposal > 0 &&
        proposalIds.every(
          (pid) =>
            allScores.filter(
              (s) =>
                s.evaluatorAssignmentId === myAssignment.id &&
                s.proposalId === pid &&
                s.status === 'SUBMITTED',
            ).length >= expectedSubmittedPerProposal,
        );

      const visibleScores = allScores.filter((s) =>
        hasSubmittedAllProposals
          ? s.evaluatorAssignmentId === myAssignment.id || s.status === 'SUBMITTED'
          : s.evaluatorAssignmentId === myAssignment.id,
      );

      const serializedScores = visibleScores.map((s) => ({
        proposalId: s.proposalId,
        evaluatorAssignmentId: s.evaluatorAssignmentId,
        criterionId: s.criteriaId,
        scoreValue: s.scoreValue.toFixed(2),
        comment: s.comment ?? '',
        status: s.status as 'DRAFT' | 'SUBMITTED',
      }));

      const serializedResults = this.serializeResults(
        tender.envelopeMode,
        combinedOpened,
        cover1Opened,
        cover2Opened,
        tender.evaluationResults,
        !hasSubmittedAllProposals,
      );

      return {
        ...basePayload,
        scores: serializedScores,
        results: serializedResults,
      };
    }

    // Procurement Officer / Org Admin (owning Buyer org)
    const serializedScores = allScores
      .filter((s) => s.status === 'SUBMITTED')
      .map((s) => ({
        proposalId: s.proposalId,
        evaluatorAssignmentId: s.evaluatorAssignmentId,
        criterionId: s.criteriaId,
        scoreValue: s.scoreValue.toFixed(2),
        comment: s.comment ?? '',
        status: s.status as 'DRAFT' | 'SUBMITTED',
      }));

    return {
      ...basePayload,
      scores: serializedScores,
      results: this.serializeResults(
        tender.envelopeMode,
        combinedOpened,
        cover1Opened,
        cover2Opened,
        tender.evaluationResults,
      ),
    };
  }

  private serializeResults(
    envelopeMode: string,
    combinedOpened: boolean,
    cover1Opened: boolean,
    cover2Opened: boolean,
    results: Array<{
      proposalId: string;
      techStatus: string;
      qualificationRationale: string | null;
      technicalScore: Prisma.Decimal;
      financialScore: Prisma.Decimal;
      compositeScore: Prisma.Decimal;
      rank: number | null;
      proposal: {
        vendorOrg: { id: string; name: string };
        versions: Array<{
          envelopes: Array<{
            envelopeType: string;
            sealState: string;
            financialTotal: Prisma.Decimal | null;
            documents: Array<{ storedFileId: string }>;
          }>;
        }>;
      };
    }>,
    hideAggregateTechnical = false,
  ) {
    const financialOpenedGlobally = envelopeMode === 'SINGLE' ? combinedOpened : cover2Opened;

    return results.map((r, idx) => {
      const envs = r.proposal.versions[0]?.envelopes ?? [];
      const finEnv = envs.find((e) =>
        envelopeMode === 'SINGLE'
          ? e.envelopeType === 'COMBINED'
          : e.envelopeType === 'COVER_2_FINANCIAL',
      );
      const techEnv = envs.find((e) =>
        envelopeMode === 'SINGLE'
          ? e.envelopeType === 'COMBINED'
          : e.envelopeType === 'COVER_1_TECHNICAL',
      );

      const isTechDisqualified = r.techStatus === 'TECH_DISQUALIFIED';
      const allowFinancialRow =
        financialOpenedGlobally &&
        (envelopeMode === 'SINGLE' ||
          (!isTechDisqualified && finEnv?.sealState === 'OPENED_FINANCIAL'));

      const allowTechDocs = envelopeMode === 'SINGLE' ? combinedOpened : cover1Opened;

      return {
        proposalId: r.proposalId,
        vendorRef: `PROPOSAL_${String.fromCharCode(65 + idx)}`,
        vendorName: r.proposal.vendorOrg.name,
        techStatus: r.techStatus as 'PENDING' | 'TECH_QUALIFIED' | 'TECH_DISQUALIFIED',
        ...(r.qualificationRationale ? { qualificationRationale: r.qualificationRationale } : {}),
        technicalScore: hideAggregateTechnical ? '0.00' : r.technicalScore.toFixed(2),
        financialScore: allowFinancialRow ? r.financialScore.toFixed(2) : '0.00',
        compositeScore: allowFinancialRow ? r.compositeScore.toFixed(2) : '0.00',
        ...(allowFinancialRow &&
        finEnv?.financialTotal !== null &&
        finEnv?.financialTotal !== undefined
          ? { financialTotal: finEnv.financialTotal.toString() }
          : {}),
        ...(allowFinancialRow && r.rank !== null ? { rank: r.rank } : {}),
        ...(allowTechDocs && techEnv
          ? { cover1FileIds: techEnv.documents.map((d) => d.storedFileId) }
          : {}),
        ...(allowFinancialRow && finEnv
          ? { cover2FileIds: finEnv.documents.map((d) => d.storedFileId) }
          : {}),
      };
    });
  }

  async assignEvaluator(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    dto: AssignEvaluatorDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; buyer_org_id: string; status: string; reference_code: string }>
      >`
        SELECT id, buyer_org_id, status::text, reference_code
        FROM tenders
        WHERE id = ${tenderId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row || row.buyer_org_id !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
      }
      if (row.status === 'AWARDED' || row.status === 'CANCELLED') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Cannot assign evaluators when tender is in status ${row.status}.`,
        });
      }

      const targetMembership = await tx.membership.findFirst({
        where: {
          id: dto.membershipId,
          organizationId: orgId,
          status: 'ACTIVE',
          roleAssignments: { some: { active: true, role: 'EVALUATOR' } },
        },
        include: { user: { select: { id: true, fullName: true } } },
      });

      if (!targetMembership) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_EVALUATOR_MEMBERSHIP',
          message:
            'Target member must hold an active EVALUATOR role in the owning Buyer organization.',
        });
      }

      const existing = await tx.evaluatorAssignment.findUnique({
        where: {
          tenderId_membershipId: {
            tenderId,
            membershipId: dto.membershipId,
          },
        },
      });
      if (!existing) {
        const assignment = await tx.evaluatorAssignment.create({
          data: {
            tenderId,
            membershipId: dto.membershipId,
            scope: dto.scope ?? 'ALL',
            status: 'ASSIGNED',
            assignedByUserId: principal.userId,
          },
        });

        await this.outboxService.enqueue(tx, {
          organizationId: orgId,
          topic: 'evaluation.assigned',
          payloadJson: {
            tenderId,
            buyerOrgId: orgId,
            referenceCode: row.reference_code,
            evaluatorUserId: targetMembership.user.id,
          },
        });

        await this.auditService.append(
          {
            actorUserId: principal.userId,
            actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
            organizationId: orgId,
            action: 'EVALUATOR_ASSIGNED',
            resourceType: 'EvaluatorAssignment',
            resourceId: assignment.id,
            requestId,
            metadataJson: {
              tenderId,
              evaluatorName: targetMembership.user.fullName,
              summary: `Assigned ${targetMembership.user.fullName} to evaluate ${row.reference_code}.`,
            },
          },
          tx,
        );
      }
    });

    return this.getEvaluation(principal, tenderId);
  }

  async declareCoi(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    dto: DeclareCoiDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    if (
      dto.decision === 'DECLARED_CONFLICT' &&
      (!dto.conflictDetails || dto.conflictDetails.trim().length < 5)
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'CONFLICT_DETAILS_REQUIRED',
        message:
          'Provide conflict details (>= 5 characters) when declaring a conflict of interest.',
      });
    }

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      const tender = await tx.tender.findFirst({
        where: { id: tenderId, buyerOrgId: orgId, deletedAt: null },
        select: { id: true, referenceCode: true },
      });
      if (!tender) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Evaluation not found.' });
      }

      const assignment = await tx.evaluatorAssignment.findFirst({
        where: {
          tenderId,
          membership: {
            userId: principal.userId,
            organizationId: orgId,
            status: 'ACTIVE',
          },
        },
        include: { coiDeclaration: true },
      });
      if (!assignment) {
        throw new ForbiddenException({
          errorCode: 'NOT_ASSIGNED',
          message: 'You are not assigned to evaluate this tender.',
        });
      }

      await tx.$queryRaw`
        SELECT id FROM evaluator_assignments WHERE id = ${assignment.id}::uuid FOR UPDATE
      `;

      const existingDecl = await tx.conflictOfInterestDeclaration.findUnique({
        where: { evaluatorAssignmentId: assignment.id },
      });
      if (existingDecl) {
        throw new ConflictException({
          errorCode: 'COI_ALREADY_DECLARED',
          message: 'Conflict of Interest declaration is immutable once submitted.',
        });
      }

      const nowUtc = await this.txService.getAuthoritativeUtc(tx);
      const nextStatus = dto.decision === 'NO_CONFLICT' ? 'COI_CLEARED' : 'RECUSED';

      await tx.conflictOfInterestDeclaration.create({
        data: {
          evaluatorAssignmentId: assignment.id,
          decision: dto.decision,
          attestationText:
            dto.decision === 'NO_CONFLICT'
              ? 'I certify no personal, financial, or familial conflict of interest with any participating bidder.'
              : 'Conflict of Interest disclosed; permanent recusal applied.',
          conflictDetails: dto.conflictDetails?.trim() || null,
          declaredAtUtc: nowUtc,
        },
      });

      await tx.evaluatorAssignment.update({
        where: { id: assignment.id },
        data: { status: nextStatus },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'EVALUATOR',
          organizationId: orgId,
          action: 'COI_DECLARED',
          resourceType: 'EvaluatorAssignment',
          resourceId: assignment.id,
          requestId,
          metadataJson: {
            tenderId,
            referenceCode: tender.referenceCode,
            decision: dto.decision,
            resultingStatus: nextStatus,
            summary: `Evaluator declared ${dto.decision} (${nextStatus}) on ${tender.referenceCode}.`,
          },
        },
        tx,
      );
    });

    return this.getEvaluation(principal, tenderId);
  }

  async submitScores(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    proposalId: string,
    dto: SubmitScoresDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; buyer_org_id: string; status: string; envelope_mode: string }>
      >`
        SELECT id, buyer_org_id, status::text, envelope_mode::text
        FROM tenders
        WHERE id = ${tenderId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row || row.buyer_org_id !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Evaluation not found.' });
      }
      if (row.status !== 'EVALUATION') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Scoring requires tender status EVALUATION (current: ${row.status}).`,
        });
      }

      const assignment = await tx.evaluatorAssignment.findFirst({
        where: {
          tenderId,
          membership: {
            userId: principal.userId,
            organizationId: orgId,
            status: 'ACTIVE',
          },
        },
      });
      if (!assignment) {
        throw new ForbiddenException({
          errorCode: 'NOT_ASSIGNED',
          message: 'You are not assigned to this evaluation.',
        });
      }
      if (assignment.status !== 'COI_CLEARED') {
        throw new ForbiddenException({
          errorCode: 'COI_REQUIRED',
          message: 'Complete Conflict of Interest clearance before accessing or submitting scores.',
        });
      }

      const openingEvents = await tx.envelopeOpeningEvent.findMany({ where: { tenderId } });
      const techOpened =
        row.envelope_mode === 'SINGLE'
          ? openingEvents.some((e) => e.envelopeType === 'COMBINED')
          : openingEvents.some((e) => e.envelopeType === 'COVER_1_TECHNICAL');
      if (!techOpened) {
        throw new ForbiddenException({
          errorCode: 'ENVELOPE_LOCKED',
          message: 'Technical/Combined envelopes must be opened before scoring.',
        });
      }
      const cover2Opened = openingEvents.some((e) => e.envelopeType === 'COVER_2_FINANCIAL');

      const proposalResult = await tx.evaluationResult.findFirst({
        where: { tenderId, proposalId },
      });
      if (!proposalResult) {
        throw new NotFoundException({
          errorCode: 'NOT_FOUND',
          message: 'Opened proposal not found in evaluation.',
        });
      }

      // Check if technical qualification is already locked across all results
      const allResults = await tx.evaluationResult.findMany({
        where: { tenderId },
        select: { techStatus: true },
      });
      const techQualLocked =
        allResults.length > 0 && allResults.every((r) => r.techStatus !== 'PENDING');

      const latestVer = await tx.tenderVersion.findFirstOrThrow({
        where: { tenderId },
        orderBy: { versionNumber: 'desc' },
        include: { criteria: { orderBy: { displayOrder: 'asc' } } },
      });
      const criteriaMap = new Map(latestVer.criteria.map((c) => [c.id, c]));

      const normalizedEntries = dto.scores.map((entry) => {
        const cId = entry.criterionId ?? entry.criteriaId ?? '';
        const criterion = criteriaMap.get(cId);
        if (!criterion) {
          throw new UnprocessableEntityException({
            errorCode: 'INVALID_CRITERION',
            message: `Criterion ${cId || '(missing)'} does not belong to the active tender rubric.`,
          });
        }
        if (
          criterion.category === 'FINANCIAL' &&
          row.envelope_mode === 'TWO_ENVELOPE' &&
          !cover2Opened
        ) {
          throw new ForbiddenException({
            errorCode: 'ENVELOPE_LOCKED',
            message:
              'Financial criteria cannot be scored until Cover 2 Financial envelope is opened.',
          });
        }
        const val = new Prisma.Decimal(entry.scoreValue);
        if (val.lt(0) || val.gt(criterion.maxScore)) {
          throw new UnprocessableEntityException({
            errorCode: 'SCORE_OUT_OF_RANGE',
            message: `Score for "${criterion.title}" must be between 0 and ${criterion.maxScore.toString()}.`,
          });
        }
        return {
          criterionId: cId,
          category: criterion.category,
          val,
          comment: entry.comment?.trim() ?? '',
        };
      });

      const touchesTechnical = normalizedEntries.some((e) => e.category === 'TECHNICAL');
      if (techQualLocked && (touchesTechnical || !cover2Opened)) {
        throw new ConflictException({
          errorCode: 'TECH_QUAL_LOCKED',
          message: 'Technical qualification is locked; technical scores can no longer be modified.',
        });
      }

      const targetCriterionIds = normalizedEntries.map((e) => e.criterionId);
      const existingSubmitted = await tx.evaluationScore.count({
        where: {
          proposalId,
          evaluatorAssignmentId: assignment.id,
          status: 'SUBMITTED',
          ...(targetCriterionIds.length > 0 ? { criteriaId: { in: targetCriterionIds } } : {}),
        },
      });
      if (existingSubmitted > 0) {
        throw new ConflictException({
          errorCode: 'SCORES_ALREADY_SUBMITTED',
          message:
            'Submitted evaluation scores are immutable once recorded and cannot be altered or reverted to draft.',
        });
      }

      if (dto.submit) {
        const isPostQualFinancial =
          techQualLocked &&
          cover2Opened &&
          normalizedEntries.length > 0 &&
          normalizedEntries.every((e) => e.category === 'FINANCIAL');
        const techCriteria = latestVer.criteria.filter((c) => c.category === 'TECHNICAL');
        const finCriteria = latestVer.criteria.filter((c) => c.category === 'FINANCIAL');
        const requiredCriteria = isPostQualFinancial
          ? finCriteria
          : techCriteria.length > 0
            ? techCriteria
            : latestVer.criteria;
        const providedIds = new Set(normalizedEntries.map((e) => e.criterionId));
        if (requiredCriteria.some((c) => !providedIds.has(c.id))) {
          throw new UnprocessableEntityException({
            errorCode: 'INCOMPLETE_SCORES',
            message:
              'Scores must be supplied for all published evaluation criteria before final submission.',
          });
        }
      }

      const nowUtc = dto.submit ? await this.txService.getAuthoritativeUtc(tx) : null;
      const nextScoreStatus = dto.submit ? 'SUBMITTED' : 'DRAFT';

      for (const item of normalizedEntries) {
        await tx.evaluationScore.upsert({
          where: {
            proposalId_evaluatorAssignmentId_criteriaId: {
              proposalId,
              evaluatorAssignmentId: assignment.id,
              criteriaId: item.criterionId,
            },
          },
          update: {
            scoreValue: item.val,
            comment: item.comment,
            status: nextScoreStatus,
            ...(nowUtc ? { submittedAt: nowUtc } : {}),
          },
          create: {
            proposalId,
            evaluatorAssignmentId: assignment.id,
            criteriaId: item.criterionId,
            scoreValue: item.val,
            comment: item.comment,
            status: nextScoreStatus,
            submittedAt: nowUtc,
          },
        });
      }

      if (dto.submit) {
        await this.recomputeEvaluationMetrics(tx, tenderId);
        await this.auditService.append(
          {
            actorUserId: principal.userId,
            actorRole: principal.activeRole ?? 'EVALUATOR',
            organizationId: orgId,
            action: 'SCORE_SUBMITTED',
            resourceType: 'Proposal',
            resourceId: proposalId,
            requestId,
            metadataJson: {
              tenderId,
              criteriaScored: normalizedEntries.length,
              summary: `Submitted ${normalizedEntries.length} evaluation scores for proposal ${proposalId}.`,
            },
          },
          tx,
        );
      }
    });

    return this.getEvaluation(principal, tenderId);
  }
}
