import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AwardMethod, Prisma, TenderStatus } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TransactionService } from '../../infrastructure/transactions/transaction.service';
import { AuditService } from '../audit/audit.service';
import {
  AmendTenderDto,
  CancelTenderDto,
  CreateTenderDraftDto,
  CriterionInputDto,
  RequirementInputDto,
  UpdateTenderDraftDto,
} from './tenders.dto';

const PUBLIC_TENDER_STATUSES = new Set<TenderStatus>([
  'PUBLISHED',
  'SUBMISSION_CLOSED',
  'EVALUATION',
  'AWARDED',
  'CANCELLED',
]);

@Injectable()
export class TendersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly txService: TransactionService,
    private readonly outboxService: OutboxService,
    private readonly auditService: AuditService,
  ) {}

  private normalizeWeights(
    awardMethod: AwardMethod,
    rawTech?: string,
    rawFin?: string,
  ): { technicalWeight: string; financialWeight: string } {
    if (awardMethod !== 'QCBS') {
      return { technicalWeight: '100', financialWeight: '0' };
    }
    const tech = Number(rawTech ?? '70');
    const fin = Number(rawFin ?? '30');
    if (
      !Number.isFinite(tech) ||
      !Number.isFinite(fin) ||
      tech <= 0 ||
      fin <= 0 ||
      Math.round((tech + fin) * 100) !== 10000
    ) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_QCBS_WEIGHTS',
        message: 'QCBS requires positive technicalWeight and financialWeight summing to 100%.',
      });
    }
    return { technicalWeight: tech.toFixed(2), financialWeight: fin.toFixed(2) };
  }

  private assertDeadlineOrdering(clarif: Date, sub: Date, open: Date): void {
    if (
      Number.isNaN(clarif.getTime()) ||
      Number.isNaN(sub.getTime()) ||
      Number.isNaN(open.getTime())
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_DATE_FORMAT',
        message: 'Deadlines must be valid ISO-8601 UTC timestamps.',
      });
    }
    if (!(clarif.getTime() < sub.getTime() && sub.getTime() <= open.getTime())) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_DEADLINE_ORDER',
        message:
          'Deadlines must satisfy clarificationDeadline < submissionDeadline <= openingScheduledAt.',
      });
    }
  }

  private async validateDocumentOwnership(
    tx: Prisma.TransactionClient,
    orgId: string,
    documentIds: string[],
    requireAvailable: boolean,
  ) {
    const uniqueIds = Array.from(new Set(documentIds));
    if (uniqueIds.length === 0) return [];
    const files = await tx.storedFile.findMany({
      where: { id: { in: uniqueIds }, organizationId: orgId },
    });
    if (files.length !== uniqueIds.length) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_DOCUMENT_OWNERSHIP',
        message: 'One or more documents do not belong to the active organization.',
      });
    }
    for (const file of files) {
      if (file.visibilityScope !== 'PUBLIC_TENDER') {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_DOCUMENT_SCOPE',
          message: `Tender pack file "${file.originalFilename}" must use PUBLIC_TENDER scope.`,
        });
      }
      if (requireAvailable && file.status !== 'AVAILABLE') {
        throw new UnprocessableEntityException({
          errorCode: 'DOCUMENT_NOT_AVAILABLE',
          message: `Document "${file.originalFilename}" is ${file.status}; wait for clean scan (AVAILABLE) before publishing.`,
        });
      }
    }
    return files;
  }

  private serializeTender(
    t: Prisma.TenderGetPayload<{
      include: {
        buyerOrg: { select: { id: true; name: true } };
        versions: {
          include: {
            requirements: true;
            criteria: { orderBy: { displayOrder: 'asc' } };
            documents: { orderBy: { displayOrder: 'asc' } };
          };
          orderBy: { versionNumber: 'desc' };
        };
        amendments: { orderBy: { createdAt: 'desc' } };
        clarifications: {
          include: { answer: true };
          orderBy: { submittedAt: 'asc' };
        };
      };
    }>,
    options: {
      includeSubmittedCount?: number;
      principal?: AuthenticatedPrincipal;
    },
  ) {
    const visibleVersions = t.versions.filter((v) =>
      t.status === 'DRAFT' ? true : v.versionNumber > 0,
    );
    const versionNumMap = new Map(t.versions.map((v) => [v.id, v.versionNumber]));

    const isOwningBuyerOfficer =
      options.principal?.activeOrgId === t.buyerOrgId &&
      options.principal?.activeRole === 'PROCUREMENT_OFFICER';

    const visibleClarifications = t.clarifications
      .filter((c) => {
        if (c.status === 'ANSWERED') return true;
        if (isOwningBuyerOfficer) return true;
        if (
          options.principal?.activeOrgType === 'VENDOR' &&
          c.vendorOrgId === options.principal.activeOrgId
        ) {
          return true;
        }
        return false;
      })
      .map((c) => ({
        id: c.id,
        tenderId: c.tenderId,
        anonymizedLabel: c.anonymizedLabel,
        questionText: c.questionText,
        status: c.status as 'PENDING' | 'ANSWERED' | 'DISMISSED',
        submittedAt: c.submittedAt.toISOString(),
        ...(c.answer
          ? {
              answerText: c.answer.answerText,
              publishedAt: c.answer.publishedAt.toISOString(),
            }
          : {}),
      }));

    return {
      id: t.id,
      referenceCode: t.referenceCode,
      buyerOrgId: t.buyerOrgId,
      buyerOrgName: t.buyerOrg.name,
      title: t.title,
      category: t.category,
      status: t.status,
      envelopeMode: t.envelopeMode,
      awardMethod: t.awardMethod,
      currentVersion: t.currentVersion,
      ...(t.estimatedValue !== null ? { estimatedValue: t.estimatedValue.toString() } : {}),
      currency: t.currency,
      ...(t.publishedAt ? { publishedAt: t.publishedAt.toISOString() } : {}),
      clarificationDeadlineUtc: t.clarificationDeadline.toISOString(),
      submissionDeadlineUtc: t.submissionDeadline.toISOString(),
      openingScheduledUtc: t.openingScheduledAt.toISOString(),
      ...(t.cancellationReason ? { cancellationReason: t.cancellationReason } : {}),
      ...(options.includeSubmittedCount !== undefined
        ? { submittedCount: options.includeSubmittedCount }
        : {}),
      versions: visibleVersions.map((v) => ({
        id: v.id,
        tenderId: v.tenderId,
        versionNumber: v.versionNumber,
        title: v.title,
        scopeSummary: v.scopeSummary,
        clarificationDeadlineUtc: v.clarificationDeadline.toISOString(),
        submissionDeadlineUtc: v.submissionDeadline.toISOString(),
        openingScheduledUtc: v.openingScheduledAt.toISOString(),
        technicalWeight: v.technicalWeight.toString(),
        financialWeight: v.financialWeight.toString(),
        requirements: v.requirements.map((r) => ({
          id: r.id,
          code: r.code,
          category: r.category as RequirementInputDto['category'],
          title: r.title,
          mandatory: r.mandatory,
          ...(r.thresholdText ? { thresholdText: r.thresholdText } : {}),
          ...(r.requiredEvidence ? { requiredEvidence: r.requiredEvidence } : {}),
          confirmationStatus: r.confirmationStatus as RequirementInputDto['confirmationStatus'],
          ...(r.sourceAiJobId ? { sourceAiJobId: r.sourceAiJobId } : {}),
        })),
        criteria: v.criteria.map((c) => ({
          id: c.id,
          code: c.code,
          category: c.category as CriterionInputDto['category'],
          title: c.title,
          weight: c.weight.toString(),
          maxScore: c.maxScore.toString(),
        })),
        documentIds: v.documents.map((d) => d.storedFileId),
        createdAt: v.createdAt.toISOString(),
      })),
      amendments: t.amendments.map((a) => ({
        id: a.id,
        tenderId: a.tenderId,
        fromVersion: versionNumMap.get(a.fromVersionId) ?? 1,
        toVersion: versionNumMap.get(a.toVersionId) ?? 2,
        amendmentType: a.amendmentType as 'SUBSTANTIVE' | 'DEADLINE_ONLY',
        summary: a.summary,
        reason: a.reason,
        oldSubmissionDeadlineUtc: a.oldSubmissionDeadline.toISOString(),
        newSubmissionDeadlineUtc: a.newSubmissionDeadline.toISOString(),
        extensionApplied: a.extensionApplied,
        createdAt: a.createdAt.toISOString(),
      })),
      clarifications: visibleClarifications,
    };
  }

  private readonly tenderInclude = {
    buyerOrg: { select: { id: true, name: true } },
    versions: {
      include: {
        requirements: true,
        criteria: { orderBy: { displayOrder: 'asc' as const } },
        documents: { orderBy: { displayOrder: 'asc' as const } },
      },
      orderBy: { versionNumber: 'desc' as const },
    },
    amendments: { orderBy: { createdAt: 'desc' as const } },
    clarifications: {
      include: { answer: true },
      orderBy: { submittedAt: 'asc' as const },
    },
  };

  async listTenders(
    principal: AuthenticatedPrincipal | undefined,
    query: {
      scope?: string;
      q?: string;
      category?: string;
      buyerOrgId?: string;
      status?: string;
      closingBefore?: string;
      sortBy?: string;
      sortOrder?: string;
      page?: number;
      limit?: number;
    },
    requestId: string,
  ) {
    const page = Number.isInteger(query.page) && (query.page ?? 0) >= 1 ? query.page! : 1;
    const limit =
      Number.isInteger(query.limit) && (query.limit ?? 0) >= 1 ? Math.min(100, query.limit!) : 20;

    const where: Prisma.TenderWhereInput = { deletedAt: null };

    if (query.scope === 'org') {
      if (!principal || !principal.activeOrgId) {
        throw new ForbiddenException({
          errorCode: 'ORG_SCOPE_REQUIRED',
          message: 'Active Buyer organization context is required.',
        });
      }
      if (principal.activeRole === 'PLATFORM_ADMIN') {
        await this.auditService.append({
          actorUserId: principal.userId,
          actorRole: 'PLATFORM_ADMIN',
          organizationId: null,
          action: 'PLATFORM_ADMIN_BLINDNESS_BLOCKED',
          resourceType: 'Security',
          resourceId: '/api/v1/tenders?scope=org',
          requestId,
          metadataJson: { reason: 'Platform Admin attempted to list private buyer drafts.' },
        });
        throw new ForbiddenException({
          errorCode: 'PLATFORM_ADMIN_BLINDNESS',
          message: 'Platform Administrators cannot view organization tender drafts.',
        });
      }
      if (principal.activeOrgType !== 'BUYER') {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_ROLE',
          message: 'Only Buyer organization members may view org-scoped tenders.',
        });
      }
      where.buyerOrgId = principal.activeOrgId;
      if (principal.activeRole === 'EVALUATOR') {
        const evalMembershipId =
          principal.activeMembershipId ?? '00000000-0000-0000-0000-000000000000';
        const evaluatorFilter: Prisma.TenderWhereInput = {
          OR: [
            { status: { not: 'DRAFT' } },
            {
              status: 'DRAFT',
              evaluatorAssignments: { some: { membershipId: evalMembershipId } },
            },
          ],
        };
        if (query.status === 'DRAFT') {
          where.status = 'DRAFT';
          where.evaluatorAssignments = { some: { membershipId: evalMembershipId } };
        } else if (query.status && query.status !== 'ALL') {
          where.status = query.status as TenderStatus;
        } else {
          Object.assign(where, evaluatorFilter);
        }
      } else if (query.status && query.status !== 'ALL') {
        where.status = query.status as TenderStatus;
      }
    } else {
      // Public catalog: strictly exclude DRAFT and unpublished cancelled drafts
      where.publishedAt = { not: null };
      if (query.status && query.status !== 'ALL') {
        if (query.status === 'DRAFT') {
          where.id = '00000000-0000-0000-0000-000000000000';
        } else if (PUBLIC_TENDER_STATUSES.has(query.status as TenderStatus)) {
          where.status = query.status as TenderStatus;
        } else {
          throw new BadRequestException({
            errorCode: 'INVALID_STATUS_FILTER',
            message: 'Invalid tender status filter.',
          });
        }
      } else {
        where.status = { not: 'DRAFT' };
      }
      if (query.buyerOrgId && query.buyerOrgId !== 'ALL') {
        if (!/^[0-9a-f-]{36}$/i.test(query.buyerOrgId)) {
          return { data: [], meta: { page, limit, total: 0, totalPages: 1 } };
        }
        where.buyerOrgId = query.buyerOrgId;
      }
    }

    if (query.category && query.category !== 'ALL') {
      where.category = query.category;
    }

    if (query.closingBefore) {
      const closingDate = new Date(query.closingBefore);
      if (Number.isNaN(closingDate.getTime())) {
        throw new BadRequestException({
          errorCode: 'INVALID_DATE_FILTER',
          message: 'closingBefore must be a valid ISO timestamp.',
        });
      }
      where.submissionDeadline = { lte: closingDate };
    }

    if (query.q?.trim()) {
      const term = query.q.trim();
      where.OR = [
        { referenceCode: { contains: term, mode: 'insensitive' } },
        { title: { contains: term, mode: 'insensitive' } },
        { buyerOrg: { name: { contains: term, mode: 'insensitive' } } },
      ];
    }

    const orderDir = query.sortOrder === 'desc' ? 'desc' : 'asc';
    const orderBy: Prisma.TenderOrderByWithRelationInput =
      query.sortBy === 'publishedAt'
        ? { publishedAt: orderDir }
        : query.sortBy === 'referenceCode'
          ? { referenceCode: orderDir }
          : { submissionDeadline: orderDir };

    const [total, rows] = await Promise.all([
      this.prisma.tender.count({ where }),
      this.prisma.tender.findMany({
        where,
        include: this.tenderInclude,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    const showCounts =
      query.scope === 'org' &&
      (principal?.activeRole === 'PROCUREMENT_OFFICER' || principal?.activeRole === 'ORG_ADMIN');

    const countMap = new Map<string, number>();
    if (showCounts && rows.length > 0) {
      const counts = await this.prisma.proposal.groupBy({
        by: ['tenderId'],
        where: {
          tenderId: { in: rows.map((r) => r.id) },
          status: { in: ['SUBMITTED', 'UNDER_EVALUATION', 'SELECTED', 'UNSUCCESSFUL'] },
        },
        _count: { _all: true },
      });
      for (const c of counts) {
        countMap.set(c.tenderId, c._count._all);
      }
    }

    return {
      data: rows.map((t) =>
        this.serializeTender(t, {
          principal,
          includeSubmittedCount: showCounts ? (countMap.get(t.id) ?? 0) : undefined,
        }),
      ),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async getTenderById(
    tenderId: string,
    principal: AuthenticatedPrincipal | undefined,
    requestId: string,
  ) {
    const tender = await this.prisma.tender.findUnique({
      where: { id: tenderId },
      include: this.tenderInclude,
    });
    if (!tender || tender.deletedAt !== null) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
    }

    const isPrivateDraftOrUnpublishedCancel =
      tender.status === 'DRAFT' || (tender.status === 'CANCELLED' && tender.publishedAt === null);

    if (isPrivateDraftOrUnpublishedCancel) {
      if (principal?.activeRole === 'PLATFORM_ADMIN') {
        await this.auditService.append({
          actorUserId: principal.userId,
          actorRole: 'PLATFORM_ADMIN',
          organizationId: null,
          action: 'PLATFORM_ADMIN_BLINDNESS_BLOCKED',
          resourceType: 'Security',
          resourceId: tender.id,
          requestId,
          metadataJson: { reason: 'Platform Admin blocked from inspecting private draft tender.' },
        });
        throw new ForbiddenException({
          errorCode: 'PLATFORM_ADMIN_BLINDNESS',
          message: 'Platform Administrators are blocked from accessing private tender drafts.',
        });
      }

      if (
        !principal ||
        principal.activeOrgId !== tender.buyerOrgId ||
        principal.activeOrgType !== 'BUYER'
      ) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
      }

      if (principal.activeRole === 'EVALUATOR') {
        const assigned = await this.prisma.evaluatorAssignment.findFirst({
          where: {
            tenderId: tender.id,
            membership: { userId: principal.userId, organizationId: principal.activeOrgId },
          },
        });
        if (!assigned) {
          throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
        }
      }
    }

    const canSeeCounts =
      principal?.activeOrgId === tender.buyerOrgId &&
      (principal?.activeRole === 'PROCUREMENT_OFFICER' || principal?.activeRole === 'ORG_ADMIN');

    const submittedCount = canSeeCounts
      ? await this.prisma.proposal.count({
          where: {
            tenderId: tender.id,
            status: { in: ['SUBMITTED', 'UNDER_EVALUATION', 'SELECTED', 'UNSUCCESSFUL'] },
          },
        })
      : undefined;

    return this.serializeTender(tender, {
      principal,
      includeSubmittedCount: submittedCount,
    });
  }

  async createDraft(
    principal: AuthenticatedPrincipal,
    dto: CreateTenderDraftDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;
    const buyerOrg = await this.prisma.organization.findUnique({ where: { id: orgId } });
    if (!buyerOrg || buyerOrg.status !== 'ACTIVE' || buyerOrg.orgType !== 'BUYER') {
      throw new ForbiddenException({
        errorCode: 'ORG_NOT_ACTIVE',
        message: 'Only active Buyer organizations may author tenders.',
      });
    }

    const clarif = new Date(dto.clarificationDeadlineUtc);
    const sub = new Date(dto.submissionDeadlineUtc);
    const open = new Date(dto.openingScheduledUtc);
    this.assertDeadlineOrdering(clarif, sub, open);

    const { technicalWeight, financialWeight } = this.normalizeWeights(
      dto.awardMethod,
      dto.technicalWeight,
      dto.financialWeight,
    );

    const tenderId = await this.txService.withTenantTransaction(orgId, async (tx) => {
      await this.validateDocumentOwnership(tx, orgId, dto.documentIds, false);

      const suffix = Math.floor(1000 + Math.random() * 9000);
      const year = new Date().getUTCFullYear();
      const referenceCode = `TND-${year}-${suffix}-${Date.now().toString().slice(-4)}`;

      const created = await tx.tender.create({
        data: {
          buyerOrgId: orgId,
          createdByUserId: principal.userId,
          referenceCode,
          title: dto.title.trim(),
          category: dto.category.trim(),
          status: 'DRAFT',
          envelopeMode: dto.envelopeMode,
          awardMethod: dto.awardMethod,
          currentVersion: 0,
          estimatedValue: dto.estimatedValue ?? null,
          currency: dto.currency,
          clarificationDeadline: clarif,
          submissionDeadline: sub,
          openingScheduledAt: open,
        },
      });

      const uniqueDocs = Array.from(new Set(dto.documentIds));
      const version = await tx.tenderVersion.create({
        data: {
          tenderId: created.id,
          versionNumber: 0,
          title: dto.title.trim(),
          scopeSummary: dto.scopeSummary.trim(),
          clarificationDeadline: clarif,
          submissionDeadline: sub,
          openingScheduledAt: open,
          technicalWeight,
          financialWeight,
          snapshotHash: 'draft',
          publishedByUserId: principal.userId,
        },
      });

      if (dto.requirements.length > 0) {
        await tx.tenderRequirement.createMany({
          data: dto.requirements.map((r, i) => ({
            tenderVersionId: version.id,
            code: r.code.trim() || `ELIG-0${i + 1}`,
            category: r.category,
            title: r.title.trim(),
            mandatory: r.mandatory,
            thresholdText: r.thresholdText ?? null,
            requiredEvidence: r.requiredEvidence ?? null,
            confirmationStatus: r.confirmationStatus,
            sourceAiJobId: r.sourceAiJobId ?? null,
          })),
        });
      }

      if (dto.criteria.length > 0) {
        await tx.evaluationCriteria.createMany({
          data: dto.criteria.map((c, idx) => ({
            tenderVersionId: version.id,
            code: c.code.trim() || `TECH-0${idx + 1}`,
            category: c.category,
            title: c.title.trim(),
            weight: c.weight,
            maxScore: c.maxScore,
            displayOrder: idx,
          })),
        });
      }

      if (uniqueDocs.length > 0) {
        await tx.tenderDocument.createMany({
          data: uniqueDocs.map((fid, idx) => ({
            tenderVersionId: version.id,
            storedFileId: fid,
            docRole: idx === 0 ? 'MAIN_RFP' : 'ANNEXURE',
            displayOrder: idx,
            isPublic: true,
          })),
        });
      }

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
          organizationId: orgId,
          action: 'TENDER_DRAFT_CREATED',
          resourceType: 'Tender',
          resourceId: created.id,
          requestId,
          metadataJson: {
            referenceCode,
            envelopeMode: dto.envelopeMode,
            awardMethod: dto.awardMethod,
            summary: `Created draft tender ${referenceCode} (${created.title})`,
          },
        },
        tx,
      );

      return created.id;
    });

    return this.getTenderById(tenderId, principal, requestId);
  }

  async updateDraft(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    dto: UpdateTenderDraftDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; buyer_org_id: string; status: TenderStatus }>
      >`
        SELECT id, buyer_org_id, status::text
        FROM tenders
        WHERE id = ${tenderId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row || row.buyer_org_id !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
      }
      if (row.status !== 'DRAFT') {
        throw new ConflictException({
          errorCode: 'TENDER_NOT_DRAFT',
          message: 'Published tenders cannot be edited silently; issue an Amendment instead.',
        });
      }

      const existing = await tx.tender.findUniqueOrThrow({
        where: { id: tenderId },
        include: { versions: { where: { versionNumber: 0 } } },
      });
      const draftVer = existing.versions[0];
      if (!draftVer) {
        throw new ConflictException({
          errorCode: 'DRAFT_VERSION_MISSING',
          message: 'Draft version specification missing.',
        });
      }

      const clarif = dto.clarificationDeadlineUtc
        ? new Date(dto.clarificationDeadlineUtc)
        : existing.clarificationDeadline;
      const sub = dto.submissionDeadlineUtc
        ? new Date(dto.submissionDeadlineUtc)
        : existing.submissionDeadline;
      const open = dto.openingScheduledUtc
        ? new Date(dto.openingScheduledUtc)
        : existing.openingScheduledAt;
      this.assertDeadlineOrdering(clarif, sub, open);

      const awardMethod = dto.awardMethod ?? existing.awardMethod;
      const { technicalWeight, financialWeight } = this.normalizeWeights(
        awardMethod,
        dto.technicalWeight ?? draftVer.technicalWeight.toString(),
        dto.financialWeight ?? draftVer.financialWeight.toString(),
      );

      if (dto.documentIds) {
        await this.validateDocumentOwnership(tx, orgId, dto.documentIds, false);
      }

      await tx.tender.update({
        where: { id: tenderId },
        data: {
          ...(dto.title ? { title: dto.title.trim() } : {}),
          ...(dto.category ? { category: dto.category.trim() } : {}),
          ...(dto.envelopeMode ? { envelopeMode: dto.envelopeMode } : {}),
          awardMethod,
          ...(dto.estimatedValue !== undefined ? { estimatedValue: dto.estimatedValue } : {}),
          ...(dto.currency ? { currency: dto.currency } : {}),
          clarificationDeadline: clarif,
          submissionDeadline: sub,
          openingScheduledAt: open,
        },
      });

      await tx.tenderVersion.update({
        where: { id: draftVer.id },
        data: {
          ...(dto.title ? { title: dto.title.trim() } : {}),
          ...(dto.scopeSummary ? { scopeSummary: dto.scopeSummary.trim() } : {}),
          clarificationDeadline: clarif,
          submissionDeadline: sub,
          openingScheduledAt: open,
          technicalWeight,
          financialWeight,
        },
      });

      if (dto.requirements) {
        await tx.tenderRequirement.deleteMany({ where: { tenderVersionId: draftVer.id } });
        if (dto.requirements.length > 0) {
          await tx.tenderRequirement.createMany({
            data: dto.requirements.map((r, i) => ({
              tenderVersionId: draftVer.id,
              code: r.code.trim() || `ELIG-0${i + 1}`,
              category: r.category,
              title: r.title.trim(),
              mandatory: r.mandatory,
              thresholdText: r.thresholdText ?? null,
              requiredEvidence: r.requiredEvidence ?? null,
              confirmationStatus: r.confirmationStatus,
              sourceAiJobId: r.sourceAiJobId ?? null,
            })),
          });
        }
      }

      if (dto.criteria) {
        await tx.evaluationCriteria.deleteMany({ where: { tenderVersionId: draftVer.id } });
        if (dto.criteria.length > 0) {
          await tx.evaluationCriteria.createMany({
            data: dto.criteria.map((c, idx) => ({
              tenderVersionId: draftVer.id,
              code: c.code.trim() || `TECH-0${idx + 1}`,
              category: c.category,
              title: c.title.trim(),
              weight: c.weight,
              maxScore: c.maxScore,
              displayOrder: idx,
            })),
          });
        }
      }

      if (dto.documentIds) {
        const uniqueDocs = Array.from(new Set(dto.documentIds));
        await tx.tenderDocument.deleteMany({ where: { tenderVersionId: draftVer.id } });
        if (uniqueDocs.length > 0) {
          await tx.tenderDocument.createMany({
            data: uniqueDocs.map((fid, idx) => ({
              tenderVersionId: draftVer.id,
              storedFileId: fid,
              docRole: idx === 0 ? 'MAIN_RFP' : 'ANNEXURE',
              displayOrder: idx,
              isPublic: true,
            })),
          });
        }
      }

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
          organizationId: orgId,
          action: 'TENDER_DRAFT_UPDATED',
          resourceType: 'Tender',
          resourceId: tenderId,
          requestId,
          metadataJson: { summary: `Updated draft ${existing.referenceCode}` },
        },
        tx,
      );
    });

    return this.getTenderById(tenderId, principal, requestId);
  }

  async publish(principal: AuthenticatedPrincipal, tenderId: string, requestId: string) {
    const orgId = principal.activeOrgId!;

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; buyer_org_id: string; status: TenderStatus }>
      >`
        SELECT id, buyer_org_id, status::text
        FROM tenders
        WHERE id = ${tenderId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row || row.buyer_org_id !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
      }
      if (row.status !== 'DRAFT') {
        throw new ConflictException({
          errorCode: 'TENDER_NOT_DRAFT',
          message: `Tender cannot be published from status ${row.status}.`,
        });
      }

      // Authoritative PostgreSQL timestamp evaluated strictly AFTER lock acquisition
      const authoritativeNowUtc = await this.txService.getAuthoritativeUtc(tx);

      const tender = await tx.tender.findUniqueOrThrow({
        where: { id: tenderId },
        include: {
          versions: {
            where: { versionNumber: 0 },
            include: { requirements: true, criteria: true, documents: true },
          },
        },
      });
      const draftVer = tender.versions[0];
      if (
        !draftVer ||
        draftVer.title.trim().length < 5 ||
        draftVer.scopeSummary.trim().length < 10
      ) {
        throw new UnprocessableEntityException({
          errorCode: 'INCOMPLETE_TENDER_SPEC',
          message: 'Tender title and scope summary are required prior to publication.',
        });
      }

      this.assertDeadlineOrdering(
        tender.clarificationDeadline,
        tender.submissionDeadline,
        tender.openingScheduledAt,
      );
      if (tender.clarificationDeadline.getTime() <= authoritativeNowUtc.getTime()) {
        throw new UnprocessableEntityException({
          errorCode: 'DEADLINE_IN_PAST',
          message: 'Clarification deadline must be strictly in the future at publication time.',
        });
      }

      if (draftVer.requirements.some((r) => r.confirmationStatus === 'DRAFT_AI')) {
        throw new UnprocessableEntityException({
          errorCode: 'UNCONFIRMED_AI_REQUIREMENTS',
          message: 'All AI-extracted requirements must be human-reviewed prior to publication.',
        });
      }

      if (draftVer.criteria.length === 0) {
        throw new UnprocessableEntityException({
          errorCode: 'MISSING_EVALUATION_CRITERIA',
          message: 'At least one evaluation criterion is required before publication.',
        });
      }

      const weightMicroPct = draftVer.criteria.reduce((sum, c) => {
        const val = Number(c.weight.toString());
        if (!Number.isFinite(val) || val <= 0 || Number(c.maxScore.toString()) <= 0) {
          throw new UnprocessableEntityException({
            errorCode: 'INVALID_CRITERIA_WEIGHTS',
            message: 'Every criterion must have positive weight and maxScore.',
          });
        }
        return sum + Math.round(val * 10_000);
      }, 0);
      if (weightMicroPct !== 1_000_000) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_CRITERIA_WEIGHTS',
          message: 'Evaluation criteria weights must sum to exactly 100.0000%.',
        });
      }

      if (draftVer.documents.length === 0) {
        throw new UnprocessableEntityException({
          errorCode: 'MISSING_PUBLIC_DOCUMENTS',
          message: 'At least one clean scanned (AVAILABLE) PUBLIC_TENDER document is required.',
        });
      }
      const files = await this.validateDocumentOwnership(
        tx,
        orgId,
        draftVer.documents.map((d) => d.storedFileId),
        true,
      );

      const snapshotHash = createHash('sha256')
        .update(
          JSON.stringify({
            title: draftVer.title,
            scopeSummary: draftVer.scopeSummary,
            clarificationDeadline: draftVer.clarificationDeadline.toISOString(),
            submissionDeadline: draftVer.submissionDeadline.toISOString(),
            openingScheduledAt: draftVer.openingScheduledAt.toISOString(),
            requirements: draftVer.requirements.map((r) => [r.code, r.title, r.mandatory]),
            criteria: draftVer.criteria.map((c) => [
              c.code,
              c.weight.toString(),
              c.maxScore.toString(),
            ]),
            files: files.map((f) => [f.id, f.sha256Checksum, f.s3VersionId]),
          }),
        )
        .digest('hex');

      // Snapshot immutable TenderVersion v1
      const v1 = await tx.tenderVersion.create({
        data: {
          tenderId: tender.id,
          versionNumber: 1,
          title: draftVer.title,
          scopeSummary: draftVer.scopeSummary,
          clarificationDeadline: draftVer.clarificationDeadline,
          submissionDeadline: draftVer.submissionDeadline,
          openingScheduledAt: draftVer.openingScheduledAt,
          technicalWeight: draftVer.technicalWeight,
          financialWeight: draftVer.financialWeight,
          snapshotHash,
          publishedByUserId: principal.userId,
        },
      });

      if (draftVer.requirements.length > 0) {
        await tx.tenderRequirement.createMany({
          data: draftVer.requirements.map((r) => ({
            tenderVersionId: v1.id,
            code: r.code,
            category: r.category,
            title: r.title,
            mandatory: r.mandatory,
            thresholdText: r.thresholdText,
            requiredEvidence: r.requiredEvidence,
            confirmationStatus: r.confirmationStatus,
            sourceAiJobId: r.sourceAiJobId,
          })),
        });
      }

      await tx.evaluationCriteria.createMany({
        data: draftVer.criteria.map((c) => ({
          tenderVersionId: v1.id,
          code: c.code,
          category: c.category,
          title: c.title,
          weight: c.weight,
          maxScore: c.maxScore,
          displayOrder: c.displayOrder,
        })),
      });

      await tx.tenderDocument.createMany({
        data: draftVer.documents.map((d) => ({
          tenderVersionId: v1.id,
          storedFileId: d.storedFileId,
          docRole: d.docRole,
          displayOrder: d.displayOrder,
          isPublic: d.isPublic,
        })),
      });

      await tx.tender.update({
        where: { id: tender.id },
        data: {
          status: 'PUBLISHED',
          currentVersion: 1,
          publishedAt: authoritativeNowUtc,
        },
      });

      await this.outboxService.enqueue(tx, {
        organizationId: orgId,
        topic: 'tender.published',
        payloadJson: {
          tenderId: tender.id,
          referenceCode: tender.referenceCode,
          title: tender.title,
          versionNumber: 1,
        },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
          organizationId: orgId,
          action: 'TENDER_PUBLISHED',
          resourceType: 'Tender',
          resourceId: tender.id,
          requestId,
          metadataJson: {
            referenceCode: tender.referenceCode,
            versionNumber: 1,
            snapshotHash,
            summary: `Published tender ${tender.referenceCode} v1 to Public Catalog.`,
          },
        },
        tx,
      );
    });

    return this.getTenderById(tenderId, principal, requestId);
  }

  async amend(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    dto: AmendTenderDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    const amendmentId = await this.txService.withTenantTransaction(orgId, async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; buyer_org_id: string; status: TenderStatus }>
      >`
        SELECT id, buyer_org_id, status::text
        FROM tenders
        WHERE id = ${tenderId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row || row.buyer_org_id !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
      }
      if (row.status !== 'PUBLISHED') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: 'Amendments may only be issued while Tender is PUBLISHED.',
        });
      }

      // Evaluate authoritative UTC timestamp strictly AFTER acquiring tenders row lock
      const authoritativeNowUtc = await this.txService.getAuthoritativeUtc(tx);

      const tender = await tx.tender.findUniqueOrThrow({
        where: { id: tenderId },
        include: {
          buyerOrg: true,
          versions: {
            include: { requirements: true, criteria: true, documents: true },
            orderBy: { versionNumber: 'desc' },
          },
        },
      });

      if (authoritativeNowUtc.getTime() >= tender.submissionDeadline.getTime()) {
        throw new ConflictException({
          errorCode: 'DEADLINE_PASSED',
          message: 'Cannot amend tender once the authoritative submission deadline has passed.',
        });
      }

      if (tender.currentVersion !== dto.expectedVersion) {
        throw new ConflictException({
          errorCode: 'STALE_TENDER_VERSION',
          message: `Concurrent edit detected: expected v${dto.expectedVersion}, actual v${tender.currentVersion}.`,
        });
      }

      const currentVer = tender.versions.find((v) => v.versionNumber === tender.currentVersion);
      if (!currentVer) {
        throw new ConflictException({
          errorCode: 'VERSION_NOT_FOUND',
          message: 'Current published tender version record missing.',
        });
      }

      const newSub = new Date(dto.submissionDeadlineUtc);
      const newOpen = new Date(dto.openingScheduledUtc);
      this.assertDeadlineOrdering(tender.clarificationDeadline, newSub, newOpen);
      if (newSub.getTime() <= authoritativeNowUtc.getTime()) {
        throw new UnprocessableEntityException({
          errorCode: 'DEADLINE_IN_PAST',
          message: 'Amended submission deadline must remain in the future.',
        });
      }

      // PRD §6.2 & BD-04 Assumption: if SUBSTANTIVE within extensionHours of submissionDeadline,
      // require newSubmission >= max(oldDeadline, amendmentTime + extensionHours).
      const extHours = tender.buyerOrg.amendmentExtensionHours;
      const extMs = extHours * 3_600_000;
      const remainingMs = tender.submissionDeadline.getTime() - authoritativeNowUtc.getTime();
      let extensionApplied = false;
      let mandatoryRuleTriggered = false;

      if (dto.amendmentType === 'SUBSTANTIVE' && remainingMs < extMs) {
        const minRequiredMs = Math.max(
          tender.submissionDeadline.getTime(),
          authoritativeNowUtc.getTime() + extMs,
        );
        if (newSub.getTime() < minRequiredMs) {
          throw new UnprocessableEntityException({
            errorCode: 'EXTENSION_REQUIRED_72H',
            message: `Substantive amendment within ${extHours}h of closing requires extending submission deadline to at least ${new Date(minRequiredMs).toISOString()}.`,
          });
        }
        extensionApplied = true;
        mandatoryRuleTriggered = true;
      } else if (newSub.getTime() > tender.submissionDeadline.getTime()) {
        extensionApplied = true;
      }

      const nextDocIds =
        dto.amendmentType === 'SUBSTANTIVE' && dto.documentIds
          ? Array.from(new Set(dto.documentIds))
          : currentVer.documents.map((d) => d.storedFileId);
      if (nextDocIds.length === 0) {
        throw new UnprocessableEntityException({
          errorCode: 'MISSING_PUBLIC_DOCUMENTS',
          message: 'Amendments must preserve at least one clean AVAILABLE tender document.',
        });
      }
      const validFiles = await this.validateDocumentOwnership(tx, orgId, nextDocIds, true);

      const nextScope =
        dto.amendmentType === 'SUBSTANTIVE' && dto.scopeSummary
          ? dto.scopeSummary.trim()
          : currentVer.scopeSummary;
      const nextVerNum = tender.currentVersion + 1;

      const snapshotHash = createHash('sha256')
        .update(
          JSON.stringify({
            versionNumber: nextVerNum,
            scopeSummary: nextScope,
            submissionDeadline: newSub.toISOString(),
            openingScheduledAt: newOpen.toISOString(),
            files: validFiles.map((f) => [f.id, f.sha256Checksum, f.s3VersionId]),
          }),
        )
        .digest('hex');

      const nextVer = await tx.tenderVersion.create({
        data: {
          tenderId: tender.id,
          versionNumber: nextVerNum,
          title: currentVer.title,
          scopeSummary: nextScope,
          clarificationDeadline: currentVer.clarificationDeadline,
          submissionDeadline: newSub,
          openingScheduledAt: newOpen,
          technicalWeight: currentVer.technicalWeight,
          financialWeight: currentVer.financialWeight,
          snapshotHash,
          publishedByUserId: principal.userId,
        },
      });

      if (currentVer.requirements.length > 0) {
        await tx.tenderRequirement.createMany({
          data: currentVer.requirements.map((r) => ({
            tenderVersionId: nextVer.id,
            code: r.code,
            category: r.category,
            title: r.title,
            mandatory: r.mandatory,
            thresholdText: r.thresholdText,
            requiredEvidence: r.requiredEvidence,
            confirmationStatus: r.confirmationStatus,
            sourceAiJobId: r.sourceAiJobId,
          })),
        });
      }

      await tx.evaluationCriteria.createMany({
        data: currentVer.criteria.map((c) => ({
          tenderVersionId: nextVer.id,
          code: c.code,
          category: c.category,
          title: c.title,
          weight: c.weight,
          maxScore: c.maxScore,
          displayOrder: c.displayOrder,
        })),
      });

      if (nextDocIds.length > 0) {
        await tx.tenderDocument.createMany({
          data: nextDocIds.map((fid, idx) => ({
            tenderVersionId: nextVer.id,
            storedFileId: fid,
            docRole: idx === 0 ? 'MAIN_RFP' : 'ANNEXURE',
            displayOrder: idx,
            isPublic: true,
          })),
        });
      }

      const amendment = await tx.tenderAmendment.create({
        data: {
          tenderId: tender.id,
          fromVersionId: currentVer.id,
          toVersionId: nextVer.id,
          amendmentType: dto.amendmentType,
          summary: dto.summary.trim(),
          reason: dto.reason.trim(),
          oldSubmissionDeadline: tender.submissionDeadline,
          newSubmissionDeadline: newSub,
          extensionApplied,
          amendedByUserId: principal.userId,
        },
      });

      await tx.tender.update({
        where: { id: tender.id },
        data: {
          currentVersion: nextVerNum,
          submissionDeadline: newSub,
          openingScheduledAt: newOpen,
        },
      });

      await this.outboxService.enqueue(tx, {
        organizationId: orgId,
        topic: 'tender.amended',
        payloadJson: {
          tenderId: tender.id,
          referenceCode: tender.referenceCode,
          versionNumber: nextVerNum,
          summary: dto.summary.trim(),
          extensionApplied,
          mandatoryRuleTriggered,
          extensionHours: extHours,
        },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
          organizationId: orgId,
          action: 'TENDER_AMENDED',
          resourceType: 'Tender',
          resourceId: tender.id,
          requestId,
          metadataJson: {
            fromVersion: tender.currentVersion,
            toVersion: nextVerNum,
            extensionApplied,
            summary: `Issued Amendment v${nextVerNum} for ${tender.referenceCode}: ${dto.summary.trim()}`,
          },
        },
        tx,
      );

      return amendment.id;
    });

    const updatedTender = await this.getTenderById(tenderId, principal, requestId);
    const amendment = updatedTender.amendments.find((a) => a.id === amendmentId)!;
    return { tender: updatedTender, amendment };
  }

  async closeSubmissions(principal: AuthenticatedPrincipal, tenderId: string, requestId: string) {
    const orgId = principal.activeOrgId!;

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          buyer_org_id: string;
          status: TenderStatus;
          submission_deadline_utc: Date;
        }>
      >`
        SELECT id, buyer_org_id, status::text, submission_deadline_utc
        FROM tenders
        WHERE id = ${tenderId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row || row.buyer_org_id !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
      }
      if (row.status !== 'PUBLISHED') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Cannot close submissions from status ${row.status}.`,
        });
      }

      const authoritativeNowUtc = await this.txService.getAuthoritativeUtc(tx);
      if (authoritativeNowUtc.getTime() < row.submission_deadline_utc.getTime()) {
        throw new ConflictException({
          errorCode: 'BEFORE_DEADLINE',
          message: 'Cannot close submissions before the authoritative UTC deadline.',
        });
      }

      await tx.tender.update({
        where: { id: tenderId },
        data: { status: 'SUBMISSION_CLOSED' },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
          organizationId: orgId,
          action: 'TENDER_SUBMISSIONS_CLOSED',
          resourceType: 'Tender',
          resourceId: tenderId,
          requestId,
          metadataJson: { summary: `Closed submissions cleanly at authoritative UTC deadline.` },
        },
        tx,
      );
    });

    return this.getTenderById(tenderId, principal, requestId);
  }

  async cancel(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    dto: CancelTenderDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          buyer_org_id: string;
          status: TenderStatus;
          reference_code: string;
          published_at_utc: Date | null;
        }>
      >`
        SELECT id, buyer_org_id, status::text, reference_code, published_at_utc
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
          message: `Cannot cancel tender in terminal status ${row.status}.`,
        });
      }

      const wasPublished = row.status !== 'DRAFT' && row.published_at_utc !== null;

      await tx.tender.update({
        where: { id: tenderId },
        data: { status: 'CANCELLED', cancellationReason: dto.reason.trim() },
      });

      if (wasPublished) {
        await this.outboxService.enqueue(tx, {
          organizationId: orgId,
          topic: 'tender.cancelled',
          payloadJson: {
            tenderId,
            referenceCode: row.reference_code,
            reason: dto.reason.trim(),
          },
        });
      }

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
          organizationId: orgId,
          action: 'TENDER_CANCELLED',
          resourceType: 'Tender',
          resourceId: tenderId,
          requestId,
          metadataJson: {
            reason: dto.reason.trim(),
            summary: `Cancelled tender ${row.reference_code}: ${dto.reason.trim()}`,
          },
        },
        tx,
      );
    });

    return this.getTenderById(tenderId, principal, requestId);
  }

  /**
   * Batch lookup of serialized tenders for vendor/workspace views without duplicating serialization logic.
   */
  async getSerializedTendersByIds(tenderIds: string[], principal: AuthenticatedPrincipal) {
    if (tenderIds.length === 0) return [];
    const tenders = await this.prisma.tender.findMany({
      where: {
        id: { in: tenderIds },
        deletedAt: null,
        status: { not: 'DRAFT' },
      },
      include: {
        buyerOrg: { select: { id: true, name: true } },
        versions: {
          include: {
            requirements: true,
            criteria: { orderBy: { displayOrder: 'asc' } },
            documents: { orderBy: { displayOrder: 'asc' } },
          },
          orderBy: { versionNumber: 'desc' },
        },
        amendments: { orderBy: { createdAt: 'desc' } },
        clarifications: {
          include: { answer: true },
          orderBy: { submittedAt: 'asc' },
        },
      },
    });
    return tenders.map((t) => this.serializeTender(t, { principal }));
  }

  /**
   * Scheduled idempotent transition: PUBLISHED -> SUBMISSION_CLOSED using
   * PostgreSQL row locks + post-lock clock_timestamp(). Coordinated with active
   * proposal submissions & amendments on the `tenders` row lock.
   */
  async closeExpiredTendersBatch(limit = 20): Promise<number> {
    const candidateRows = await this.prisma.$queryRaw<Array<{ id: string; buyer_org_id: string }>>`
      SELECT id, buyer_org_id
      FROM tenders
      WHERE status = 'PUBLISHED'
        AND deleted_at IS NULL
        AND submission_deadline_utc <= clock_timestamp()
      ORDER BY submission_deadline_utc ASC
      LIMIT ${limit}
    `;

    let closedCount = 0;
    for (const candidate of candidateRows) {
      const closed = await this.txService.withTenantTransaction(
        candidate.buyer_org_id,
        async (tx) => {
          const locked = await tx.$queryRaw<
            Array<{
              id: string;
              buyer_org_id: string;
              status: TenderStatus;
              reference_code: string;
              submission_deadline_utc: Date;
              created_by_user_id: string;
            }>
          >`
          SELECT
            id,
            buyer_org_id,
            status::text,
            reference_code,
            submission_deadline_utc,
            created_by_user_id
          FROM tenders
          WHERE id = ${candidate.id}::uuid AND deleted_at IS NULL
          FOR UPDATE SKIP LOCKED
        `;
          const row = locked[0];
          if (!row || row.status !== 'PUBLISHED') {
            return false;
          }
          const authoritativeNowUtc = await this.txService.getAuthoritativeUtc(tx);
          if (authoritativeNowUtc.getTime() < row.submission_deadline_utc.getTime()) {
            // Concurrent amendment may have extended submission_deadline_utc past clock_timestamp()
            return false;
          }

          await tx.tender.update({
            where: { id: row.id },
            data: { status: 'SUBMISSION_CLOSED' },
          });

          await this.outboxService.enqueue(tx, {
            organizationId: row.buyer_org_id,
            topic: 'tender.submission_closed',
            payloadJson: {
              tenderId: row.id,
              buyerOrgId: row.buyer_org_id,
              referenceCode: row.reference_code,
              closedAtUtc: authoritativeNowUtc.toISOString(),
            },
          });

          await this.auditService.append(
            {
              actorUserId: row.created_by_user_id,
              actorRole: 'PROCUREMENT_OFFICER',
              organizationId: row.buyer_org_id,
              action: 'TENDER_SUBMISSIONS_CLOSED',
              resourceType: 'Tender',
              resourceId: row.id,
              requestId: `scheduler-${randomUUID()}`,
              metadataJson: {
                trigger: 'SCHEDULED_DEADLINE_AUTOMATION',
                closedAtUtc: authoritativeNowUtc.toISOString(),
                summary: `Automatically closed ${row.reference_code} at authoritative UTC deadline.`,
              },
            },
            tx,
          );
          return true;
        },
      );
      if (closed) closedCount += 1;
    }

    return closedCount;
  }
}
