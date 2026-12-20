import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, ProposalStatus, StoredFile } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TransactionService } from '../../infrastructure/transactions/transaction.service';
import { AuditService } from '../audit/audit.service';
import { TendersService } from '../tenders/tenders.service';
import {
  CreateProposalDraftDto,
  SubmitProposalDto,
  UpdateProposalDraftDto,
  WithdrawProposalDto,
} from './proposals.dto';

const proposalInclude = {
  vendorOrg: { select: { id: true, name: true } },
  tender: { select: { id: true, referenceCode: true, currentVersion: true } },
  versions: {
    include: {
      tenderVersion: { select: { id: true, versionNumber: true } },
      envelopes: {
        include: {
          documents: { orderBy: { attachedAt: 'asc' as const } },
        },
        orderBy: { envelopeType: 'asc' as const },
      },
      receipt: true,
    },
    orderBy: { versionNumber: 'desc' as const },
  },
} satisfies Prisma.ProposalInclude;

type ProposalWithRelations = Prisma.ProposalGetPayload<{ include: typeof proposalInclude }>;

@Injectable()
export class ProposalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly txService: TransactionService,
    private readonly outboxService: OutboxService,
    private readonly auditService: AuditService,
    private readonly tendersService: TendersService,
  ) {}

  private isUniqueConstraintError(err: unknown): boolean {
    return (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code?: unknown }).code === 'P2002'
    );
  }

  private assertActiveVendorPrincipal(principal: AuthenticatedPrincipal): string {
    if (!principal.activeOrgId || principal.activeOrgType !== 'VENDOR') {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_VENDOR_SCOPE',
        message: 'Only Vendor organization members may manage proposals.',
      });
    }
    return principal.activeOrgId;
  }

  private async assertActiveOrgStatus(tx: Prisma.TransactionClient, orgId: string): Promise<void> {
    const org = await tx.organization.findUnique({
      where: { id: orgId },
      select: { status: true, orgType: true },
    });
    if (!org || org.status !== 'ACTIVE' || org.orgType !== 'VENDOR') {
      throw new ForbiddenException({
        errorCode: 'ORG_NOT_ACTIVE',
        message: 'Your Vendor organization must be ACTIVE before submitting proposals.',
      });
    }
  }

  serializeProposal(p: ProposalWithRelations, options?: { hideFinancial?: boolean }) {
    const activeVer = p.versions[0];
    if (!activeVer) {
      throw new ConflictException({
        errorCode: 'CORRUPT_PROPOSAL_STATE',
        message: 'Proposal is missing an active version snapshot.',
      });
    }
    return {
      id: p.id,
      tenderId: p.tenderId,
      vendorOrgId: p.vendorOrgId,
      vendorOrgName: p.vendorOrg.name,
      attemptNumber: p.attemptNumber,
      status: p.status,
      acknowledgedTenderVersion: p.acknowledgedTenderVersion,
      lockVersion: p.lockVersion,
      ...(p.withdrawnAt ? { withdrawnAt: p.withdrawnAt.toISOString() } : {}),
      ...(p.withdrawalReason ? { withdrawalReason: p.withdrawalReason } : {}),
      activeVersion: {
        id: activeVer.id,
        proposalId: activeVer.proposalId,
        tenderVersionNumber: activeVer.tenderVersion.versionNumber,
        versionNumber: activeVer.versionNumber,
        snapshotHash: activeVer.snapshotHash,
        isImmutable: activeVer.isImmutable,
        ...(activeVer.idempotencyKey ? { idempotencyKey: activeVer.idempotencyKey } : {}),
        ...(activeVer.submittedAt ? { submittedAtUtc: activeVer.submittedAt.toISOString() } : {}),
        envelopes: activeVer.envelopes.map((env) => {
          const isFinancialEnv =
            env.envelopeType === 'COVER_2_FINANCIAL' || env.envelopeType === 'COMBINED';
          const maskFinancial =
            Boolean(options?.hideFinancial) &&
            isFinancialEnv &&
            env.sealState !== 'OPENED_FINANCIAL' &&
            env.sealState !== 'OPENED_COMBINED';

          return {
            id: env.id,
            proposalVersionId: env.proposalVersionId,
            envelopeType: env.envelopeType,
            sealState: env.sealState,
            fileIds: maskFinancial ? [] : env.documents.map((d) => d.storedFileId),
            ...(env.technicalNarrative ? { technicalNarrative: env.technicalNarrative } : {}),
            ...(env.financialTotal !== null && !maskFinancial
              ? { financialTotal: env.financialTotal.toString() }
              : {}),
            ...(env.currency && !maskFinancial ? { currency: env.currency } : {}),
            ...(env.openedAt ? { openedAtUtc: env.openedAt.toISOString() } : {}),
          };
        }),
      },
      ...(activeVer.receipt
        ? {
            receipt: {
              id: activeVer.receipt.id,
              proposalVersionId: activeVer.receipt.proposalVersionId,
              tenderId: activeVer.receipt.tenderId,
              tenderReference: p.tender.referenceCode,
              vendorOrgId: activeVer.receipt.vendorOrgId,
              receiptCode: activeVer.receipt.receiptCode,
              bundleSha256: activeVer.receipt.bundleSha256,
              tenderVersion: activeVer.tenderVersion.versionNumber,
              submittedAtUtc: activeVer.receipt.submittedAtUtc.toISOString(),
            },
          }
        : {}),
    };
  }

  async getMyProposal(principal: AuthenticatedPrincipal, tenderId: string) {
    const orgId = this.assertActiveVendorPrincipal(principal);

    const active = await this.prisma.proposal.findFirst({
      where: {
        tenderId,
        vendorOrgId: orgId,
        deletedAt: null,
        status: { not: 'WITHDRAWN' },
      },
      include: proposalInclude,
      orderBy: { createdAt: 'desc' },
    });
    if (active) {
      return this.serializeProposal(active);
    }

    const latestWithdrawn = await this.prisma.proposal.findFirst({
      where: {
        tenderId,
        vendorOrgId: orgId,
        deletedAt: null,
        status: 'WITHDRAWN',
      },
      include: proposalInclude,
      orderBy: [{ attemptNumber: 'desc' }, { updatedAt: 'desc' }],
    });
    return latestWithdrawn ? this.serializeProposal(latestWithdrawn) : null;
  }

  async listVendorProposals(principal: AuthenticatedPrincipal) {
    const orgId = this.assertActiveVendorPrincipal(principal);

    const proposals = await this.prisma.proposal.findMany({
      where: {
        vendorOrgId: orgId,
        deletedAt: null,
      },
      include: proposalInclude,
      orderBy: { updatedAt: 'desc' },
    });

    if (proposals.length === 0) return [];

    const tenderIds = Array.from(new Set(proposals.map((p) => p.tenderId)));
    const serializedTenders = await this.tendersService.getSerializedTendersByIds(
      tenderIds,
      principal,
    );
    const tenderById = new Map(serializedTenders.map((t) => [t.id, t]));

    return proposals
      .map((p) => {
        const tender = tenderById.get(p.tenderId);
        if (!tender) return null;
        return {
          tender,
          proposal: this.serializeProposal(p),
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }

  async createDraft(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    dto: CreateProposalDraftDto,
    requestId: string,
  ) {
    const orgId = this.assertActiveVendorPrincipal(principal);

    let createdId: string;
    try {
      createdId = await this.txService.withTenantTransaction(orgId, async (tx) => {
        await this.assertActiveOrgStatus(tx, orgId);

        const lock = await this.txService.lockTenderAndCheckDeadline(tx, tenderId);
        if (lock.status !== 'PUBLISHED') {
          throw new ConflictException({
            errorCode: 'INVALID_STATE',
            message: `Tender is in status ${lock.status} and is not accepting proposals.`,
          });
        }
        if (lock.authoritativeNowUtc.getTime() >= lock.submissionDeadlineUtc.getTime()) {
          throw new ConflictException({
            errorCode: 'DEADLINE_PASSED',
            message: 'Submission deadline has passed per server authoritative clock.',
          });
        }
        if (dto.acknowledgedTenderVersion !== lock.currentVersion) {
          throw new ConflictException({
            errorCode: 'TENDER_VERSION_CHANGED',
            message: `Tender is at version v${lock.currentVersion}; acknowledge the current version before drafting.`,
          });
        }

        const tender = await tx.tender.findUniqueOrThrow({
          where: { id: tenderId },
          include: {
            versions: {
              where: { versionNumber: lock.currentVersion },
              take: 1,
            },
          },
        });
        const tenderVer = tender.versions[0];
        if (!tenderVer) {
          throw new ConflictException({
            errorCode: 'TENDER_VERSION_MISSING',
            message: 'Published tender version snapshot could not be resolved.',
          });
        }

        const existingActive = await tx.proposal.findFirst({
          where: {
            tenderId,
            vendorOrgId: orgId,
            deletedAt: null,
            status: { not: 'WITHDRAWN' },
          },
          select: { id: true, status: true },
        });
        if (existingActive) {
          throw new ConflictException({
            errorCode: 'DUPLICATE_ACTIVE_PROPOSAL',
            message: 'An active proposal already exists for this tender.',
          });
        }

        const priorCount = await tx.proposal.count({
          where: { tenderId, vendorOrgId: orgId },
        });

        const initialSnapshotHash = createHash('sha256')
          .update(
            JSON.stringify({
              tenderId,
              tenderVersionId: tenderVer.id,
              vendorOrgId: orgId,
              attemptNumber: priorCount + 1,
              state: 'DRAFT_INIT',
            }),
          )
          .digest('hex');

        const envelopeRows =
          tender.envelopeMode === 'SINGLE'
            ? [{ envelopeType: 'COMBINED' as const, currency: tender.currency }]
            : [
                { envelopeType: 'COVER_1_TECHNICAL' as const },
                { envelopeType: 'COVER_2_FINANCIAL' as const, currency: tender.currency },
              ];

        const created = await tx.proposal.create({
          data: {
            tenderId,
            vendorOrgId: orgId,
            createdByUserId: principal.userId,
            attemptNumber: priorCount + 1,
            status: 'DRAFT',
            acknowledgedTenderVersion: dto.acknowledgedTenderVersion,
            lockVersion: 1,
            versions: {
              create: {
                tenderVersionId: tenderVer.id,
                versionNumber: 1,
                snapshotHash: initialSnapshotHash,
                isImmutable: false,
                envelopes: {
                  create: envelopeRows.map((row) => ({
                    envelopeType: row.envelopeType,
                    sealState: 'SEALED',
                    ...(row.currency ? { currency: row.currency } : {}),
                  })),
                },
              },
            },
          },
        });

        await this.auditService.append(
          {
            actorUserId: principal.userId,
            actorRole: principal.activeRole ?? 'VENDOR',
            organizationId: orgId,
            action: 'PROPOSAL_DRAFT_CREATED',
            resourceType: 'Proposal',
            resourceId: created.id,
            requestId,
            metadataJson: {
              tenderId,
              referenceCode: tender.referenceCode,
              attemptNumber: created.attemptNumber,
              acknowledgedTenderVersion: created.acknowledgedTenderVersion,
              summary: `Created proposal draft attempt #${created.attemptNumber} for ${tender.referenceCode}.`,
            },
          },
          tx,
        );

        return created.id;
      });
    } catch (err) {
      if (this.isUniqueConstraintError(err)) {
        throw new ConflictException({
          errorCode: 'DUPLICATE_ACTIVE_PROPOSAL',
          message: 'An active proposal already exists for this tender.',
        });
      }
      throw err;
    }

    const loaded = await this.prisma.proposal.findUniqueOrThrow({
      where: { id: createdId },
      include: proposalInclude,
    });
    return this.serializeProposal(loaded);
  }

  private async validateAttachedFiles(
    tx: Prisma.TransactionClient,
    orgId: string,
    fileIds: string[],
    allowedScopes: ReadonlySet<string>,
    envelopeLabel: string,
  ): Promise<StoredFile[]> {
    const uniqueIds = Array.from(new Set(fileIds));
    if (uniqueIds.length === 0) return [];
    const files = await tx.storedFile.findMany({
      where: { id: { in: uniqueIds }, organizationId: orgId },
    });
    if (files.length !== uniqueIds.length) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_DOCUMENT_OWNERSHIP',
        message: `One or more ${envelopeLabel} files do not belong to your organization.`,
      });
    }
    for (const file of files) {
      if (!allowedScopes.has(file.visibilityScope)) {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_DOCUMENT_SCOPE',
          message: `File "${file.originalFilename}" (${file.visibilityScope}) cannot be attached to ${envelopeLabel}.`,
        });
      }
      if (file.status !== 'AVAILABLE') {
        throw new UnprocessableEntityException({
          errorCode: 'DOCUMENT_NOT_AVAILABLE',
          message: `Document "${file.originalFilename}" is ${file.status}; wait for clean scan (AVAILABLE) before attaching.`,
        });
      }
      if (!file.sha256Checksum || !file.s3VersionId) {
        throw new UnprocessableEntityException({
          errorCode: 'FILE_INTEGRITY_MISSING',
          message: `Document "${file.originalFilename}" is missing immutable integrity metadata.`,
        });
      }
    }
    return files;
  }

  async updateDraft(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    proposalId: string,
    dto: UpdateProposalDraftDto,
    requestId: string,
  ) {
    const orgId = this.assertActiveVendorPrincipal(principal);

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      await this.assertActiveOrgStatus(tx, orgId);

      // Strict lock order: always lock `tenders` first, then `proposals`
      const lock = await this.txService.lockTenderAndCheckDeadline(tx, tenderId);

      const proposalRows = await tx.$queryRaw<
        Array<{
          id: string;
          status: ProposalStatus;
          lock_version: number;
        }>
      >`
        SELECT id, status::text, lock_version
        FROM proposals
        WHERE id = ${proposalId}::uuid
          AND tender_id = ${tenderId}::uuid
          AND vendor_org_id = ${orgId}::uuid
          AND deleted_at IS NULL
        FOR UPDATE
      `;
      const pRow = proposalRows[0];
      if (!pRow) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Proposal not found.' });
      }
      if (pRow.status !== 'DRAFT') {
        throw new ConflictException({
          errorCode: 'PROPOSAL_IMMUTABLE',
          message: `Proposal in status ${pRow.status} cannot be edited.`,
        });
      }
      if (
        lock.status !== 'PUBLISHED' ||
        lock.authoritativeNowUtc.getTime() >= lock.submissionDeadlineUtc.getTime()
      ) {
        throw new ConflictException({
          errorCode: 'DEADLINE_PASSED',
          message: 'Submission deadline has passed per server authoritative clock.',
        });
      }
      if (dto.lockVersion !== pRow.lock_version) {
        throw new ConflictException({
          errorCode: 'OPTIMISTIC_LOCK_CONFLICT',
          message: 'Proposal draft was modified in another session. Reload and retry.',
        });
      }

      const tender = await tx.tender.findUniqueOrThrow({
        where: { id: tenderId },
        include: {
          versions: { where: { versionNumber: lock.currentVersion }, take: 1 },
        },
      });
      if (dto.currency && dto.currency.toUpperCase() !== tender.currency.toUpperCase()) {
        throw new UnprocessableEntityException({
          errorCode: 'CURRENCY_MISMATCH',
          message: `Proposal financial currency must match tender currency (${tender.currency}).`,
        });
      }
      const currentTenderVer = tender.versions[0]!;

      const cover1Files = await this.validateAttachedFiles(
        tx,
        orgId,
        dto.cover1FileIds,
        new Set(['PROPOSAL_COVER_1', 'VENDOR_VAULT']),
        tender.envelopeMode === 'SINGLE' ? 'Combined Envelope' : 'Cover 1 Technical Envelope',
      );
      const cover2Files = await this.validateAttachedFiles(
        tx,
        orgId,
        dto.cover2FileIds,
        tender.envelopeMode === 'SINGLE'
          ? new Set(['PROPOSAL_COVER_2', 'VENDOR_VAULT'])
          : new Set(['PROPOSAL_COVER_2']),
        'Cover 2 Financial Envelope',
      );

      const fileMap = new Map([...cover1Files, ...cover2Files].map((f) => [f.id, f]));

      const activeVersion = await tx.proposalVersion.findFirstOrThrow({
        where: { proposalId },
        include: { envelopes: true },
        orderBy: { versionNumber: 'desc' },
      });

      if (dto.acknowledgedTenderVersion === lock.currentVersion) {
        await tx.proposalVersion.update({
          where: { id: activeVersion.id },
          data: { tenderVersionId: currentTenderVer.id },
        });
      }

      if (tender.envelopeMode === 'SINGLE') {
        const comb = activeVersion.envelopes.find((e) => e.envelopeType === 'COMBINED');
        if (!comb) {
          throw new ConflictException({
            errorCode: 'ENVELOPE_MISSING',
            message: 'Combined envelope is missing.',
          });
        }
        const mergedIds = Array.from(new Set([...dto.cover1FileIds, ...dto.cover2FileIds]));
        await tx.proposalDocument.deleteMany({ where: { proposalEnvelopeId: comb.id } });
        if (mergedIds.length > 0) {
          await tx.proposalDocument.createMany({
            data: mergedIds.map((fid) => {
              const f = fileMap.get(fid)!;
              return {
                proposalEnvelopeId: comb.id,
                storedFileId: fid,
                sha256Snapshot: f.sha256Checksum!,
                s3VersionIdSnapshot: f.s3VersionId!,
              };
            }),
          });
        }
        await tx.proposalEnvelope.update({
          where: { id: comb.id },
          data: {
            technicalNarrative: dto.technicalNarrative ?? null,
            financialTotal: dto.financialTotal ?? null,
            currency: dto.currency ?? tender.currency,
          },
        });
      } else {
        const c1 = activeVersion.envelopes.find((e) => e.envelopeType === 'COVER_1_TECHNICAL');
        const c2 = activeVersion.envelopes.find((e) => e.envelopeType === 'COVER_2_FINANCIAL');
        if (!c1 || !c2) {
          throw new ConflictException({
            errorCode: 'ENVELOPE_MISSING',
            message: 'Two-envelope containers are missing.',
          });
        }
        const uniqueC1 = Array.from(new Set(dto.cover1FileIds));
        const uniqueC2 = Array.from(new Set(dto.cover2FileIds));
        await tx.proposalDocument.deleteMany({
          where: { proposalEnvelopeId: { in: [c1.id, c2.id] } },
        });
        if (uniqueC1.length > 0) {
          await tx.proposalDocument.createMany({
            data: uniqueC1.map((fid) => {
              const f = fileMap.get(fid)!;
              return {
                proposalEnvelopeId: c1.id,
                storedFileId: fid,
                sha256Snapshot: f.sha256Checksum!,
                s3VersionIdSnapshot: f.s3VersionId!,
              };
            }),
          });
        }
        if (uniqueC2.length > 0) {
          await tx.proposalDocument.createMany({
            data: uniqueC2.map((fid) => {
              const f = fileMap.get(fid)!;
              return {
                proposalEnvelopeId: c2.id,
                storedFileId: fid,
                sha256Snapshot: f.sha256Checksum!,
                s3VersionIdSnapshot: f.s3VersionId!,
              };
            }),
          });
        }
        await tx.proposalEnvelope.update({
          where: { id: c1.id },
          data: { technicalNarrative: dto.technicalNarrative ?? null },
        });
        await tx.proposalEnvelope.update({
          where: { id: c2.id },
          data: {
            financialTotal: dto.financialTotal ?? null,
            currency: dto.currency ?? tender.currency,
          },
        });
      }

      await tx.proposal.update({
        where: { id: proposalId },
        data: {
          acknowledgedTenderVersion: dto.acknowledgedTenderVersion,
          lockVersion: { increment: 1 },
        },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'VENDOR',
          organizationId: orgId,
          action: 'PROPOSAL_DRAFT_SAVED',
          resourceType: 'Proposal',
          resourceId: proposalId,
          requestId,
          metadataJson: {
            tenderId,
            cover1FileCount: dto.cover1FileIds.length,
            cover2FileCount: dto.cover2FileIds.length,
            summary: `Updated draft proposal ${proposalId}.`,
          },
        },
        tx,
      );
    });

    const loaded = await this.prisma.proposal.findUniqueOrThrow({
      where: { id: proposalId },
      include: proposalInclude,
    });
    return this.serializeProposal(loaded);
  }

  async submit(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    proposalId: string,
    dto: SubmitProposalDto,
    headerIdempotencyKey: string | undefined,
    requestId: string,
  ) {
    const orgId = this.assertActiveVendorPrincipal(principal);
    const idempotencyKey = (headerIdempotencyKey ?? dto.idempotencyKey ?? '').trim();
    if (idempotencyKey.length < 8 || idempotencyKey.length > 128) {
      throw new UnprocessableEntityException({
        errorCode: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'A valid Idempotency-Key (8-128 chars) is required to submit a binding proposal.',
      });
    }

    const resultProposalId = await this.txService.withTenantTransaction(orgId, async (tx) => {
      await this.assertActiveOrgStatus(tx, orgId);

      // 1. Lock tender first (canonical lock ordering) & fetch authoritative clock_timestamp()
      const lock = await this.txService.lockTenderAndCheckDeadline(tx, tenderId);

      // 2. Lock owned proposal row
      const pRows = await tx.$queryRaw<Array<{ id: string; status: ProposalStatus }>>`
        SELECT id, status::text
        FROM proposals
        WHERE id = ${proposalId}::uuid
          AND tender_id = ${tenderId}::uuid
          AND vendor_org_id = ${orgId}::uuid
          AND deleted_at IS NULL
        FOR UPDATE
      `;
      const pRow = pRows[0];
      if (!pRow) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Proposal not found.' });
      }

      // 3. Idempotent retry check BEFORE deadline/status errors: if same key committed, replay exact result
      const existingByIdem = await tx.proposalVersion.findFirst({
        where: { proposalId, idempotencyKey },
        include: { receipt: true },
      });
      if (existingByIdem?.receipt) {
        return proposalId;
      }

      // 4. Reject non-DRAFT duplicate submissions & expired deadlines
      if (pRow.status !== 'DRAFT') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Proposal in status ${pRow.status} has already been submitted or withdrawn.`,
        });
      }
      if (
        lock.status !== 'PUBLISHED' ||
        lock.authoritativeNowUtc.getTime() >= lock.submissionDeadlineUtc.getTime()
      ) {
        throw new ConflictException({
          errorCode: 'DEADLINE_PASSED',
          message: 'Submission deadline has passed per server authoritative clock.',
        });
      }
      if (dto.acknowledgedTenderVersion !== lock.currentVersion) {
        throw new ConflictException({
          errorCode: 'TENDER_VERSION_CHANGED',
          message: `Tender was amended to v${lock.currentVersion}. Review & acknowledge the latest amendment before submitting.`,
        });
      }

      const tender = await tx.tender.findUniqueOrThrow({
        where: { id: tenderId },
        include: {
          versions: { where: { versionNumber: lock.currentVersion }, take: 1 },
        },
      });
      const tenderVer = tender.versions[0]!;

      const activeVersion = await tx.proposalVersion.findFirstOrThrow({
        where: { proposalId },
        include: {
          envelopes: {
            include: {
              documents: {
                include: { storedFile: true },
                orderBy: { attachedAt: 'asc' },
              },
            },
          },
        },
        orderBy: { versionNumber: 'desc' },
      });

      const allDocs = activeVersion.envelopes.flatMap((e) => e.documents);
      if (allDocs.some((d) => d.storedFile.status !== 'AVAILABLE')) {
        throw new UnprocessableEntityException({
          errorCode: 'DOCUMENT_NOT_AVAILABLE',
          message:
            'All attached documents must complete malware scanning (AVAILABLE) prior to submission.',
        });
      }

      if (tender.envelopeMode === 'SINGLE') {
        const comb = activeVersion.envelopes.find((e) => e.envelopeType === 'COMBINED');
        if (!comb || comb.documents.length === 0) {
          throw new UnprocessableEntityException({
            errorCode: 'MISSING_ENVELOPE_DOCS',
            message: 'Single-envelope submission requires at least one scanned document.',
          });
        }
        if (!comb.financialTotal || Number(comb.financialTotal.toString()) <= 0) {
          throw new UnprocessableEntityException({
            errorCode: 'FINANCIAL_TOTAL_REQUIRED',
            message: 'Enter a valid positive financial quote total before submitting.',
          });
        }
      } else {
        const c1 = activeVersion.envelopes.find((e) => e.envelopeType === 'COVER_1_TECHNICAL');
        const c2 = activeVersion.envelopes.find((e) => e.envelopeType === 'COVER_2_FINANCIAL');
        if (!c1 || c1.documents.length === 0) {
          throw new UnprocessableEntityException({
            errorCode: 'MISSING_ENVELOPE_DOCS',
            message: 'Cover 1 (Technical) requires at least one scanned document.',
          });
        }
        if (!c2 || c2.documents.length === 0) {
          throw new UnprocessableEntityException({
            errorCode: 'MISSING_ENVELOPE_DOCS',
            message: 'Cover 2 (Financial / BOQ) requires at least one scanned document.',
          });
        }
        if (!c2.financialTotal || Number(c2.financialTotal.toString()) <= 0) {
          throw new UnprocessableEntityException({
            errorCode: 'FINANCIAL_TOTAL_REQUIRED',
            message: 'Cover 2 requires a positive financial quote total.',
          });
        }
      }

      const canonicalPayload = {
        proposalId,
        proposalVersionId: activeVersion.id,
        tenderId,
        tenderVersionNumber: tender.currentVersion,
        submittedAtUtc: lock.authoritativeNowUtc.toISOString(),
        envelopes: activeVersion.envelopes.map((e) => ({
          type: e.envelopeType,
          financialTotal: e.financialTotal?.toString() ?? null,
          currency: e.currency ?? null,
          files: e.documents.map((d) => ({
            fileId: d.storedFileId,
            sha256: d.sha256Snapshot,
            s3VersionId: d.s3VersionIdSnapshot,
          })),
        })),
      };
      const bundleSha256 = createHash('sha256')
        .update(JSON.stringify(canonicalPayload))
        .digest('hex');

      const year = lock.authoritativeNowUtc.getUTCFullYear();
      const suffix = tender.referenceCode.slice(-4).replace(/[^A-Z0-9]/gi, 'X');
      const receiptCode = `RCPT-${year}-${suffix}-${randomBytes(3).toString('hex').toUpperCase()}`;

      await tx.proposalVersion.update({
        where: { id: activeVersion.id },
        data: {
          tenderVersionId: tenderVer.id,
          snapshotHash: bundleSha256,
          isImmutable: true,
          idempotencyKey,
          submittedByUserId: principal.userId,
          submittedAt: lock.authoritativeNowUtc,
        },
      });

      await tx.proposal.update({
        where: { id: proposalId },
        data: {
          status: 'SUBMITTED',
          acknowledgedTenderVersion: tender.currentVersion,
          lockVersion: { increment: 1 },
        },
      });

      await tx.submissionReceipt.create({
        data: {
          proposalVersionId: activeVersion.id,
          tenderId,
          vendorOrgId: orgId,
          receiptCode,
          bundleSha256,
          submittedAtUtc: lock.authoritativeNowUtc,
        },
      });

      await this.outboxService.enqueue(tx, {
        organizationId: orgId,
        topic: 'proposal.submitted',
        payloadJson: {
          tenderId,
          vendorOrgId: orgId,
          referenceCode: tender.referenceCode,
          receiptCode,
        },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'VENDOR',
          organizationId: orgId,
          action: 'PROPOSAL_SUBMITTED',
          resourceType: 'Proposal',
          resourceId: proposalId,
          requestId,
          metadataJson: {
            tenderId,
            referenceCode: tender.referenceCode,
            tenderVersion: tender.currentVersion,
            receiptCode,
            bundleSha256,
            summary: `Submitted binding proposal (${receiptCode}) for ${tender.referenceCode}.`,
          },
        },
        tx,
      );

      return proposalId;
    });

    const loaded = await this.prisma.proposal.findUniqueOrThrow({
      where: { id: resultProposalId },
      include: proposalInclude,
    });
    const serialized = this.serializeProposal(loaded);
    return {
      proposal: serialized,
      receipt: serialized.receipt!,
    };
  }

  async withdraw(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    proposalId: string,
    dto: WithdrawProposalDto,
    requestId: string,
  ) {
    const orgId = this.assertActiveVendorPrincipal(principal);

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      await this.assertActiveOrgStatus(tx, orgId);
      const lock = await this.txService.lockTenderAndCheckDeadline(tx, tenderId);

      const pRows = await tx.$queryRaw<Array<{ id: string; status: ProposalStatus }>>`
        SELECT id, status::text
        FROM proposals
        WHERE id = ${proposalId}::uuid
          AND tender_id = ${tenderId}::uuid
          AND vendor_org_id = ${orgId}::uuid
          AND deleted_at IS NULL
        FOR UPDATE
      `;
      const pRow = pRows[0];
      if (!pRow) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Proposal not found.' });
      }
      if (
        lock.status !== 'PUBLISHED' ||
        lock.authoritativeNowUtc.getTime() >= lock.submissionDeadlineUtc.getTime()
      ) {
        throw new ConflictException({
          errorCode: 'DEADLINE_PASSED',
          message: 'Withdrawals are permanently locked once the submission deadline passes.',
        });
      }
      if (pRow.status !== 'SUBMITTED') {
        throw new ConflictException({
          errorCode: 'INVALID_STATE_TRANSITION',
          message: `Only SUBMITTED proposals can be withdrawn (current status: ${pRow.status}).`,
        });
      }

      await tx.proposal.update({
        where: { id: proposalId },
        data: {
          status: 'WITHDRAWN',
          withdrawnAt: lock.authoritativeNowUtc,
          withdrawalReason: dto.reason?.trim() || null,
          lockVersion: { increment: 1 },
        },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'VENDOR',
          organizationId: orgId,
          action: 'PROPOSAL_WITHDRAWN',
          resourceType: 'Proposal',
          resourceId: proposalId,
          requestId,
          metadataJson: {
            tenderId,
            reason: dto.reason?.trim() ?? null,
            summary: `Withdrew submitted proposal prior to authoritative deadline.`,
          },
        },
        tx,
      );
    });

    const loaded = await this.prisma.proposal.findUniqueOrThrow({
      where: { id: proposalId },
      include: proposalInclude,
    });
    return this.serializeProposal(loaded);
  }

  async getSubmissionReceipt(
    principal: AuthenticatedPrincipal,
    tenderId: string,
    proposalId: string,
  ) {
    const proposal = await this.prisma.proposal.findFirst({
      where: { id: proposalId, tenderId, deletedAt: null },
      include: {
        tender: { select: { id: true, buyerOrgId: true, referenceCode: true } },
        versions: {
          where: { isImmutable: true },
          include: {
            tenderVersion: { select: { versionNumber: true } },
            receipt: true,
          },
          orderBy: { versionNumber: 'desc' },
          take: 1,
        },
      },
    });

    if (!proposal || !proposal.versions[0]?.receipt) {
      throw new NotFoundException({
        errorCode: 'NOT_FOUND',
        message: 'Submission receipt not found.',
      });
    }

    const isOwningVendor =
      principal.activeOrgType === 'VENDOR' && principal.activeOrgId === proposal.vendorOrgId;

    let isAuthorizedBuyerOfficerPostOpening = false;
    if (
      principal.activeOrgType === 'BUYER' &&
      principal.activeOrgId === proposal.tender.buyerOrgId &&
      principal.activeRole === 'PROCUREMENT_OFFICER'
    ) {
      const opening = await this.prisma.envelopeOpeningEvent.findFirst({
        where: {
          tenderId,
          envelopeType: { in: ['COMBINED', 'COVER_1_TECHNICAL'] },
        },
      });
      isAuthorizedBuyerOfficerPostOpening = Boolean(opening);
    }

    if (!isOwningVendor && !isAuthorizedBuyerOfficerPostOpening) {
      throw new NotFoundException({
        errorCode: 'NOT_FOUND',
        message: 'Submission receipt not found.',
      });
    }

    const ver = proposal.versions[0];
    const rcpt = ver.receipt!;
    return {
      id: rcpt.id,
      proposalVersionId: rcpt.proposalVersionId,
      tenderId: rcpt.tenderId,
      tenderReference: proposal.tender.referenceCode,
      vendorOrgId: rcpt.vendorOrgId,
      receiptCode: rcpt.receiptCode,
      bundleSha256: rcpt.bundleSha256,
      tenderVersion: ver.tenderVersion.versionNumber,
      submittedAtUtc: rcpt.submittedAtUtc.toISOString(),
    };
  }
}
