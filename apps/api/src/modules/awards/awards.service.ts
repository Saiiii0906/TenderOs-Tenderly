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
import { ApproveAwardDto, PublishAwardDto, RecommendAwardDto, RevokeAwardDto } from './awards.dto';

const awardInclude = {
  tender: { select: { id: true, referenceCode: true, buyerOrgId: true, status: true } },
  approvals: { orderBy: { stepNumber: 'asc' as const } },
  publication: true,
} satisfies Prisma.AwardInclude;

@Injectable()
export class AwardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly txService: TransactionService,
    private readonly outboxService: OutboxService,
    private readonly auditService: AuditService,
  ) {}

  private async serializeAward(
    award: Prisma.AwardGetPayload<{ include: typeof awardInclude }>,
    isOwningBuyer: boolean,
  ) {
    const userIds = Array.from(
      new Set([award.recommendedByUserId, ...award.approvals.map((a) => a.approverUserId)]),
    );
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, fullName: true },
    });
    const userMap = new Map(users.map((u) => [u.id, u.fullName]));

    const proposal = await this.prisma.proposal.findUnique({
      where: { id: award.winningProposalId },
      include: { vendorOrg: { select: { name: true } } },
    });
    const winningVendorName =
      award.publication?.winningVendorName ?? proposal?.vendorOrg.name ?? 'Selected Bidder';

    const approvalsWithRoles = await Promise.all(
      award.approvals.map(async (appr) => {
        const mem = await this.prisma.membership.findUnique({
          where: {
            userId_organizationId: {
              userId: appr.approverUserId,
              organizationId: award.tender.buyerOrgId,
            },
          },
          include: {
            roleAssignments: { where: { active: true }, take: 1 },
          },
        });
        return {
          id: appr.id,
          stepNumber: appr.stepNumber,
          approverUserId: isOwningBuyer ? appr.approverUserId : 'redacted',
          approverName: isOwningBuyer
            ? (userMap.get(appr.approverUserId) ?? 'Officer')
            : 'Authorized Officer',
          approverRole: mem?.roleAssignments[0]?.role ?? 'PROCUREMENT_OFFICER',
          decision: appr.decision as 'APPROVED' | 'REJECTED',
          ...(isOwningBuyer && appr.remarks ? { remarks: appr.remarks } : {}),
          decidedAtUtc: appr.decidedAtUtc.toISOString(),
        };
      }),
    );

    return {
      id: award.id,
      tenderId: award.tenderId,
      winningProposalId: award.winningProposalId,
      winningVendorName,
      recommendedByUserId: isOwningBuyer ? award.recommendedByUserId : 'redacted',
      recommendedByName: isOwningBuyer
        ? (userMap.get(award.recommendedByUserId) ?? 'Procurement Officer')
        : 'Procurement Authority',
      status: award.status,
      approvalMode: award.approvalMode,
      awardAmount: award.awardAmount.toString(),
      currency: award.currency,
      rationale: isOwningBuyer
        ? award.rationale
        : (award.publication?.publicSummary ?? 'Published public contract award.'),
      ...(isOwningBuyer && award.overrideJustification
        ? { overrideJustification: award.overrideJustification }
        : {}),
      ...(isOwningBuyer && award.revocationReason
        ? { revocationReason: award.revocationReason }
        : {}),
      approvals: isOwningBuyer ? approvalsWithRoles : [],
      ...(award.publication
        ? {
            publication: {
              id: award.publication.id,
              winningVendorName: award.publication.winningVendorName,
              awardAmount: award.publication.awardAmount.toString(),
              currency: award.publication.currency,
              awardDateUtc: award.publication.awardDateUtc.toISOString(),
              publicSummary: award.publication.publicSummary,
              publishedAtUtc: award.publication.publishedAtUtc.toISOString(),
            },
          }
        : {}),
    };
  }

  async getAward(principal: AuthenticatedPrincipal | undefined, tenderId: string) {
    const tender = await this.prisma.tender.findFirst({
      where: { id: tenderId, deletedAt: null },
      select: { id: true, buyerOrgId: true, status: true },
    });
    if (!tender) return null;

    const award =
      (await this.prisma.award.findFirst({
        where: { tenderId, status: { not: 'REVOKED' } },
        include: awardInclude,
        orderBy: { createdAt: 'desc' },
      })) ??
      (await this.prisma.award.findFirst({
        where: { tenderId },
        include: awardInclude,
        orderBy: { createdAt: 'desc' },
      }));

    if (!award) return null;

    const isOwningBuyer = Boolean(
      principal &&
      principal.activeRole !== 'PLATFORM_ADMIN' &&
      principal.activeOrgType === 'BUYER' &&
      principal.activeOrgId === tender.buyerOrgId,
    );

    if (award.status !== 'PUBLISHED' && !isOwningBuyer) {
      // Never expose unpublished awards to public, vendors, other tenants, or Platform Admin
      return null;
    }

    return this.serializeAward(award, isOwningBuyer);
  }

  async recommend(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    dto: RecommendAwardDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    const awardId = await this.txService.withTenantTransaction(orgId, async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          buyer_org_id: string;
          status: string;
          envelope_mode: string;
          reference_code: string;
        }>
      >`
        SELECT id, buyer_org_id, status::text, envelope_mode::text, reference_code
        FROM tenders
        WHERE id = ${tenderId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row || row.buyer_org_id !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
      }
      if (row.status !== 'EVALUATION') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Award recommendation requires tender status EVALUATION (current: ${row.status}).`,
        });
      }

      const activeAward = await tx.award.findFirst({
        where: { tenderId, status: { not: 'REVOKED' } },
      });
      if (activeAward) {
        throw new ConflictException({
          errorCode: 'ACTIVE_AWARD_EXISTS',
          message: 'An active non-revoked award already exists for this tender.',
        });
      }

      const openingEvents = await tx.envelopeOpeningEvent.findMany({ where: { tenderId } });
      const financialOpened =
        row.envelope_mode === 'SINGLE'
          ? openingEvents.some((e) => e.envelopeType === 'COMBINED')
          : openingEvents.some((e) => e.envelopeType === 'COVER_2_FINANCIAL');
      if (!financialOpened) {
        throw new ConflictException({
          errorCode: 'FINANCIAL_NOT_OPENED',
          message:
            'Financial evaluation and envelope opening must complete before recommending an award.',
        });
      }

      const qualifiedResults = await tx.evaluationResult.findMany({
        where: { tenderId, techStatus: 'TECH_QUALIFIED' },
        include: {
          proposal: { include: { vendorOrg: { select: { name: true } } } },
        },
      });
      const chosenResult = qualifiedResults.find((r) => r.proposalId === dto.winningProposalId);
      if (!chosenResult) {
        throw new UnprocessableEntityException({
          errorCode: 'NOT_TECH_QUALIFIED',
          message: 'Winning proposal must exist on this tender and have TECH_QUALIFIED status.',
        });
      }
      if (chosenResult.rank === null) {
        throw new ConflictException({
          errorCode: 'RANKING_INCOMPLETE',
          message: 'Evaluation rankings must be computed before recommending an award.',
        });
      }

      const isSingleBid = qualifiedResults.length === 1;
      const isNonRankOne = chosenResult.rank !== 1;
      if ((isSingleBid || isNonRankOne) && (dto.overrideJustification?.trim().length ?? 0) < 30) {
        throw new UnprocessableEntityException({
          errorCode: 'OVERRIDE_JUSTIFICATION_REQUIRED',
          message: isSingleBid
            ? 'Single-bidder award requires a written justification of at least 30 characters.'
            : 'Selecting a non-Rank-1 proposal requires an override justification of at least 30 characters.',
        });
      }

      const org = await tx.organization.findUniqueOrThrow({
        where: { id: orgId },
        select: { awardApprovalMode: true },
      });

      const created = await tx.award.create({
        data: {
          tenderId,
          winningProposalId: dto.winningProposalId,
          recommendedByUserId: principal.userId,
          status: 'RECOMMENDED',
          approvalMode: org.awardApprovalMode,
          awardAmount: new Prisma.Decimal(dto.awardAmount),
          currency: dto.currency.toUpperCase(),
          rationale: dto.rationale.trim(),
          overrideJustification: dto.overrideJustification?.trim() || null,
        },
      });

      await this.outboxService.enqueue(tx, {
        organizationId: orgId,
        topic: 'award.recommended',
        payloadJson: {
          tenderId,
          buyerOrgId: orgId,
          awardId: created.id,
          referenceCode: row.reference_code,
        },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
          organizationId: orgId,
          action: 'AWARD_RECOMMENDED',
          resourceType: 'Award',
          resourceId: created.id,
          requestId,
          metadataJson: {
            tenderId,
            referenceCode: row.reference_code,
            winningProposalId: dto.winningProposalId,
            winningVendorName: chosenResult.proposal.vendorOrg.name,
            approvalMode: org.awardApprovalMode,
            isOverride: isNonRankOne,
            isSingleBid,
            summary: `Recommended ${chosenResult.proposal.vendorOrg.name} for ${row.reference_code} (${org.awardApprovalMode}).`,
          },
        },
        tx,
      );

      return created.id;
    });

    const loaded = await this.prisma.award.findUniqueOrThrow({
      where: { id: awardId },
      include: awardInclude,
    });
    return this.serializeAward(loaded, true);
  }

  async approve(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    awardId: string,
    dto: ApproveAwardDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      const lockedTender = await tx.$queryRaw<
        Array<{ id: string; buyer_org_id: string; reference_code: string; status: string }>
      >`
        SELECT id, buyer_org_id, reference_code, status::text
        FROM tenders
        WHERE id = ${tenderId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `;
      const tRow = lockedTender[0];
      if (!tRow || tRow.buyer_org_id !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Award not found.' });
      }
      if (tRow.status !== 'EVALUATION') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Award approval requires tender status EVALUATION (current: ${tRow.status}).`,
        });
      }

      const lockedAward = await tx.$queryRaw<
        Array<{
          id: string;
          status: string;
          approval_mode: string;
          recommended_by_user_id: string;
        }>
      >`
        SELECT id, status::text, approval_mode::text, recommended_by_user_id
        FROM awards
        WHERE id = ${awardId}::uuid AND tender_id = ${tenderId}::uuid
        FOR UPDATE
      `;
      const aRow = lockedAward[0];
      if (!aRow) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Award not found.' });
      }
      if (aRow.status !== 'RECOMMENDED') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Award must be in RECOMMENDED state for approval (current: ${aRow.status}).`,
        });
      }

      if (
        aRow.approval_mode === 'DUAL_APPROVAL' &&
        aRow.recommended_by_user_id === principal.userId
      ) {
        await this.auditService.append(
          {
            actorUserId: principal.userId,
            actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
            organizationId: orgId,
            action: 'AWARD_SELF_APPROVAL_BLOCKED',
            resourceType: 'Award',
            resourceId: awardId,
            requestId,
            metadataJson: {
              tenderId,
              referenceCode: tRow.reference_code,
              reason: 'DUAL_APPROVAL Separation of Duties prevented recommender from approving.',
            },
          },
          tx,
        );
        throw new ForbiddenException({
          errorCode: 'SELF_APPROVAL_FORBIDDEN',
          message:
            'Dual approval mode enforces separation of duties: recommender cannot self-approve.',
        });
      }

      const existingCount = await tx.awardApproval.count({ where: { awardId } });
      const nowUtc = await this.txService.getAuthoritativeUtc(tx);

      await tx.awardApproval.create({
        data: {
          awardId,
          approverUserId: principal.userId,
          stepNumber: existingCount + 1,
          decision: dto.decision,
          remarks: dto.remarks?.trim() || null,
          decidedAtUtc: nowUtc,
        },
      });

      const nextStatus = dto.decision === 'APPROVED' ? 'APPROVED' : 'REVOKED';
      await tx.award.update({
        where: { id: awardId },
        data: {
          status: nextStatus,
          ...(dto.decision === 'REJECTED'
            ? { revocationReason: dto.remarks?.trim() || 'Rejected during award approval review.' }
            : {}),
        },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'ORG_ADMIN',
          organizationId: orgId,
          action: dto.decision === 'APPROVED' ? 'AWARD_APPROVED' : 'AWARD_REJECTED',
          resourceType: 'Award',
          resourceId: awardId,
          requestId,
          metadataJson: {
            tenderId,
            referenceCode: tRow.reference_code,
            decision: dto.decision,
            remarks: dto.remarks?.trim() ?? null,
            summary: `${dto.decision} award recommendation for ${tRow.reference_code}.`,
          },
        },
        tx,
      );
    });

    const loaded = await this.prisma.award.findUniqueOrThrow({
      where: { id: awardId },
      include: awardInclude,
    });
    return this.serializeAward(loaded, true);
  }

  async publish(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    awardId: string,
    dto: PublishAwardDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      const lockedTender = await tx.$queryRaw<
        Array<{ id: string; buyer_org_id: string; reference_code: string; status: string }>
      >`
        SELECT id, buyer_org_id, reference_code, status::text
        FROM tenders
        WHERE id = ${tenderId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `;
      const tRow = lockedTender[0];
      if (!tRow || tRow.buyer_org_id !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Award not found.' });
      }
      if (tRow.status !== 'EVALUATION') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Award publication requires tender status EVALUATION (current: ${tRow.status}).`,
        });
      }

      const lockedAward = await tx.$queryRaw<
        Array<{
          id: string;
          status: string;
          winning_proposal_id: string;
          award_amount: Prisma.Decimal;
          currency: string;
        }>
      >`
        SELECT id, status::text, winning_proposal_id, award_amount, currency
        FROM awards
        WHERE id = ${awardId}::uuid AND tender_id = ${tenderId}::uuid
        FOR UPDATE
      `;
      const aRow = lockedAward[0];
      if (!aRow) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Award not found.' });
      }
      if (aRow.status !== 'APPROVED') {
        throw new ConflictException({
          errorCode: 'AWARD_NOT_APPROVED',
          message: `Award must be APPROVED before publication (current: ${aRow.status}).`,
        });
      }

      const winningProp = await tx.proposal.findUniqueOrThrow({
        where: { id: aRow.winning_proposal_id },
        include: { vendorOrg: { select: { name: true } } },
      });

      const nowUtc = await this.txService.getAuthoritativeUtc(tx);

      await tx.awardPublication.create({
        data: {
          awardId,
          tenderId,
          winningVendorName: winningProp.vendorOrg.name,
          awardAmount: aRow.award_amount,
          currency: aRow.currency,
          awardDateUtc: nowUtc,
          publicSummary: dto.publicSummary.trim(),
          publishedAtUtc: nowUtc,
        },
      });

      await tx.award.update({
        where: { id: awardId },
        data: { status: 'PUBLISHED' },
      });

      await tx.tender.update({
        where: { id: tenderId },
        data: { status: 'AWARDED' },
      });

      await tx.proposal.update({
        where: { id: aRow.winning_proposal_id },
        data: { status: 'SELECTED' },
      });

      await tx.proposal.updateMany({
        where: {
          tenderId,
          id: { not: aRow.winning_proposal_id },
          status: { in: ['SUBMITTED', 'UNDER_EVALUATION'] },
        },
        data: { status: 'UNSUCCESSFUL' },
      });

      await this.outboxService.enqueue(tx, {
        organizationId: orgId,
        topic: 'award.published',
        payloadJson: {
          tenderId,
          referenceCode: tRow.reference_code,
          winningVendorName: winningProp.vendorOrg.name,
        },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
          organizationId: orgId,
          action: 'AWARD_PUBLISHED',
          resourceType: 'Award',
          resourceId: awardId,
          requestId,
          metadataJson: {
            tenderId,
            referenceCode: tRow.reference_code,
            winningVendorName: winningProp.vendorOrg.name,
            awardAmount: aRow.award_amount.toString(),
            currency: aRow.currency,
            summary: `Published Public Award Notice for ${tRow.reference_code} (${winningProp.vendorOrg.name}).`,
          },
        },
        tx,
      );
    });

    const loaded = await this.prisma.award.findUniqueOrThrow({
      where: { id: awardId },
      include: awardInclude,
    });
    return this.serializeAward(loaded, true);
  }

  async revoke(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    awardId: string,
    dto: RevokeAwardDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      const lockedTender = await tx.$queryRaw<
        Array<{ id: string; buyer_org_id: string; reference_code: string; status: string }>
      >`
        SELECT id, buyer_org_id, reference_code, status::text
        FROM tenders
        WHERE id = ${tenderId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `;
      const tRow = lockedTender[0];
      if (!tRow || tRow.buyer_org_id !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Award not found.' });
      }

      const lockedAward = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT id, status::text
        FROM awards
        WHERE id = ${awardId}::uuid AND tender_id = ${tenderId}::uuid
        FOR UPDATE
      `;
      const aRow = lockedAward[0];
      if (!aRow) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Award not found.' });
      }
      if (aRow.status === 'REVOKED') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: 'Award is already revoked.',
        });
      }

      await tx.award.update({
        where: { id: awardId },
        data: {
          status: 'REVOKED',
          revocationReason: dto.reason.trim(),
        },
      });

      if (tRow.status === 'AWARDED') {
        await tx.tender.update({
          where: { id: tenderId },
          data: { status: 'EVALUATION' },
        });
        await tx.proposal.updateMany({
          where: {
            tenderId,
            status: { in: ['SELECTED', 'UNSUCCESSFUL'] },
          },
          data: { status: 'UNDER_EVALUATION' },
        });
      }

      await this.outboxService.enqueue(tx, {
        organizationId: orgId,
        topic: 'award.revoked',
        payloadJson: {
          tenderId,
          buyerOrgId: orgId,
          referenceCode: tRow.reference_code,
          reason: dto.reason.trim(),
        },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'ORG_ADMIN',
          organizationId: orgId,
          action: 'AWARD_REVOKED',
          resourceType: 'Award',
          resourceId: awardId,
          requestId,
          metadataJson: {
            tenderId,
            referenceCode: tRow.reference_code,
            reason: dto.reason.trim(),
            summary: `Revoked award ${awardId} on ${tRow.reference_code}: ${dto.reason.trim()}`,
          },
        },
        tx,
      );
    });

    const loaded = await this.prisma.award.findUniqueOrThrow({
      where: { id: awardId },
      include: awardInclude,
    });
    return this.serializeAward(loaded, true);
  }
}
