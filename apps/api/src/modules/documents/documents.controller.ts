import {
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Body } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { FileVisibilityScope } from '@prisma/client';
import { IsEnum, IsInt, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { randomUUID } from 'node:crypto';
import {
  CurrentUser,
  DenyPlatformAdmin,
  OptionalUser,
  Public,
  RequestWithPrincipal,
  RequireActiveOrg,
  Roles,
} from '../../common/decorators/auth.decorators';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { S3StorageService } from '../../infrastructure/storage/s3-storage.service';
import { TransactionService } from '../../infrastructure/transactions/transaction.service';
import { AuditService } from '../audit/audit.service';

const MAX_UPLOAD_BYTES = 26_214_400; // 25 MB
const ALLOWED_EXTENSIONS = new Set(['pdf', 'docx', 'xlsx', 'csv']);
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/csv',
  'application/csv',
]);

class RequestUploadDto {
  @ApiProperty({ example: 'iso-27001-certificate.pdf' })
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  originalFilename!: string;

  @ApiProperty({ example: 'application/pdf' })
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  declaredMime!: string;

  @ApiProperty({ example: 102400, maximum: MAX_UPLOAD_BYTES })
  @IsInt()
  @Min(1)
  @Max(MAX_UPLOAD_BYTES)
  byteSize!: number;

  @ApiProperty({ enum: FileVisibilityScope })
  @IsEnum(FileVisibilityScope)
  visibilityScope!: FileVisibilityScope;
}

@ApiTags('Documents (Private S3 Foundation)')
@ApiBearerAuth()
@DenyPlatformAdmin()
@Controller('documents')
export class DocumentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly txService: TransactionService,
    private readonly s3Service: S3StorageService,
    private readonly outboxService: OutboxService,
    private readonly auditService: AuditService,
  ) {}

  private assertScopeRoleCompatibility(
    principal: AuthenticatedPrincipal,
    scope: FileVisibilityScope,
  ): void {
    const role = principal.activeRole;
    if (scope === 'PUBLIC_TENDER' || scope === 'PRIVATE_TENDER_DRAFT') {
      if (role !== 'PROCUREMENT_OFFICER' || principal.activeOrgType !== 'BUYER') {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_UPLOAD_SCOPE',
          message: 'Only Buyer Procurement Officers may upload tender documents.',
        });
      }
      return;
    }

    if (principal.activeOrgType !== 'VENDOR' || (role !== 'VENDOR' && role !== 'ORG_ADMIN')) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_UPLOAD_SCOPE',
        message: 'Only Vendor organization members may upload compliance or proposal documents.',
      });
    }
  }

  private serializeFile(f: {
    id: string;
    organizationId: string;
    originalFilename: string;
    declaredMime: string;
    byteSize: bigint;
    status: string;
    visibilityScope: string;
    sha256Checksum: string | null;
    s3VersionId: string | null;
    expiresAt: Date | null;
    rejectionReason: string | null;
    createdAt: Date;
  }) {
    return {
      id: f.id,
      organizationId: f.organizationId,
      originalFilename: f.originalFilename,
      declaredMime: f.declaredMime,
      byteSize: Number(f.byteSize),
      status: f.status,
      visibilityScope: f.visibilityScope,
      sha256Checksum: f.sha256Checksum ?? undefined,
      s3VersionId: f.s3VersionId ?? undefined,
      expiresAt: f.expiresAt?.toISOString(),
      rejectionReason: f.rejectionReason ?? undefined,
      createdAt: f.createdAt.toISOString(),
    };
  }

  @Post('upload-requests')
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER', 'VENDOR', 'ORG_ADMIN')
  @ApiOperation({ summary: 'Validate metadata and issue short-lived S3 staging presigned PUT URL' })
  async requestUpload(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body() dto: RequestUploadDto,
    @Req() req: RequestWithPrincipal,
  ) {
    this.assertScopeRoleCompatibility(principal, dto.visibilityScope);

    const ext = dto.originalFilename.split('.').pop()?.toLowerCase() ?? '';
    if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIME_TYPES.has(dto.declaredMime.toLowerCase())) {
      throw new UnprocessableEntityException({
        errorCode: 'UNSUPPORTED_FILE_TYPE',
        message: 'Only PDF, DOCX, XLSX, and CSV documents are accepted.',
      });
    }

    const fileId = randomUUID();
    const orgId = principal.activeOrgId!;
    const stagingKey = `staging/${orgId}/${fileId}.${ext}`;
    const bucket = this.s3Service.getBucket();

    const file = await this.txService.withTenantTransaction(orgId, async (tx) => {
      const created = await tx.storedFile.create({
        data: {
          id: fileId,
          organizationId: orgId,
          uploadedByUserId: principal.userId,
          s3Bucket: bucket,
          s3Key: stagingKey,
          originalFilename: dto.originalFilename.replace(/[/\\]/g, '_'),
          declaredMime: dto.declaredMime.toLowerCase(),
          byteSize: BigInt(dto.byteSize),
          status: 'PENDING_UPLOAD',
          visibilityScope: dto.visibilityScope,
        },
      });
      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'VENDOR',
          organizationId: orgId,
          action: 'DOCUMENT_UPLOAD_REQUESTED',
          resourceType: 'StoredFile',
          resourceId: created.id,
          requestId: req.requestId ?? 'unknown',
          metadataJson: {
            visibilityScope: dto.visibilityScope,
            byteSize: dto.byteSize,
            summary: `Issued staging upload URL for ${created.originalFilename}`,
          },
        },
        tx,
      );
      return created;
    });

    const presignedPutUrl = await this.s3Service.createPresignedUploadUrl({
      key: stagingKey,
      contentType: dto.declaredMime.toLowerCase(),
      contentLength: dto.byteSize,
      expiresInSeconds: 300,
    });

    return {
      file: this.serializeFile(file),
      presignedPutUrl,
      expiresInSeconds: 300,
    };
  }

  @Post(':fileId/confirm')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER', 'VENDOR', 'ORG_ADMIN')
  @ApiOperation({
    summary: 'Confirm staged S3 object size and queue malware scanning outbox event',
  })
  async confirmUpload(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
    @Req() req: RequestWithPrincipal,
  ) {
    const orgId = principal.activeOrgId!;
    const file = await this.prisma.storedFile.findUnique({ where: { id: fileId } });

    if (!file || file.organizationId !== orgId) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Stored file not found.' });
    }
    if (file.status !== 'PENDING_UPLOAD') {
      throw new ConflictException({
        errorCode: 'INVALID_FILE_STATE',
        message: `File cannot be confirmed from status ${file.status}.`,
      });
    }

    const head = await this.s3Service.headObject(file.s3Key);
    if (!head) {
      throw new ConflictException({
        errorCode: 'OBJECT_NOT_IN_STAGING',
        message: 'Uploaded object was not found in private staging storage.',
      });
    }
    if (head.contentLength !== Number(file.byteSize)) {
      throw new BadRequestException({
        errorCode: 'BYTE_SIZE_MISMATCH',
        message: 'Uploaded object size does not match declared metadata.',
      });
    }

    const updated = await this.txService.withTenantTransaction(orgId, async (tx) => {
      // Phase 5 stays in UPLOADED/SCANNING quarantine until Phase 6 connects scanner worker
      const next = await tx.storedFile.update({
        where: { id: file.id },
        data: {
          status: 'SCANNING',
          s3VersionId: head.versionId ?? null,
        },
      });
      await this.outboxService.enqueue(tx, {
        organizationId: orgId,
        topic: 'document.scan.requested',
        payloadJson: {
          fileId: next.id,
          s3Key: next.s3Key,
          s3VersionId: next.s3VersionId,
        },
      });
      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'VENDOR',
          organizationId: orgId,
          action: 'DOCUMENT_UPLOAD_CONFIRMED',
          resourceType: 'StoredFile',
          resourceId: next.id,
          requestId: req.requestId ?? 'unknown',
          metadataJson: {
            summary: `Confirmed staging upload; quarantined pending scan (${next.originalFilename})`,
          },
        },
        tx,
      );
      return next;
    });

    return this.serializeFile(updated);
  }

  private async isPublishedPublicDocument(fileId: string): Promise<boolean> {
    const link = await this.prisma.tenderDocument.findFirst({
      where: {
        storedFileId: fileId,
        isPublic: true,
        tenderVersion: {
          tender: {
            status: { not: 'DRAFT' },
            deletedAt: null,
          },
        },
      },
      select: { id: true },
    });
    return Boolean(link);
  }

  @Post(':fileId/retry-scan')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER', 'VENDOR', 'ORG_ADMIN')
  @ApiOperation({ summary: 'Retry scan outbox dispatch for own stuck UPLOADED/SCANNING file' })
  async retryScan(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
    @Req() req: RequestWithPrincipal,
  ) {
    const orgId = principal.activeOrgId!;
    const file = await this.prisma.storedFile.findUnique({ where: { id: fileId } });
    if (!file || file.organizationId !== orgId) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Stored file not found.' });
    }
    if (file.status === 'QUARANTINED' || file.status === 'REJECTED') {
      throw new ConflictException({
        errorCode: 'FILE_QUARANTINED',
        message:
          'Quarantined or rejected files cannot be re-scanned in place; upload a replacement.',
      });
    }
    if (file.status !== 'UPLOADED' && file.status !== 'SCANNING') {
      throw new ConflictException({
        errorCode: 'INVALID_FILE_STATE',
        message: `Retry is unavailable for status ${file.status}.`,
      });
    }

    const updated = await this.txService.withTenantTransaction(orgId, async (tx) => {
      const res = await tx.storedFile.updateMany({
        where: { id: file.id, status: { in: ['UPLOADED', 'SCANNING'] } },
        data: { status: 'SCANNING' },
      });
      if (res.count !== 1) {
        throw new ConflictException({
          errorCode: 'INVALID_FILE_STATE',
          message: 'File scan state changed before retry could enqueue.',
        });
      }
      const next = await tx.storedFile.findUniqueOrThrow({ where: { id: file.id } });
      await this.outboxService.enqueue(tx, {
        organizationId: orgId,
        topic: 'document.scan.requested',
        payloadJson: {
          fileId: next.id,
          s3Key: next.s3Key,
          s3VersionId: next.s3VersionId,
        },
      });
      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'VENDOR',
          organizationId: orgId,
          action: 'DOCUMENT_SCAN_RETRIED',
          resourceType: 'StoredFile',
          resourceId: next.id,
          requestId: req.requestId ?? 'unknown',
          metadataJson: { summary: `Re-queued malware scan for ${next.originalFilename}` },
        },
        tx,
      );
      return next;
    });

    return this.serializeFile(updated);
  }

  private async authorizeBuyerProposalDocument(
    principal: AuthenticatedPrincipal,
    fileId: string,
    throwOnLocked: boolean,
  ): Promise<boolean> {
    if (
      principal.activeOrgType !== 'BUYER' ||
      !principal.activeOrgId ||
      (principal.activeRole !== 'PROCUREMENT_OFFICER' && principal.activeRole !== 'EVALUATOR')
    ) {
      return false;
    }

    const proposalDocs = await this.prisma.proposalDocument.findMany({
      where: {
        storedFileId: fileId,
        proposalEnvelope: {
          proposalVersion: {
            proposal: {
              deletedAt: null,
              status: { in: ['UNDER_EVALUATION', 'SELECTED', 'UNSUCCESSFUL', 'SUBMITTED'] },
              tender: {
                buyerOrgId: principal.activeOrgId,
                deletedAt: null,
                status: { in: ['EVALUATION', 'AWARDED'] },
              },
            },
          },
        },
      },
      include: {
        proposalEnvelope: {
          include: {
            proposalVersion: {
              include: {
                proposal: { select: { tenderId: true, status: true } },
              },
            },
          },
        },
      },
    });

    if (proposalDocs.length === 0) {
      return false;
    }

    const first = proposalDocs[0];
    const tenderId = first.proposalEnvelope.proposalVersion.proposal.tenderId;

    if (principal.activeRole === 'EVALUATOR') {
      const assignment = await this.prisma.evaluatorAssignment.findFirst({
        where: {
          tenderId,
          membership: {
            userId: principal.userId,
            organizationId: principal.activeOrgId,
            status: 'ACTIVE',
          },
        },
      });
      if (!assignment) {
        return false;
      }
      if (assignment.status !== 'COI_CLEARED') {
        if (throwOnLocked) {
          throw new ForbiddenException({
            errorCode: 'COI_REQUIRED',
            message: 'Declare No Conflict of Interest before accessing proposal documents.',
          });
        }
        return false;
      }
    }

    const allowedDoc = proposalDocs.find((d) => {
      const env = d.proposalEnvelope;
      if (env.envelopeType === 'COMBINED') return env.sealState === 'OPENED_COMBINED';
      if (env.envelopeType === 'COVER_1_TECHNICAL') return env.sealState === 'OPENED_TECHNICAL';
      if (env.envelopeType === 'COVER_2_FINANCIAL') return env.sealState === 'OPENED_FINANCIAL';
      return false;
    });

    if (!allowedDoc) {
      if (throwOnLocked) {
        const isCover2 = proposalDocs.some(
          (d) => d.proposalEnvelope.envelopeType === 'COVER_2_FINANCIAL',
        );
        throw new ForbiddenException({
          errorCode: 'ENVELOPE_LOCKED',
          message: isCover2
            ? 'Cover 2 Financial documents remain sealed until technical qualification and financial opening complete.'
            : 'Proposal envelope must be formally opened before downloading attached documents.',
        });
      }
      return false;
    }

    return true;
  }

  @Public()
  @Get()
  @ApiOperation({
    summary: 'List authorized own files or published public tender files (?ids=...)',
  })
  async listOwnDocuments(
    @OptionalUser() principal: AuthenticatedPrincipal | undefined,
    @Query('ids') ids?: string,
  ) {
    const hasFilter = ids !== undefined;
    const idList = hasFilter
      ? ids
          .split(',')
          .map((s) => s.trim())
          .filter((s) => /^[0-9a-f-]{36}$/i.test(s))
      : undefined;

    if (hasFilter && (!idList || idList.length === 0)) {
      return [];
    }

    const orgId = principal?.activeOrgId;
    const isBuyerEvaluator =
      principal?.activeOrgType === 'BUYER' && principal?.activeRole === 'EVALUATOR';

    if (!principal || !orgId) {
      if (!hasFilter || !idList) {
        return [];
      }
      const files = await this.prisma.storedFile.findMany({
        where: {
          id: { in: idList },
          visibilityScope: 'PUBLIC_TENDER',
          status: 'AVAILABLE',
          tenderDocuments: {
            some: {
              isPublic: true,
              tenderVersion: { tender: { status: { not: 'DRAFT' }, deletedAt: null } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      });
      return files.map((f) => this.serializeFile(f));
    }

    if (hasFilter && idList) {
      const ownOrPublic = await this.prisma.storedFile.findMany({
        where: {
          id: { in: idList },
          OR: [
            ...(isBuyerEvaluator ? [] : [{ organizationId: orgId }]),
            {
              visibilityScope: 'PUBLIC_TENDER',
              status: 'AVAILABLE',
              tenderDocuments: {
                some: {
                  isPublic: true,
                  tenderVersion: { tender: { status: { not: 'DRAFT' }, deletedAt: null } },
                },
              },
            },
          ],
        },
        orderBy: { createdAt: 'desc' },
      });

      const foundIds = new Set(ownOrPublic.map((f) => f.id));
      const remainingIds = idList.filter((id) => !foundIds.has(id));
      const extraAuthorized: typeof ownOrPublic = [];

      if (remainingIds.length > 0 && principal.activeOrgType === 'BUYER') {
        const candidates = await this.prisma.storedFile.findMany({
          where: { id: { in: remainingIds } },
        });
        for (const candidate of candidates) {
          if (
            candidate.status === 'AVAILABLE' &&
            (await this.authorizeBuyerProposalDocument(principal, candidate.id, false))
          ) {
            extraAuthorized.push(candidate);
          } else if (
            isBuyerEvaluator &&
            candidate.organizationId === orgId &&
            (await this.isAssignedTenderDocument(principal, candidate.id))
          ) {
            extraAuthorized.push(candidate);
          }
        }
      }

      return [...ownOrPublic, ...extraAuthorized].map((f) => this.serializeFile(f));
    }

    if (isBuyerEvaluator) {
      const files = await this.prisma.storedFile.findMany({
        where: {
          organizationId: orgId,
          tenderDocuments: {
            some: {
              tenderVersion: {
                tender: {
                  deletedAt: null,
                  evaluatorAssignments: {
                    some: {
                      status: { not: 'RECUSED' },
                      membership: {
                        userId: principal.userId,
                        organizationId: orgId,
                        status: 'ACTIVE',
                      },
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });
      return files.map((f) => this.serializeFile(f));
    }

    const files = await this.prisma.storedFile.findMany({
      where: {
        organizationId: orgId,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return files.map((f) => this.serializeFile(f));
  }

  private async isAssignedTenderDocument(
    principal: AuthenticatedPrincipal,
    fileId: string,
  ): Promise<boolean> {
    if (!principal.activeOrgId) return false;
    const match = await this.prisma.tenderDocument.findFirst({
      where: {
        storedFileId: fileId,
        tenderVersion: {
          tender: {
            buyerOrgId: principal.activeOrgId,
            deletedAt: null,
            evaluatorAssignments: {
              some: {
                status: { not: 'RECUSED' },
                membership: {
                  userId: principal.userId,
                  organizationId: principal.activeOrgId,
                  status: 'ACTIVE',
                },
              },
            },
          },
        },
      },
      select: { id: true },
    });
    return Boolean(match);
  }

  @Get(':fileId/status')
  @RequireActiveOrg()
  @Roles('PROCUREMENT_OFFICER', 'EVALUATOR', 'VENDOR', 'ORG_ADMIN')
  @ApiOperation({ summary: 'Check processing/scan status of authorized file' })
  async getStatus(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
  ) {
    const file = await this.prisma.storedFile.findUnique({ where: { id: fileId } });
    if (!file) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Stored file not found.' });
    }
    const isBuyerEvaluator =
      principal.activeOrgType === 'BUYER' && principal.activeRole === 'EVALUATOR';
    const isOwner =
      file.organizationId === principal.activeOrgId &&
      (!isBuyerEvaluator || (await this.isAssignedTenderDocument(principal, file.id)));
    const isPublicPublished =
      file.visibilityScope === 'PUBLIC_TENDER' &&
      file.status === 'AVAILABLE' &&
      (await this.isPublishedPublicDocument(file.id));
    if (!isOwner && !isPublicPublished) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Stored file not found.' });
    }
    return this.serializeFile(file);
  }

  @Public()
  @Post(':fileId/download-url')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store, private')
  @ApiOperation({
    summary: 'Issue short-lived (90s) presigned download URL strictly when AVAILABLE',
  })
  async createDownloadUrl(
    @OptionalUser() principal: AuthenticatedPrincipal | undefined,
    @Param('fileId', new ParseUUIDPipe()) fileId: string,
    @Req() req: RequestWithPrincipal,
  ) {
    const file = await this.prisma.storedFile.findUnique({ where: { id: fileId } });
    if (!file) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Stored file not found.' });
    }

    const isBuyerEvaluator =
      principal?.activeOrgType === 'BUYER' && principal?.activeRole === 'EVALUATOR';
    const isOwner = Boolean(
      principal?.activeOrgId &&
      file.organizationId === principal.activeOrgId &&
      (!isBuyerEvaluator || (await this.isAssignedTenderDocument(principal, file.id))),
    );
    const isPublicCandidate = file.visibilityScope === 'PUBLIC_TENDER';

    if (!isOwner) {
      if (isPublicCandidate) {
        if (file.status !== 'AVAILABLE' || !(await this.isPublishedPublicDocument(file.id))) {
          throw new NotFoundException({
            errorCode: 'NOT_FOUND',
            message: 'Stored file not found.',
          });
        }
      } else {
        const isProposalCandidate =
          file.visibilityScope === 'PROPOSAL_COVER_1' ||
          file.visibilityScope === 'PROPOSAL_COVER_2' ||
          file.visibilityScope === 'VENDOR_VAULT';
        if (!principal || !isProposalCandidate) {
          throw new NotFoundException({
            errorCode: 'NOT_FOUND',
            message: 'Stored file not found.',
          });
        }
        const authorizedBuyerProposal = await this.authorizeBuyerProposalDocument(
          principal,
          file.id,
          true,
        );
        if (!authorizedBuyerProposal) {
          throw new NotFoundException({
            errorCode: 'NOT_FOUND',
            message: 'Stored file not found.',
          });
        }
      }
    }

    if (file.status !== 'AVAILABLE') {
      throw new ForbiddenException({
        errorCode: 'FILE_NOT_AVAILABLE',
        message: `Document download blocked: current scan state is ${file.status}.`,
      });
    }

    const downloadUrl = await this.s3Service.createPresignedDownloadUrl({
      key: file.s3Key,
      originalFilename: file.originalFilename,
      versionId: file.s3VersionId,
      expiresInSeconds: 90,
    });

    await this.auditService.append({
      actorUserId: principal?.userId ?? null,
      actorRole: principal?.activeRole ?? 'SYSTEM',
      organizationId: principal?.activeOrgId ?? file.organizationId,
      action: 'DOCUMENT_DOWNLOAD_AUTHORIZED',
      resourceType: 'StoredFile',
      resourceId: file.id,
      requestId: req.requestId ?? 'unknown',
      metadataJson: { summary: `Authorized 90s download URL for ${file.originalFilename}` },
    });

    return {
      downloadUrl,
      expiresInSeconds: 90,
    };
  }
}
