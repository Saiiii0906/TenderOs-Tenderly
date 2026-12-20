import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { TenderStatus } from '@prisma/client';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { TrimString } from '../../common/decorators/trim.decorator';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TransactionService } from '../../infrastructure/transactions/transaction.service';
import { AuditService } from '../audit/audit.service';

export class SubmitClarificationDto {
  @ApiProperty({ minLength: 5, maxLength: 2000 })
  @TrimString()
  @IsString()
  @MinLength(5)
  @MaxLength(2000)
  questionText!: string;
}

export class AnswerClarificationDto {
  @ApiProperty({ minLength: 5, maxLength: 4000 })
  @TrimString()
  @IsString()
  @MinLength(5)
  @MaxLength(4000)
  answerText!: string;
}

@Injectable()
export class ClarificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly txService: TransactionService,
    private readonly outboxService: OutboxService,
    private readonly auditService: AuditService,
  ) {}

  async listForTender(
    tenderId: string,
    principal: AuthenticatedPrincipal | undefined,
    requestId: string,
  ) {
    const tender = await this.prisma.tender.findUnique({
      where: { id: tenderId },
      select: { id: true, buyerOrgId: true, status: true, deletedAt: true },
    });
    if (!tender || tender.deletedAt !== null) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
    }

    if (tender.status === 'DRAFT') {
      if (principal?.activeRole === 'PLATFORM_ADMIN') {
        await this.auditService.append({
          actorUserId: principal.userId,
          actorRole: 'PLATFORM_ADMIN',
          organizationId: null,
          action: 'PLATFORM_ADMIN_BLINDNESS_BLOCKED',
          resourceType: 'Security',
          resourceId: tender.id,
          requestId,
          metadataJson: { reason: 'Platform Admin blocked from draft clarifications.' },
        });
        throw new ForbiddenException({
          errorCode: 'PLATFORM_ADMIN_BLINDNESS',
          message: 'Platform Administrators cannot inspect draft tender clarifications.',
        });
      }
      if (!principal || principal.activeOrgId !== tender.buyerOrgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
      }
    }

    const questions = await this.prisma.clarificationQuestion.findMany({
      where: { tenderId: tender.id },
      include: { answer: true },
      orderBy: { submittedAt: 'asc' },
    });

    const isOwningOfficer =
      principal?.activeOrgId === tender.buyerOrgId &&
      principal?.activeRole === 'PROCUREMENT_OFFICER';

    // Public view returns strictly ANSWERED anonymized Q&A; Vendors also see their own PENDING
    // questions; Owning Buyer Officers see all questions cleanly anonymized as Vendor Query #N.
    return questions
      .filter((q) => {
        if (q.status === 'ANSWERED') return true;
        if (isOwningOfficer) return true;
        if (principal?.activeOrgType === 'VENDOR' && q.vendorOrgId === principal.activeOrgId) {
          return true;
        }
        return false;
      })
      .map((q) => ({
        id: q.id,
        tenderId: q.tenderId,
        anonymizedLabel: q.anonymizedLabel,
        questionText: q.questionText,
        status: q.status as 'PENDING' | 'ANSWERED' | 'DISMISSED',
        submittedAt: q.submittedAt.toISOString(),
        ...(q.answer
          ? {
              answerText: q.answer.answerText,
              publishedAt: q.answer.publishedAt.toISOString(),
            }
          : {}),
      }));
  }

  async submitQuestion(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    dto: SubmitClarificationDto,
    requestId: string,
  ) {
    if (principal.activeOrgType !== 'VENDOR') {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_ROLE',
        message: 'Only active Vendor organizations may submit clarification questions.',
      });
    }
    const vendorOrgId = principal.activeOrgId!;
    const vendorOrg = await this.prisma.organization.findUnique({ where: { id: vendorOrgId } });
    if (!vendorOrg || vendorOrg.status !== 'ACTIVE') {
      throw new ForbiddenException({
        errorCode: 'ORG_NOT_ACTIVE',
        message: 'Organization must be ACTIVE to submit clarifications.',
      });
    }

    const question = await this.txService.withTenantTransaction(vendorOrgId, async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          buyer_org_id: string;
          status: TenderStatus;
          clarification_deadline_utc: Date;
          reference_code: string;
        }>
      >`
        SELECT id, buyer_org_id, status::text, clarification_deadline_utc, reference_code
        FROM tenders
        WHERE id = ${tenderId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row || row.status === 'DRAFT') {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
      }
      if (row.status !== 'PUBLISHED') {
        throw new ConflictException({
          errorCode: 'TENDER_NOT_OPEN',
          message: `Clarifications cannot be submitted while tender status is ${row.status}.`,
        });
      }

      const authoritativeNowUtc = await this.txService.getAuthoritativeUtc(tx);
      if (authoritativeNowUtc.getTime() >= row.clarification_deadline_utc.getTime()) {
        throw new ConflictException({
          errorCode: 'CLARIFICATION_DEADLINE_PASSED',
          message: 'Clarification submission deadline has passed.',
        });
      }

      const existingCount = await tx.clarificationQuestion.count({
        where: { tenderId: row.id },
      });
      const anonymizedLabel = `Vendor Query #${existingCount + 1}`;

      const created = await tx.clarificationQuestion.create({
        data: {
          tenderId: row.id,
          vendorOrgId,
          askedByUserId: principal.userId,
          anonymizedLabel,
          questionText: dto.questionText.trim(),
          status: 'PENDING',
        },
      });

      await this.outboxService.enqueue(tx, {
        organizationId: row.buyer_org_id,
        topic: 'tender.clarification.submitted',
        payloadJson: {
          tenderId: row.id,
          buyerOrgId: row.buyer_org_id,
          referenceCode: row.reference_code,
          questionId: created.id,
          anonymizedLabel,
        },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'VENDOR',
          organizationId: vendorOrgId,
          action: 'CLARIFICATION_SUBMITTED',
          resourceType: 'Tender',
          resourceId: row.id,
          requestId,
          metadataJson: {
            anonymizedLabel,
            summary: `Submitted ${anonymizedLabel} on ${row.reference_code}`,
          },
        },
        tx,
      );

      return created;
    });

    return {
      id: question.id,
      tenderId: question.tenderId,
      anonymizedLabel: question.anonymizedLabel,
      questionText: question.questionText,
      status: question.status as 'PENDING',
      submittedAt: question.submittedAt.toISOString(),
    };
  }

  async publishAnswer(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    questionId: string,
    dto: AnswerClarificationDto,
    requestId: string,
  ) {
    const buyerOrgId = principal.activeOrgId!;

    const result = await this.txService.withTenantTransaction(buyerOrgId, async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; buyer_org_id: string; status: TenderStatus; reference_code: string }>
      >`
        SELECT id, buyer_org_id, status::text, reference_code
        FROM tenders
        WHERE id = ${tenderId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row || row.buyer_org_id !== buyerOrgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
      }
      if (row.status !== 'PUBLISHED') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: 'Official answers may only be published while tender is PUBLISHED.',
        });
      }

      const question = await tx.clarificationQuestion.findUnique({
        where: { id: questionId },
        include: { answer: true },
      });
      if (!question || question.tenderId !== row.id) {
        throw new NotFoundException({
          errorCode: 'NOT_FOUND',
          message: 'Clarification question not found.',
        });
      }
      if (question.answer) {
        throw new ConflictException({
          errorCode: 'CLARIFICATION_ALREADY_ANSWERED',
          message: 'An official answer has already been published for this query.',
        });
      }

      const answer = await tx.clarificationAnswer.create({
        data: {
          questionId: question.id,
          answeredByUserId: principal.userId,
          answerText: dto.answerText.trim(),
        },
      });

      const updatedQuestion = await tx.clarificationQuestion.update({
        where: { id: question.id },
        data: { status: 'ANSWERED' },
      });

      await this.outboxService.enqueue(tx, {
        organizationId: buyerOrgId,
        topic: 'tender.clarification.answered',
        payloadJson: {
          tenderId: row.id,
          referenceCode: row.reference_code,
          questionId: question.id,
          anonymizedLabel: question.anonymizedLabel,
          askingUserId: question.askedByUserId,
        },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
          organizationId: buyerOrgId,
          action: 'CLARIFICATION_ANSWERED',
          resourceType: 'Tender',
          resourceId: row.id,
          requestId,
          metadataJson: {
            anonymizedLabel: question.anonymizedLabel,
            summary: `Published official answer for ${question.anonymizedLabel} on ${row.reference_code}`,
          },
        },
        tx,
      );

      return { question: updatedQuestion, answer };
    });

    return {
      id: result.question.id,
      tenderId: result.question.tenderId,
      anonymizedLabel: result.question.anonymizedLabel,
      questionText: result.question.questionText,
      status: 'ANSWERED' as const,
      submittedAt: result.question.submittedAt.toISOString(),
      answerText: result.answer.answerText,
      publishedAt: result.answer.publishedAt.toISOString(),
    };
  }
}
