import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface EnqueueOutboxInput {
  organizationId: string | null;
  topic: string;
  payloadJson: Record<string, unknown>;
  runAt?: Date;
}

@Injectable()
export class OutboxService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Appends an outbox event atomically inside an active domain transaction.
   * Zero dual-write risk: rolls back cleanly if the domain transaction fails.
   */
  async enqueue(tx: Prisma.TransactionClient, input: EnqueueOutboxInput) {
    return tx.outboxEvent.create({
      data: {
        organizationId: input.organizationId,
        topic: input.topic,
        payloadJson: input.payloadJson as Prisma.InputJsonValue,
        status: 'PENDING',
        attempts: 0,
        runAt: input.runAt ?? new Date(),
      },
    });
  }

  /**
   * Claims up to `batchSize` eligible PENDING events using PostgreSQL
   * `FOR UPDATE SKIP LOCKED` with a lease expiration for worker crash recovery.
   */
  async claimPendingBatch(workerId: string, batchSize = 10, leaseSeconds = 60) {
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        organization_id: string | null;
        topic: string;
        payload_json: Record<string, unknown>;
        attempts: number;
      }>
    >`
      WITH candidate AS (
        SELECT id
        FROM outbox_events
        WHERE (
          (status = 'PENDING' AND run_at <= clock_timestamp())
          OR (status = 'PROCESSING' AND locked_until IS NOT NULL AND locked_until < clock_timestamp())
        )
        ORDER BY run_at ASC
        LIMIT ${batchSize}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE outbox_events e
      SET
        status = 'PROCESSING',
        attempts = e.attempts + 1,
        locked_by = ${workerId},
        locked_until = clock_timestamp() + (${leaseSeconds} || ' seconds')::interval
      FROM candidate
      WHERE e.id = candidate.id
      RETURNING e.id, e.organization_id, e.topic, e.payload_json, e.attempts
    `;
    return rows;
  }

  async markDone(eventId: string, workerId: string): Promise<boolean> {
    const res = await this.prisma.outboxEvent.updateMany({
      where: { id: eventId, status: 'PROCESSING', lockedBy: workerId },
      data: { status: 'DONE', lockedBy: null, lockedUntil: null },
    });
    return res.count === 1;
  }

  /**
   * Exponential backoff (10s * 2^(attempts-1)), transitioning to DEAD_LETTER
   * once maxAttempts (default 5) is exhausted. Scoped to current worker claim.
   */
  async markFailedWithBackoff(
    eventId: string,
    workerId: string,
    attempts: number,
    errorMsg: string,
    maxAttempts = 5,
  ): Promise<'PENDING' | 'DEAD_LETTER' | 'STALE_LEASE'> {
    if (attempts >= maxAttempts) {
      const res = await this.prisma.outboxEvent.updateMany({
        where: { id: eventId, status: 'PROCESSING', lockedBy: workerId },
        data: {
          status: 'DEAD_LETTER',
          lastError: errorMsg.slice(0, 500),
          lockedBy: null,
          lockedUntil: null,
        },
      });
      return res.count === 1 ? 'DEAD_LETTER' : 'STALE_LEASE';
    }
    const backoffSeconds = Math.min(3600, 10 * Math.pow(2, Math.max(0, attempts - 1)));
    const res = await this.prisma.outboxEvent.updateMany({
      where: { id: eventId, status: 'PROCESSING', lockedBy: workerId },
      data: {
        status: 'PENDING',
        lastError: errorMsg.slice(0, 500),
        runAt: new Date(Date.now() + backoffSeconds * 1000),
        lockedBy: null,
        lockedUntil: null,
      },
    });
    return res.count === 1 ? 'PENDING' : 'STALE_LEASE';
  }
}
