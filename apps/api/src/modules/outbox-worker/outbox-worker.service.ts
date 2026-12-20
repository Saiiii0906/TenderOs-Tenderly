import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RoleType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { DocumentScanService } from '../documents/document-scan.service';

@Injectable()
export class OutboxWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxWorkerService.name);
  private readonly workerId = `worker-${randomUUID().slice(0, 8)}`;
  private timer: NodeJS.Timeout | null = null;
  private isProcessing = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly outboxService: OutboxService,
    private readonly prisma: PrismaService,
    private readonly documentScanService: DocumentScanService,
  ) {}

  onModuleInit(): void {
    const enabled = this.configService.get<boolean>('OUTBOX_WORKER_ENABLED', true);
    const nodeEnv = this.configService.get<string>('NODE_ENV', 'development');
    if (!enabled || nodeEnv === 'test') {
      return;
    }
    this.timer = setInterval(() => {
      void this.processPendingBatch().catch((err) => {
        this.logger.warn(
          { err: err instanceof Error ? err.message : 'Outbox tick failed' },
          'Background outbox polling cycle error',
        );
      });
    }, 1000);
    this.timer.unref();
    this.logger.log(`Started OutboxWorkerService (${this.workerId})`);
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async processPendingBatch(batchSize = 10): Promise<number> {
    if (this.isProcessing) return 0;
    this.isProcessing = true;
    let processedCount = 0;

    try {
      const batch = await this.outboxService.claimPendingBatch(this.workerId, batchSize, 60);
      for (const evt of batch) {
        try {
          await this.dispatchEvent(evt.id, evt.topic, evt.organization_id, evt.payload_json);
          await this.outboxService.markDone(evt.id, this.workerId);
          processedCount += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unknown outbox handler error';
          this.logger.warn({ eventId: evt.id, topic: evt.topic, err: msg }, 'Outbox job failed');
          await this.outboxService.markFailedWithBackoff(evt.id, this.workerId, evt.attempts, msg);
        }
      }
      return processedCount;
    } finally {
      this.isProcessing = false;
    }
  }

  private async dispatchEvent(
    eventId: string,
    topic: string,
    _organizationId: string | null,
    payload: Record<string, unknown>,
  ): Promise<void> {
    if (topic === 'document.scan.requested') {
      const fileId = typeof payload.fileId === 'string' ? payload.fileId : '';
      if (!fileId) throw new Error('Missing fileId on document.scan.requested');
      await this.documentScanService.processScanJob(fileId, eventId);
      return;
    }

    if (topic === 'tender.published') {
      const tenderId = String(payload.tenderId ?? '');
      const referenceCode = String(payload.referenceCode ?? '');
      const title = String(payload.title ?? '');
      const recipientIds = await this.findActiveUsersByOrgType('VENDOR');
      await this.createDeduplicatedNotifications(eventId, recipientIds, {
        organizationId: null,
        eventType: 'TENDER_PUBLISHED',
        title: `New Opportunity Published: ${referenceCode}`,
        body: `${title} is now open in the Public Tender Catalog.`,
        linkPath: `/tenders/${tenderId}`,
      });
      return;
    }

    if (topic === 'tender.amended') {
      const tenderId = String(payload.tenderId ?? '');
      const referenceCode = String(payload.referenceCode ?? '');
      const versionNumber = Number(payload.versionNumber ?? 2);
      const summary = String(payload.summary ?? '');
      const extensionApplied = Boolean(payload.extensionApplied);
      const mandatoryRuleTriggered = Boolean(payload.mandatoryRuleTriggered);
      const extensionHours = Number(payload.extensionHours ?? 72);
      const recipientIds = await this.findVendorRecipientsForTender(tenderId);
      const bodySuffix = mandatoryRuleTriggered
        ? ` (Mandatory ${extensionHours}h substantive amendment deadline extension applied.)`
        : extensionApplied
          ? ' (Submission deadline extended.)'
          : '';
      await this.createDeduplicatedNotifications(eventId, recipientIds, {
        organizationId: null,
        eventType: 'TENDER_AMENDED',
        title: `Amendment v${versionNumber} Published: ${referenceCode}`,
        body: `${summary}${bodySuffix}`,
        linkPath: `/tenders/${tenderId}`,
      });
      return;
    }

    if (topic === 'tender.cancelled') {
      const tenderId = String(payload.tenderId ?? '');
      const referenceCode = String(payload.referenceCode ?? '');
      const reason = String(payload.reason ?? '');
      const recipientIds = await this.findVendorRecipientsForTender(tenderId);
      await this.createDeduplicatedNotifications(eventId, recipientIds, {
        organizationId: null,
        eventType: 'TENDER_CANCELLED',
        title: `Tender Cancelled: ${referenceCode}`,
        body: reason,
        linkPath: `/tenders/${tenderId}`,
      });
      return;
    }

    if (topic === 'tender.clarification.submitted') {
      const tenderId = String(payload.tenderId ?? '');
      const buyerOrgId = String(payload.buyerOrgId ?? '');
      const referenceCode = String(payload.referenceCode ?? '');
      const anonymizedLabel = String(payload.anonymizedLabel ?? 'Vendor Query');
      const recipientIds = await this.findOrgRoleUsers(buyerOrgId, ['PROCUREMENT_OFFICER']);
      await this.createDeduplicatedNotifications(eventId, recipientIds, {
        organizationId: buyerOrgId,
        eventType: 'CLARIFICATION_SUBMITTED',
        title: `New Pre-Bid Query (${anonymizedLabel}) on ${referenceCode}`,
        body: `Review and publish an official response in Buyer Clarifications.`,
        linkPath: `/buyer/tenders/${tenderId}/clarifications`,
      });
      return;
    }

    if (topic === 'tender.clarification.answered') {
      const tenderId = String(payload.tenderId ?? '');
      const referenceCode = String(payload.referenceCode ?? '');
      const anonymizedLabel = String(payload.anonymizedLabel ?? 'Vendor Query');
      const askingUserId = typeof payload.askingUserId === 'string' ? [payload.askingUserId] : [];
      const vendorRecipients = await this.findVendorRecipientsForTender(tenderId);
      const allRecipients = Array.from(new Set([...askingUserId, ...vendorRecipients]));
      await this.createDeduplicatedNotifications(eventId, allRecipients, {
        organizationId: null,
        eventType: 'CLARIFICATION_ANSWERED',
        title: `Official Clarification Published: ${referenceCode}`,
        body: `An official answer to ${anonymizedLabel} is now visible on the tender Q&A tab.`,
        linkPath: `/tenders/${tenderId}`,
      });
      return;
    }
  }

  private async findActiveUsersByOrgType(orgType: 'BUYER' | 'VENDOR'): Promise<string[]> {
    const memberships = await this.prisma.membership.findMany({
      where: {
        status: 'ACTIVE',
        organization: { orgType, status: 'ACTIVE' },
        user: { status: 'ACTIVE' },
      },
      select: { userId: true },
    });
    return Array.from(new Set(memberships.map((m) => m.userId)));
  }

  private async findOrgRoleUsers(organizationId: string, roles: RoleType[]): Promise<string[]> {
    if (!organizationId) return [];
    const memberships = await this.prisma.membership.findMany({
      where: {
        organizationId,
        status: 'ACTIVE',
        user: { status: 'ACTIVE' },
        roleAssignments: { some: { active: true, role: { in: roles } } },
      },
      select: { userId: true },
    });
    return Array.from(new Set(memberships.map((m) => m.userId)));
  }

  private async findVendorRecipientsForTender(tenderId: string): Promise<string[]> {
    const [proposals, questions] = await Promise.all([
      this.prisma.proposal.findMany({
        where: { tenderId, status: { in: ['DRAFT', 'SUBMITTED', 'UNDER_EVALUATION'] } },
        select: { vendorOrgId: true },
      }),
      this.prisma.clarificationQuestion.findMany({
        where: { tenderId },
        select: { vendorOrgId: true },
      }),
    ]);

    const participatingOrgIds = Array.from(
      new Set([...proposals.map((p) => p.vendorOrgId), ...questions.map((q) => q.vendorOrgId)]),
    );

    if (participatingOrgIds.length === 0) {
      return this.findActiveUsersByOrgType('VENDOR');
    }

    const memberships = await this.prisma.membership.findMany({
      where: {
        organizationId: { in: participatingOrgIds },
        status: 'ACTIVE',
        user: { status: 'ACTIVE' },
      },
      select: { userId: true },
    });
    return Array.from(new Set(memberships.map((m) => m.userId)));
  }

  private async createDeduplicatedNotifications(
    eventId: string,
    recipientUserIds: string[],
    details: {
      organizationId: string | null;
      eventType: string;
      title: string;
      body: string;
      linkPath: string;
    },
  ): Promise<void> {
    if (recipientUserIds.length === 0) return;
    await this.prisma.notification.createMany({
      data: recipientUserIds.map((userId) => ({
        recipientUserId: userId,
        organizationId: details.organizationId,
        eventType: details.eventType,
        title: details.title,
        body: details.body,
        linkPath: details.linkPath,
        dedupeKey: `outbox:${eventId}:${userId}`,
      })),
      skipDuplicates: true,
    });
  }
}
