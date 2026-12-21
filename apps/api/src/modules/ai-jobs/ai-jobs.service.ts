import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiJobType, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TransactionService } from '../../infrastructure/transactions/transaction.service';
import { AuditService } from '../audit/audit.service';
import { RequestAiJobDto, ReviewAiJobDto } from './ai-jobs.dto';

const PROMPT_VERSION_BY_TYPE: Record<AiJobType, string> = {
  TENDER_SUMMARY: 'summary-v1',
  ELIGIBILITY_EXTRACTION: 'eligibility-v1',
  PROPOSAL_COMPARISON: 'comparison-v1',
};

const aiJobInclude = {
  tender: {
    select: { id: true, referenceCode: true, buyerOrgId: true, status: true, envelopeMode: true },
  },
  result: {
    include: {
      evidences: true,
    },
  },
} satisfies Prisma.AiJobInclude;

type AiJobWithRelations = Prisma.AiJobGetPayload<{ include: typeof aiJobInclude }>;

@Injectable()
export class AiJobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly txService: TransactionService,
    private readonly auditService: AuditService,
    private readonly configService: ConfigService,
  ) {}

  private isUniqueConstraintError(err: unknown): boolean {
    return (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code?: unknown }).code === 'P2002'
    );
  }

  private async serializeJob(job: AiJobWithRelations, options?: { allowCover2Evidence?: boolean }) {
    const [org, tenderVer] = await Promise.all([
      this.prisma.organization.findUnique({
        where: { id: job.organizationId },
        select: { name: true },
      }),
      this.prisma.tenderVersion.findUnique({
        where: { id: job.tenderVersionId },
        select: { versionNumber: true },
      }),
    ]);

    let reviewerName: string | undefined;
    if (job.result?.reviewedByUserId) {
      const reviewer = await this.prisma.user.findUnique({
        where: { id: job.result.reviewedByUserId },
        select: { fullName: true },
      });
      reviewerName = reviewer?.fullName;
    }

    let resultPayload: Record<string, unknown> | undefined;
    if (job.result) {
      const rawStruct = (job.result.structuredPayload ?? {}) as Record<string, unknown>;
      const rawEvidences = job.result.evidences;

      // Defensive Cover 2 exclusion: strip any Cover 2 evidence if financial opening gate is closed
      let filteredEvidences = rawEvidences;
      if (job.jobType === 'PROPOSAL_COMPARISON' && options?.allowCover2Evidence === false) {
        const fileIds = rawEvidences
          .map((e) => e.storedFileId)
          .filter((x): x is string => Boolean(x));
        if (fileIds.length > 0) {
          const cover2Files = await this.prisma.storedFile.findMany({
            where: { id: { in: fileIds }, visibilityScope: 'PROPOSAL_COVER_2' },
            select: { id: true },
          });
          const cover2Set = new Set(cover2Files.map((f) => f.id));
          filteredEvidences = rawEvidences.filter(
            (e) => !e.storedFileId || !cover2Set.has(e.storedFileId),
          );
        }
      }

      const fileIds = Array.from(
        new Set(
          filteredEvidences.map((e) => e.storedFileId).filter((x): x is string => Boolean(x)),
        ),
      );
      const files =
        fileIds.length > 0
          ? await this.prisma.storedFile.findMany({
              where: { id: { in: fileIds } },
              select: { id: true, originalFilename: true },
            })
          : [];
      const filenameById = new Map(files.map((f) => [f.id, f.originalFilename]));

      const serializedEvidences = filteredEvidences.map((e) => ({
        id: e.id,
        storedFileId: e.storedFileId ?? '',
        fileName: e.storedFileId
          ? (filenameById.get(e.storedFileId) ?? 'document.pdf')
          : 'document.pdf',
        documentVersion: e.documentVersion ?? 1,
        pageNumber: e.pageNumber ?? 1,
        sectionHeading: e.sectionHeading ?? 'Section',
        excerptText: e.excerptText ?? '',
        evidenceStatus: e.evidenceStatus as 'FOUND' | 'PARTIAL' | 'MISSING_EVIDENCE' | 'CONFLICT',
      }));

      resultPayload = {
        id: job.result.id,
        reviewStatus: job.result.reviewStatus,
        ...(reviewerName ? { reviewedByName: reviewerName } : {}),
        ...(job.result.reviewNotes ? { reviewNotes: job.result.reviewNotes } : {}),
        ...(job.result.reviewedAt ? { reviewedAt: job.result.reviewedAt.toISOString() } : {}),
        ...(rawStruct.summaryPayload ? { summaryPayload: rawStruct.summaryPayload } : {}),
        ...(rawStruct.extractedRequirements
          ? { extractedRequirements: rawStruct.extractedRequirements }
          : {}),
        ...(rawStruct.comparisonRows ? { comparisonRows: rawStruct.comparisonRows } : {}),
        evidences: serializedEvidences,
      };
    }

    return {
      id: job.id,
      organizationId: job.organizationId,
      organizationName: org?.name ?? 'Organization',
      tenderId: job.tenderId,
      tenderReference: job.tender.referenceCode,
      tenderVersionNumber: tenderVer?.versionNumber ?? 0,
      jobType: job.jobType,
      status: job.status,
      modelName: job.modelName,
      promptVersion: job.promptVersion,
      tokenInput: job.tokenInput ?? 0,
      tokenOutput: job.tokenOutput ?? 0,
      estimatedCostUsd: job.estimatedCostUsd ? job.estimatedCostUsd.toString() : '0.000000',
      ...(job.errorCode ? { errorCode: job.errorCode } : {}),
      ...(job.errorMessage ? { errorMessage: job.errorMessage } : {}),
      createdAt: job.createdAt.toISOString(),
      ...(job.completedAt ? { completedAt: job.completedAt.toISOString() } : {}),
      ...(resultPayload ? { result: resultPayload } : {}),
    };
  }

  private async checkCover2Opened(tenderId: string, envelopeMode: string): Promise<boolean> {
    if (envelopeMode === 'SINGLE') {
      const comb = await this.prisma.envelopeOpeningEvent.findUnique({
        where: { tenderId_envelopeType: { tenderId, envelopeType: 'COMBINED' } },
      });
      return Boolean(comb);
    }
    const c2 = await this.prisma.envelopeOpeningEvent.findUnique({
      where: { tenderId_envelopeType: { tenderId, envelopeType: 'COVER_2_FINANCIAL' } },
    });
    return Boolean(c2);
  }

  async listJobsForTender(
    principal: AuthenticatedPrincipal | undefined,
    tenderId: string,
    requestId: string,
  ) {
    if (principal?.activeRole === 'PLATFORM_ADMIN') {
      await this.auditService.append({
        actorUserId: principal.userId,
        actorRole: 'PLATFORM_ADMIN',
        organizationId: null,
        action: 'PLATFORM_ADMIN_BLINDNESS_BLOCKED',
        resourceType: 'Security',
        resourceId: `/api/v1/tenders/${tenderId}/ai-jobs`,
        requestId,
        metadataJson: { reason: 'Platform Admin blocked from viewing tender AI job results.' },
      });
      throw new ForbiddenException({
        errorCode: 'PLATFORM_ADMIN_BLINDNESS',
        message: 'Platform Administrators cannot access private tender AI results.',
      });
    }

    const tender = await this.prisma.tender.findFirst({
      where: { id: tenderId, deletedAt: null },
      select: { id: true, buyerOrgId: true, status: true, envelopeMode: true },
    });
    if (!tender) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
    }

    const isOwningBuyer = Boolean(
      principal?.activeOrgId === tender.buyerOrgId && principal.activeOrgType === 'BUYER',
    );
    if (tender.status === 'DRAFT' && !isOwningBuyer) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
    }

    const jobs = await this.prisma.aiJob.findMany({
      where: { tenderId },
      include: aiJobInclude,
      orderBy: { createdAt: 'desc' },
    });

    let evaluatorAssigned = false;
    let evaluatorCleared = false;
    if (isOwningBuyer && principal?.activeRole === 'EVALUATOR') {
      const assign = await this.prisma.evaluatorAssignment.findFirst({
        where: {
          tenderId,
          membership: {
            userId: principal.userId,
            organizationId: tender.buyerOrgId,
            status: 'ACTIVE',
          },
        },
        select: { status: true },
      });
      evaluatorAssigned = Boolean(assign && assign.status !== 'RECUSED');
      evaluatorCleared = assign?.status === 'COI_CLEARED';
    }
    if (tender.status === 'DRAFT' && principal?.activeRole === 'EVALUATOR' && !evaluatorAssigned) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
    }

    const cover2Opened = await this.checkCover2Opened(tenderId, tender.envelopeMode);

    const visible: AiJobWithRelations[] = [];
    for (const j of jobs) {
      if (j.jobType === 'TENDER_SUMMARY') {
        if (
          tender.status !== 'DRAFT' &&
          j.status === 'COMPLETED' &&
          j.result?.reviewStatus === 'APPROVED'
        ) {
          visible.push(j);
          continue;
        }
        if (
          isOwningBuyer &&
          (['PROCUREMENT_OFFICER', 'ORG_ADMIN'].includes(principal?.activeRole ?? '') ||
            (principal?.activeRole === 'EVALUATOR' && evaluatorAssigned))
        ) {
          visible.push(j);
          continue;
        }
        if (principal?.activeOrgId && j.organizationId === principal.activeOrgId) {
          visible.push(j);
          continue;
        }
        continue;
      }

      if (!isOwningBuyer) continue;

      if (j.jobType === 'ELIGIBILITY_EXTRACTION') {
        if (['PROCUREMENT_OFFICER', 'ORG_ADMIN'].includes(principal?.activeRole ?? '')) {
          visible.push(j);
        }
        continue;
      }

      if (j.jobType === 'PROPOSAL_COMPARISON') {
        if (tender.status !== 'EVALUATION' && tender.status !== 'AWARDED') continue;
        if (
          principal?.activeRole === 'PROCUREMENT_OFFICER' ||
          principal?.activeRole === 'ORG_ADMIN'
        ) {
          visible.push(j);
        } else if (principal?.activeRole === 'EVALUATOR' && evaluatorCleared) {
          visible.push(j);
        }
      }
    }

    return Promise.all(
      visible.map((j) => this.serializeJob(j, { allowCover2Evidence: cover2Opened })),
    );
  }

  async requestJob(
    principal: AuthenticatedPrincipal,
    dto: RequestAiJobDto,
    headerIdempotencyKey: string | undefined,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;
    const dailyLimit = Number(this.configService.get<number>('AI_DAILY_ORG_LIMIT', 100));

    const executeRequest = () =>
      this.txService.withTenantTransaction(orgId, async (tx) => {
        const tender = await tx.tender.findFirst({
          where: { id: dto.tenderId, deletedAt: null },
          include: {
            versions: {
              orderBy: { versionNumber: 'desc' },
              include: {
                documents: {
                  include: { storedFile: { select: { id: true, status: true } } },
                  orderBy: { displayOrder: 'asc' },
                },
              },
            },
            openingEvents: true,
          },
        });
        if (!tender) {
          throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
        }

        const isOwningBuyer =
          principal.activeOrgType === 'BUYER' && principal.activeOrgId === tender.buyerOrgId;

        if (dto.tenderVersionId) {
          const match = tender.versions.find((v) => v.id === dto.tenderVersionId);
          if (!match) {
            throw new NotFoundException({
              errorCode: 'NOT_FOUND',
              message: 'Tender version not found.',
            });
          }
        }
        const targetVersion =
          (dto.tenderVersionId
            ? tender.versions.find((v) => v.id === dto.tenderVersionId)
            : dto.tenderVersionNumber !== undefined
              ? tender.versions.find((v) => v.versionNumber === dto.tenderVersionNumber)
              : tender.versions[0]) ?? null;

        if (!targetVersion) {
          throw new NotFoundException({
            errorCode: 'NOT_FOUND',
            message: 'Tender version not found.',
          });
        }

        // Authorization gates per jobType
        if (dto.jobType === 'TENDER_SUMMARY') {
          if (tender.status === 'DRAFT') {
            if (
              !isOwningBuyer ||
              !['PROCUREMENT_OFFICER', 'ORG_ADMIN'].includes(principal.activeRole ?? '')
            ) {
              throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
            }
          } else if (tender.status === 'CANCELLED') {
            throw new ConflictException({
              errorCode: 'INVALID_STATE_TRANSITION',
              message: 'Cannot queue AI summary on a cancelled tender.',
            });
          }
        } else if (dto.jobType === 'ELIGIBILITY_EXTRACTION') {
          if (!isOwningBuyer) {
            throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
          }
          if (principal.activeRole !== 'PROCUREMENT_OFFICER') {
            throw new ForbiddenException({
              errorCode: 'FORBIDDEN',
              message: 'Only the owning Buyer Procurement Officer may run Eligibility Extraction.',
            });
          }
          const availCount = targetVersion.documents.filter(
            (d) => d.storedFile.status === 'AVAILABLE',
          ).length;
          if (availCount === 0) {
            throw new UnprocessableEntityException({
              errorCode: 'DOCUMENT_NOT_AVAILABLE',
              message:
                'Attach at least one clean AVAILABLE tender document before running Eligibility Extraction.',
            });
          }
        } else if (dto.jobType === 'PROPOSAL_COMPARISON') {
          if (!isOwningBuyer) {
            throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
          }
          if (!['PROCUREMENT_OFFICER', 'EVALUATOR'].includes(principal.activeRole ?? '')) {
            throw new ForbiddenException({
              errorCode: 'AI_CONFIDENTIALITY_BLOCKED',
              message:
                'Only Buyer Procurement Officers or cleared Evaluators may request Proposal Comparison.',
            });
          }
          if (tender.status !== 'EVALUATION') {
            throw new ForbiddenException({
              errorCode: 'AI_CONFIDENTIALITY_BLOCKED',
              message: 'AI Proposal Comparison requires Tender status EVALUATION.',
            });
          }
          const openedTech =
            tender.envelopeMode === 'SINGLE'
              ? tender.openingEvents.some((e) => e.envelopeType === 'COMBINED')
              : tender.openingEvents.some((e) => e.envelopeType === 'COVER_1_TECHNICAL');
          if (!openedTech) {
            throw new ForbiddenException({
              errorCode: 'AI_CONFIDENTIALITY_BLOCKED',
              message: 'Bid opening must occur before running AI Proposal Comparison.',
            });
          }
          if (principal.activeRole === 'EVALUATOR') {
            const assign = await tx.evaluatorAssignment.findFirst({
              where: {
                tenderId: tender.id,
                membership: {
                  userId: principal.userId,
                  organizationId: tender.buyerOrgId,
                  status: 'ACTIVE',
                },
              },
            });
            if (!assign) {
              throw new ForbiddenException({
                errorCode: 'NOT_ASSIGNED',
                message: 'You are not assigned to evaluate this tender.',
              });
            }
            if (assign.status !== 'COI_CLEARED') {
              throw new ForbiddenException({
                errorCode: 'COI_REQUIRED',
                message:
                  'Submit Conflict of Interest No-Conflict clearance before requesting AI Comparison.',
              });
            }
          }
        }

        const promptVersion = PROMPT_VERSION_BY_TYPE[dto.jobType];
        const modelName = this.configService.get<string>('OPENAI_MODEL', 'gpt-4o-2024-08-06');

        const rawIdem = (headerIdempotencyKey ?? dto.idempotencyKey ?? '').trim();
        const sortedDocIds = targetVersion.documents.map((d) => d.storedFileId).sort();
        const idempotencyKey =
          rawIdem.length >= 8
            ? rawIdem.slice(0, 128)
            : createHash('sha256')
                .update(
                  JSON.stringify({
                    orgId,
                    jobType: dto.jobType,
                    tenderVersionId: targetVersion.id,
                    promptVersion,
                    sortedDocIds,
                  }),
                )
                .digest('hex');

        const existingReusable = await tx.aiJob.findFirst({
          where: {
            idempotencyKey,
            status: { in: ['QUEUED', 'PROCESSING', 'NEEDS_REVIEW', 'COMPLETED'] },
          },
          select: { id: true, organizationId: true, tenderId: true },
        });
        if (existingReusable) {
          if (
            existingReusable.organizationId !== orgId ||
            existingReusable.tenderId !== tender.id
          ) {
            throw new ConflictException({
              errorCode: 'IDEMPOTENCY_KEY_CONFLICT',
              message: 'Idempotency-Key belongs to another tender or organization.',
            });
          }
          return existingReusable.id;
        }

        // Lock organization row before counting & inserting to prevent concurrent quota races,
        // and evaluate quota only AFTER confirming this request creates a new job (retries stay allowed).
        await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${orgId}::uuid FOR UPDATE`;
        const todayCountRows = await tx.$queryRaw<Array<{ cnt: bigint }>>`
          SELECT COUNT(*)::bigint AS cnt
          FROM ai_jobs
          WHERE organization_id = ${orgId}::uuid
            AND created_at >= date_trunc('day', clock_timestamp() AT TIME ZONE 'UTC')
        `;
        const todayCount = Number(todayCountRows[0]?.cnt ?? 0);
        if (todayCount >= dailyLimit) {
          throw new HttpException(
            {
              errorCode: 'AI_DAILY_QUOTA_EXCEEDED',
              message: `Daily organization AI quota (${dailyLimit} jobs/day) reached.`,
            },
            HttpStatus.TOO_MANY_REQUESTS,
          );
        }

        const created = await tx.aiJob.create({
          data: {
            organizationId: orgId,
            tenderId: tender.id,
            tenderVersionId: targetVersion.id,
            requestedByUserId: principal.userId,
            jobType: dto.jobType,
            status: 'QUEUED',
            promptVersion,
            modelName,
            idempotencyKey,
          },
        });

        await this.auditService.append(
          {
            actorUserId: principal.userId,
            actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
            organizationId: orgId,
            action: 'AI_JOB_QUEUED',
            resourceType: 'AiJob',
            resourceId: created.id,
            requestId,
            metadataJson: {
              tenderId: tender.id,
              referenceCode: tender.referenceCode,
              jobType: dto.jobType,
              promptVersion,
              modelName,
              summary: `Queued ${dto.jobType} for ${tender.referenceCode}.`,
            },
          },
          tx,
        );

        return created.id;
      });

    let jobId: string;
    try {
      jobId = await executeRequest();
    } catch (err) {
      if (this.isUniqueConstraintError(err)) {
        // Concurrent request won the unique idempotency insert and aborted the outer tx; retry once cleanly.
        jobId = await executeRequest();
      } else {
        throw err;
      }
    }

    const loaded = await this.prisma.aiJob.findUniqueOrThrow({
      where: { id: jobId },
      include: aiJobInclude,
    });
    const cover2Opened = await this.checkCover2Opened(loaded.tenderId, loaded.tender.envelopeMode);
    return this.serializeJob(loaded, { allowCover2Evidence: cover2Opened });
  }

  async getJob(principal: AuthenticatedPrincipal, jobId: string) {
    const job = await this.prisma.aiJob.findUnique({
      where: { id: jobId },
      include: aiJobInclude,
    });
    if (!job) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'AI job not found.' });
    }

    const isOwningBuyer =
      principal.activeOrgType === 'BUYER' && principal.activeOrgId === job.tender.buyerOrgId;

    if (job.jobType === 'TENDER_SUMMARY') {
      const isPublicApproved =
        job.tender.status !== 'DRAFT' &&
        job.status === 'COMPLETED' &&
        job.result?.reviewStatus === 'APPROVED';
      const isRequesterOrg = principal.activeOrgId === job.organizationId;
      let evaluatorAllowed = true;
      if (isOwningBuyer && principal.activeRole === 'EVALUATOR') {
        const assign = await this.prisma.evaluatorAssignment.findFirst({
          where: {
            tenderId: job.tenderId,
            membership: {
              userId: principal.userId,
              organizationId: job.tender.buyerOrgId,
              status: 'ACTIVE',
            },
            status: { not: 'RECUSED' },
          },
          select: { id: true },
        });
        evaluatorAllowed = Boolean(assign);
      }
      if (!isPublicApproved && (!isOwningBuyer || !evaluatorAllowed) && !isRequesterOrg) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'AI job not found.' });
      }
    } else if (job.jobType === 'ELIGIBILITY_EXTRACTION') {
      if (
        !isOwningBuyer ||
        !['PROCUREMENT_OFFICER', 'ORG_ADMIN'].includes(principal.activeRole ?? '')
      ) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'AI job not found.' });
      }
    } else if (job.jobType === 'PROPOSAL_COMPARISON') {
      if (!isOwningBuyer) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'AI job not found.' });
      }
      if (job.tender.status !== 'EVALUATION' && job.tender.status !== 'AWARDED') {
        throw new ForbiddenException({
          errorCode: 'AI_CONFIDENTIALITY_BLOCKED',
          message: 'Proposal comparison results are restricted outside EVALUATION/AWARDED.',
        });
      }
      if (principal.activeRole === 'EVALUATOR') {
        const assign = await this.prisma.evaluatorAssignment.findFirst({
          where: {
            tenderId: job.tenderId,
            membership: {
              userId: principal.userId,
              organizationId: job.tender.buyerOrgId,
              status: 'ACTIVE',
            },
          },
        });
        if (!assign || assign.status !== 'COI_CLEARED') {
          throw new ForbiddenException({
            errorCode: 'COI_REQUIRED',
            message: 'Conflict of Interest clearance required to view AI Comparison.',
          });
        }
      } else if (!['PROCUREMENT_OFFICER', 'ORG_ADMIN'].includes(principal.activeRole ?? '')) {
        throw new ForbiddenException({ errorCode: 'FORBIDDEN', message: 'Unauthorized.' });
      }
    }

    const cover2Opened = await this.checkCover2Opened(job.tenderId, job.tender.envelopeMode);
    return this.serializeJob(job, { allowCover2Evidence: cover2Opened });
  }

  async reviewJob(
    principal: AuthenticatedPrincipal,
    jobId: string,
    dto: ReviewAiJobDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; status: string; tender_id: string; job_type: AiJobType }>
      >`
        SELECT id, status::text, tender_id, job_type::text
        FROM ai_jobs
        WHERE id = ${jobId}::uuid
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'AI job not found.' });
      }

      const tender = await tx.tender.findUniqueOrThrow({
        where: { id: row.tender_id },
        select: { id: true, buyerOrgId: true, referenceCode: true },
      });
      if (principal.activeOrgType !== 'BUYER' || tender.buyerOrgId !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'AI job not found.' });
      }

      if (row.job_type === 'PROPOSAL_COMPARISON') {
        if (principal.activeRole === 'EVALUATOR') {
          const assign = await tx.evaluatorAssignment.findFirst({
            where: {
              tenderId: tender.id,
              membership: {
                userId: principal.userId,
                organizationId: orgId,
                status: 'ACTIVE',
              },
            },
          });
          if (!assign || assign.status !== 'COI_CLEARED') {
            throw new ForbiddenException({
              errorCode: 'COI_REQUIRED',
              message: 'COI clearance required to review AI comparison findings.',
            });
          }
        } else if (principal.activeRole !== 'PROCUREMENT_OFFICER') {
          throw new ForbiddenException({ errorCode: 'FORBIDDEN', message: 'Unauthorized.' });
        }
      } else if (principal.activeRole !== 'PROCUREMENT_OFFICER') {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN',
          message: 'Only owning Buyer Procurement Officer may approve/override this AI output.',
        });
      }

      if (row.status !== 'NEEDS_REVIEW' && row.status !== 'COMPLETED') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Cannot review AI job in status ${row.status}.`,
        });
      }

      const existingRes = await tx.aiResult.findUnique({ where: { aiJobId: jobId } });
      if (!existingRes) {
        throw new ConflictException({
          errorCode: 'RESULT_NOT_READY',
          message: 'AI output has not been persisted yet.',
        });
      }

      const nowUtc = await this.txService.getAuthoritativeUtc(tx);
      await tx.aiResult.update({
        where: { aiJobId: jobId },
        data: {
          reviewStatus: dto.reviewStatus,
          reviewedByUserId: principal.userId,
          reviewNotes: dto.reviewNotes?.trim() || null,
          reviewedAt: nowUtc,
        },
      });

      await tx.aiJob.update({
        where: { id: jobId },
        data: {
          status: 'COMPLETED',
          completedAt: nowUtc,
        },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
          organizationId: orgId,
          action: dto.reviewStatus === 'APPROVED' ? 'AI_RESULT_APPROVED' : 'AI_RESULT_OVERRIDDEN',
          resourceType: 'AiJob',
          resourceId: jobId,
          requestId,
          metadataJson: {
            tenderId: tender.id,
            referenceCode: tender.referenceCode,
            jobType: row.job_type,
            reviewStatus: dto.reviewStatus,
            reviewNotes: dto.reviewNotes?.trim() ?? null,
            summary: `Marked AI ${row.job_type} on ${tender.referenceCode} as ${dto.reviewStatus}.`,
          },
        },
        tx,
      );
    });

    return this.getJob(principal, jobId);
  }
}
