import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { TransactionService } from '../../infrastructure/transactions/transaction.service';
import { AuditService } from '../audit/audit.service';
import { EvaluationsService } from '../evaluations/evaluations.service';
import { OpenEnvelopeDto, QualifyTechnicalDto } from './envelope-opening.dto';

@Injectable()
export class EnvelopeOpeningService {
  constructor(
    private readonly txService: TransactionService,
    private readonly auditService: AuditService,
    private readonly evaluationsService: EvaluationsService,
  ) {}

  async openCombined(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    dto: OpenEnvelopeDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          buyer_org_id: string;
          status: string;
          envelope_mode: string;
          reference_code: string;
          opening_scheduled_utc: Date;
        }>
      >`
        SELECT
          id,
          buyer_org_id,
          status::text,
          envelope_mode::text,
          reference_code,
          opening_scheduled_utc
        FROM tenders
        WHERE id = ${tenderId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row || row.buyer_org_id !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
      }
      if (row.envelope_mode !== 'SINGLE') {
        throw new ConflictException({
          errorCode: 'INVALID_MODE',
          message: 'Use open-technical for Two-Envelope tenders.',
        });
      }
      if (row.status !== 'SUBMISSION_CLOSED') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Envelopes can only be opened after SUBMISSION_CLOSED (current: ${row.status}).`,
        });
      }

      const nowUtc = await this.txService.getAuthoritativeUtc(tx);
      if (nowUtc.getTime() < row.opening_scheduled_utc.getTime()) {
        throw new ConflictException({
          errorCode: 'BEFORE_OPENING_TIME',
          message: 'Scheduled bid opening time has not arrived per authoritative UTC clock.',
        });
      }

      const existingEvent = await tx.envelopeOpeningEvent.findUnique({
        where: { tenderId_envelopeType: { tenderId, envelopeType: 'COMBINED' } },
      });
      if (existingEvent) {
        throw new ConflictException({
          errorCode: 'ALREADY_OPENED',
          message: 'Combined envelopes have already been opened.',
        });
      }

      const submittedProposals = await tx.proposal.findMany({
        where: { tenderId, status: 'SUBMITTED', deletedAt: null },
        include: {
          versions: {
            where: { isImmutable: true },
            orderBy: { versionNumber: 'desc' },
            take: 1,
            include: { envelopes: true },
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });

      for (const prop of submittedProposals) {
        await tx.proposal.update({
          where: { id: prop.id },
          data: { status: 'UNDER_EVALUATION' },
        });
        const combEnv = prop.versions[0]?.envelopes.find((e) => e.envelopeType === 'COMBINED');
        if (combEnv) {
          await tx.proposalEnvelope.update({
            where: { id: combEnv.id },
            data: { sealState: 'OPENED_COMBINED', openedAt: nowUtc },
          });
        }
        await tx.evaluationResult.create({
          data: {
            tenderId,
            proposalId: prop.id,
            techStatus: 'PENDING',
          },
        });
      }

      await tx.envelopeOpeningEvent.create({
        data: {
          tenderId,
          envelopeType: 'COMBINED',
          openedByUserId: principal.userId,
          openedProposalCount: submittedProposals.length,
          notes: dto.notes?.trim() || null,
          openedAtUtc: nowUtc,
        },
      });

      await tx.tender.update({
        where: { id: tenderId },
        data: { status: 'EVALUATION' },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
          organizationId: orgId,
          action: 'COMBINED_ENVELOPE_OPENED',
          resourceType: 'Tender',
          resourceId: tenderId,
          requestId,
          metadataJson: {
            referenceCode: row.reference_code,
            openedProposalCount: submittedProposals.length,
            summary: `Opened ${submittedProposals.length} single-envelope proposal(s) for ${row.reference_code}.`,
          },
        },
        tx,
      );
    });

    return this.evaluationsService.getEvaluation(principal, tenderId);
  }

  async openTechnical(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    dto: OpenEnvelopeDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          buyer_org_id: string;
          status: string;
          envelope_mode: string;
          reference_code: string;
          opening_scheduled_utc: Date;
        }>
      >`
        SELECT
          id,
          buyer_org_id,
          status::text,
          envelope_mode::text,
          reference_code,
          opening_scheduled_utc
        FROM tenders
        WHERE id = ${tenderId}::uuid AND deleted_at IS NULL
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row || row.buyer_org_id !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Tender not found.' });
      }
      if (row.envelope_mode !== 'TWO_ENVELOPE') {
        throw new ConflictException({
          errorCode: 'INVALID_MODE',
          message: 'Use open-combined for Single-Envelope tenders.',
        });
      }
      if (row.status !== 'SUBMISSION_CLOSED') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Cover 1 opening requires SUBMISSION_CLOSED (current: ${row.status}).`,
        });
      }

      const nowUtc = await this.txService.getAuthoritativeUtc(tx);
      if (nowUtc.getTime() < row.opening_scheduled_utc.getTime()) {
        throw new ConflictException({
          errorCode: 'BEFORE_OPENING_TIME',
          message: 'Scheduled bid opening time has not arrived per authoritative UTC clock.',
        });
      }

      const existingEvent = await tx.envelopeOpeningEvent.findUnique({
        where: { tenderId_envelopeType: { tenderId, envelopeType: 'COVER_1_TECHNICAL' } },
      });
      if (existingEvent) {
        throw new ConflictException({
          errorCode: 'ALREADY_OPENED',
          message: 'Cover 1 Technical envelopes have already been opened.',
        });
      }

      const submittedProposals = await tx.proposal.findMany({
        where: { tenderId, status: 'SUBMITTED', deletedAt: null },
        include: {
          versions: {
            where: { isImmutable: true },
            orderBy: { versionNumber: 'desc' },
            take: 1,
            include: { envelopes: true },
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });

      for (const prop of submittedProposals) {
        await tx.proposal.update({
          where: { id: prop.id },
          data: { status: 'UNDER_EVALUATION' },
        });
        const c1 = prop.versions[0]?.envelopes.find((e) => e.envelopeType === 'COVER_1_TECHNICAL');
        if (c1) {
          await tx.proposalEnvelope.update({
            where: { id: c1.id },
            data: { sealState: 'OPENED_TECHNICAL', openedAt: nowUtc },
          });
        }
        await tx.evaluationResult.create({
          data: {
            tenderId,
            proposalId: prop.id,
            techStatus: 'PENDING',
          },
        });
      }

      await tx.envelopeOpeningEvent.create({
        data: {
          tenderId,
          envelopeType: 'COVER_1_TECHNICAL',
          openedByUserId: principal.userId,
          openedProposalCount: submittedProposals.length,
          notes: dto.notes?.trim() || null,
          openedAtUtc: nowUtc,
        },
      });

      await tx.tender.update({
        where: { id: tenderId },
        data: { status: 'EVALUATION' },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
          organizationId: orgId,
          action: 'TECHNICAL_ENVELOPE_OPENED',
          resourceType: 'Tender',
          resourceId: tenderId,
          requestId,
          metadataJson: {
            referenceCode: row.reference_code,
            openedProposalCount: submittedProposals.length,
            summary: `Opened Cover 1 Technical envelopes (${submittedProposals.length} bid(s)) for ${row.reference_code}. Cover 2 remains sealed.`,
          },
        },
        tx,
      );
    });

    return this.evaluationsService.getEvaluation(principal, tenderId);
  }

  async qualifyTechnical(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    dto: QualifyTechnicalDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    await this.txService.withTenantTransaction(orgId, async (tx) => {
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
          message: `Technical qualification requires EVALUATION state (current: ${row.status}).`,
        });
      }

      const openingEvents = await tx.envelopeOpeningEvent.findMany({ where: { tenderId } });
      const techOpened =
        row.envelope_mode === 'SINGLE'
          ? openingEvents.some((e) => e.envelopeType === 'COMBINED')
          : openingEvents.some((e) => e.envelopeType === 'COVER_1_TECHNICAL');
      if (!techOpened) {
        throw new ConflictException({
          errorCode: 'ENVELOPE_NOT_OPENED',
          message: 'Open technical/combined envelopes before locking technical qualification.',
        });
      }
      if (
        row.envelope_mode === 'TWO_ENVELOPE' &&
        openingEvents.some((e) => e.envelopeType === 'COVER_2_FINANCIAL')
      ) {
        throw new ConflictException({
          errorCode: 'TECH_QUAL_LOCKED',
          message: 'Technical qualification cannot be modified after Cover 2 Financial opening.',
        });
      }

      const results = await tx.evaluationResult.findMany({
        where: { tenderId },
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
      });
      if (results.length === 0) {
        throw new UnprocessableEntityException({
          errorCode: 'NO_PROPOSALS_TO_QUALIFY',
          message: 'No proposals under evaluation to qualify.',
        });
      }
      if (results.every((r) => r.techStatus !== 'PENDING')) {
        throw new ConflictException({
          errorCode: 'TECH_QUAL_LOCKED',
          message: 'Technical qualification has already been finalized and locked.',
        });
      }

      const assignments = await tx.evaluatorAssignment.findMany({
        where: { tenderId },
        include: { membership: { include: { user: { select: { fullName: true } } } } },
      });
      const activeNonRecused = assignments.filter((a) => a.status !== 'RECUSED');
      if (activeNonRecused.length === 0) {
        throw new UnprocessableEntityException({
          errorCode: 'NO_ACTIVE_EVALUATOR',
          message:
            'Assign and clear at least one non-recused Evaluator with submitted scores before qualifying.',
        });
      }

      const latestVer = await tx.tenderVersion.findFirstOrThrow({
        where: { tenderId },
        orderBy: { versionNumber: 'desc' },
        include: { criteria: true },
      });
      const techCriteria = latestVer.criteria.filter((c) => c.category === 'TECHNICAL');
      const requiredCriteria = techCriteria.length > 0 ? techCriteria : latestVer.criteria;

      const submittedScores = await tx.evaluationScore.findMany({
        where: {
          proposalId: { in: results.map((r) => r.proposalId) },
          status: 'SUBMITTED',
        },
      });

      for (const evaluator of activeNonRecused) {
        if (evaluator.status !== 'COI_CLEARED') {
          throw new UnprocessableEntityException({
            errorCode: 'INCOMPLETE_SCORES',
            message: `Evaluator ${evaluator.membership.user.fullName} has not completed Conflict of Interest clearance and score submission.`,
          });
        }
        for (const res of results) {
          const submittedForProp = new Set(
            submittedScores
              .filter(
                (s) => s.evaluatorAssignmentId === evaluator.id && s.proposalId === res.proposalId,
              )
              .map((s) => s.criteriaId),
          );
          if (requiredCriteria.some((c) => !submittedForProp.has(c.id))) {
            throw new UnprocessableEntityException({
              errorCode: 'INCOMPLETE_SCORES',
              message: `Evaluator ${evaluator.membership.user.fullName} must submit scores for all technical criteria across every proposal first.`,
            });
          }
        }
      }

      const decisionByProposal = new Map(dto.decisions.map((d) => [d.proposalId, d]));
      const resultByProposal = new Map(results.map((r) => [r.proposalId, r]));

      for (const res of results) {
        if (!decisionByProposal.has(res.proposalId)) {
          throw new UnprocessableEntityException({
            errorCode: 'INCOMPLETE_DECISIONS',
            message:
              'Supply technical qualification decisions for every proposal under evaluation.',
          });
        }
      }
      for (const d of dto.decisions) {
        if (!resultByProposal.has(d.proposalId)) {
          throw new UnprocessableEntityException({
            errorCode: 'INVALID_PROPOSAL_DECISION',
            message: `Proposal ${d.proposalId} is not part of this tender evaluation.`,
          });
        }
      }

      for (const res of results) {
        const dec = decisionByProposal.get(res.proposalId)!;
        await tx.evaluationResult.update({
          where: { id: res.id },
          data: {
            techStatus: dec.techStatus,
            qualificationRationale: dec.rationale.trim(),
          },
        });
        if (dec.techStatus === 'TECH_DISQUALIFIED' && row.envelope_mode === 'TWO_ENVELOPE') {
          const c2 = res.proposal.versions[0]?.envelopes.find(
            (e) => e.envelopeType === 'COVER_2_FINANCIAL',
          );
          if (c2) {
            await tx.proposalEnvelope.update({
              where: { id: c2.id },
              data: { sealState: 'LOCKED_DISQUALIFIED' },
            });
          }
        }
      }

      await this.evaluationsService.recomputeEvaluationMetrics(tx, tenderId);

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
          organizationId: orgId,
          action: 'TECH_QUALIFICATION_LOCKED',
          resourceType: 'Tender',
          resourceId: tenderId,
          requestId,
          metadataJson: {
            referenceCode: row.reference_code,
            qualifiedCount: dto.decisions.filter((d) => d.techStatus === 'TECH_QUALIFIED').length,
            disqualifiedCount: dto.decisions.filter((d) => d.techStatus === 'TECH_DISQUALIFIED')
              .length,
            summary: `Locked Technical Qualification decisions for ${row.reference_code}.`,
          },
        },
        tx,
      );
    });

    return this.evaluationsService.getEvaluation(principal, tenderId);
  }

  async openFinancial(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    dto: OpenEnvelopeDto,
    requestId: string,
  ) {
    const orgId = principal.activeOrgId!;

    await this.txService.withTenantTransaction(orgId, async (tx) => {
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
      if (row.envelope_mode !== 'TWO_ENVELOPE') {
        throw new ConflictException({
          errorCode: 'INVALID_MODE',
          message:
            'Single-envelope tenders unlock financial quotes via open-combined & qualify-technical.',
        });
      }
      if (row.status !== 'EVALUATION') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Cover 2 Financial opening requires EVALUATION state (current: ${row.status}).`,
        });
      }

      const cover1Event = await tx.envelopeOpeningEvent.findUnique({
        where: { tenderId_envelopeType: { tenderId, envelopeType: 'COVER_1_TECHNICAL' } },
      });
      const existingCover2 = await tx.envelopeOpeningEvent.findUnique({
        where: { tenderId_envelopeType: { tenderId, envelopeType: 'COVER_2_FINANCIAL' } },
      });
      if (existingCover2) {
        throw new ConflictException({
          errorCode: 'ALREADY_OPENED',
          message: 'Cover 2 Financial envelopes have already been unlocked.',
        });
      }

      const results = await tx.evaluationResult.findMany({
        where: { tenderId },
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
      });
      const techQualComplete =
        cover1Event !== null &&
        results.length > 0 &&
        results.every((r) => r.techStatus !== 'PENDING');
      if (!techQualComplete) {
        throw new ConflictException({
          errorCode: 'TECH_QUAL_INCOMPLETE',
          message:
            'Technical Qualification must be completed and locked before unlocking Cover 2 Financial envelopes.',
        });
      }

      const nowUtc = await this.txService.getAuthoritativeUtc(tx);
      let unlockedCount = 0;

      for (const res of results) {
        const c2 = res.proposal.versions[0]?.envelopes.find(
          (e) => e.envelopeType === 'COVER_2_FINANCIAL',
        );
        if (!c2) continue;

        if (res.techStatus === 'TECH_QUALIFIED') {
          await tx.proposalEnvelope.update({
            where: { id: c2.id },
            data: { sealState: 'OPENED_FINANCIAL', openedAt: nowUtc },
          });
          unlockedCount += 1;
        } else {
          await tx.proposalEnvelope.update({
            where: { id: c2.id },
            data: { sealState: 'LOCKED_DISQUALIFIED' },
          });
        }
      }

      await tx.envelopeOpeningEvent.create({
        data: {
          tenderId,
          envelopeType: 'COVER_2_FINANCIAL',
          openedByUserId: principal.userId,
          openedProposalCount: unlockedCount,
          notes: dto.notes?.trim() || null,
          openedAtUtc: nowUtc,
        },
      });

      await this.evaluationsService.recomputeEvaluationMetrics(tx, tenderId);

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PROCUREMENT_OFFICER',
          organizationId: orgId,
          action: 'FINANCIAL_ENVELOPE_OPENED',
          resourceType: 'Tender',
          resourceId: tenderId,
          requestId,
          metadataJson: {
            referenceCode: row.reference_code,
            unlockedCount,
            summary: `Unlocked Cover 2 Financial envelopes for ${unlockedCount} qualified proposal(s) on ${row.reference_code}.`,
          },
        },
        tx,
      );
    });

    return this.evaluationsService.getEvaluation(principal, tenderId);
  }
}
