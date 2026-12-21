import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { S3StorageService } from '../../infrastructure/storage/s3-storage.service';
import { TransactionService } from '../../infrastructure/transactions/transaction.service';
import { AuditService } from '../audit/audit.service';
import { MalwareScannerService } from './malware-scanner.service';

@Injectable()
export class DocumentScanService {
  private readonly logger = new Logger(DocumentScanService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly txService: TransactionService,
    private readonly s3Service: S3StorageService,
    private readonly scanner: MalwareScannerService,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Executes version-pinned staging scan -> magic-byte & AV verdict -> immutable clean/ copy.
   * Never marks an unscanned, mismatched, or failing object AVAILABLE.
   */
  async processScanJob(fileId: string, correlationId = 'outbox-scan-worker'): Promise<void> {
    const file = await this.prisma.storedFile.findUnique({ where: { id: fileId } });
    if (!file) {
      this.logger.warn({ fileId }, 'StoredFile no longer exists for scan job');
      return;
    }

    if (
      file.status === 'AVAILABLE' ||
      file.status === 'QUARANTINED' ||
      file.status === 'REJECTED'
    ) {
      return;
    }

    const stagingObj = await this.s3Service.getObjectWithVersion(file.s3Key, file.s3VersionId);
    if (!stagingObj) {
      throw new Error(`Staging object missing in S3 at ${file.s3Key}`);
    }

    const sha256Checksum = createHash('sha256').update(stagingObj.buffer).digest('hex');

    if (stagingObj.contentLength !== Number(file.byteSize)) {
      await this.txService.withTenantTransaction(file.organizationId, async (tx) => {
        await tx.storedFile.update({
          where: { id: file.id },
          data: {
            status: 'REJECTED',
            sha256Checksum,
            scannedAt: new Date(),
            rejectionReason: 'Staging object length does not match confirmed byte size.',
          },
        });
        await this.auditService.append(
          {
            actorUserId: file.uploadedByUserId,
            actorRole: 'SYSTEM',
            organizationId: file.organizationId,
            action: 'DOCUMENT_SCAN_REJECTED',
            resourceType: 'StoredFile',
            resourceId: file.id,
            requestId: correlationId,
            metadataJson: {
              summary: `Rejected ${file.originalFilename} due to staging size mismatch.`,
            },
          },
          tx,
        );
      });
      return;
    }

    const ext = file.originalFilename.split('.').pop()?.toLowerCase() ?? '';
    const outcome = await this.scanner.scanBuffer(stagingObj.buffer, ext);

    if (outcome.verdict === 'REJECTED' || outcome.verdict === 'QUARANTINED') {
      const nextStatus = outcome.verdict;
      await this.txService.withTenantTransaction(file.organizationId, async (tx) => {
        await tx.storedFile.update({
          where: { id: file.id },
          data: {
            status: nextStatus,
            detectedMime: outcome.detectedMime,
            sha256Checksum,
            scannedAt: new Date(),
            rejectionReason: outcome.reason,
          },
        });
        await this.auditService.append(
          {
            actorUserId: file.uploadedByUserId,
            actorRole: 'SYSTEM',
            organizationId: file.organizationId,
            action:
              nextStatus === 'QUARANTINED' ? 'DOCUMENT_SCAN_QUARANTINED' : 'DOCUMENT_SCAN_REJECTED',
            resourceType: 'StoredFile',
            resourceId: file.id,
            requestId: correlationId,
            metadataJson: {
              detectedMime: outcome.detectedMime,
              reason: outcome.reason,
              summary: `${nextStatus} ${file.originalFilename}: ${outcome.reason}`,
            },
          },
          tx,
        );
      });
      return;
    }

    // Version-pinned copy into immutable clean/ prefix so reused staging PUT URLs cannot tamper
    const cleanKey = `clean/${file.organizationId}/${file.id}.${ext}`;
    const pinnedSourceVersion = stagingObj.versionId ?? file.s3VersionId;
    const copied = await this.s3Service.copyToCleanZone(file.s3Key, cleanKey, pinnedSourceVersion);

    await this.txService.withTenantTransaction(file.organizationId, async (tx) => {
      await tx.storedFile.update({
        where: { id: file.id },
        data: {
          status: 'AVAILABLE',
          s3Key: cleanKey,
          s3VersionId: copied.versionId ?? pinnedSourceVersion ?? null,
          detectedMime: outcome.detectedMime,
          sha256Checksum,
          scannedAt: new Date(),
          rejectionReason: null,
        },
      });
      await this.auditService.append(
        {
          actorUserId: file.uploadedByUserId,
          actorRole: 'SYSTEM',
          organizationId: file.organizationId,
          action: 'DOCUMENT_SCAN_PASSED',
          resourceType: 'StoredFile',
          resourceId: file.id,
          requestId: correlationId,
          metadataJson: {
            detectedMime: outcome.detectedMime,
            sha256Checksum,
            summary: `Scanned cleanly and pinned to clean/${file.originalFilename}`,
          },
        },
        tx,
      );
    });
  }
}
