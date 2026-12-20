import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface DeadlineCheckResult {
  authoritativeNowUtc: Date;
  submissionDeadlineUtc: Date;
  currentVersion: number;
  status: string;
}

@Injectable()
export class TransactionService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Executes callback inside an ACID transaction, setting transaction-local
   * PostgreSQL tenant context (`app.current_org_id`) and lock timeout (`3000ms`).
   */
  async withTenantTransaction<T>(
    organizationId: string | null,
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
    options?: { lockTimeoutMs?: number },
  ): Promise<T> {
    const lockTimeoutMs = options?.lockTimeoutMs ?? 3000;
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('lock_timeout', ${`${lockTimeoutMs}ms`}, true)`;
      if (organizationId) {
        await tx.$executeRaw`SELECT set_config('app.current_org_id', ${organizationId}, true)`;
      }
      return fn(tx);
    });
  }

  /**
   * Uses PostgreSQL `clock_timestamp()` (not transaction-start NOW()) for
   * server-authoritative deadline checks after row-lock acquisition.
   *
   * Lock ordering convention (Phase 6/7): always lock `tenders` row FOR UPDATE
   * first, then child `proposals` / `tender_versions` to prevent deadlocks.
   */
  async lockTenderAndCheckDeadline(
    tx: Prisma.TransactionClient,
    tenderId: string,
  ): Promise<DeadlineCheckResult> {
    const rows = await tx.$queryRaw<
      Array<{
        status: string;
        current_version: number;
        submission_deadline_utc: Date;
      }>
    >`
      SELECT
        status::text,
        current_version,
        submission_deadline_utc
      FROM tenders
      WHERE id = ${tenderId}::uuid
      FOR UPDATE
    `;

    const row = rows[0];
    if (!row) {
      throw new ConflictException({
        errorCode: 'TENDER_NOT_FOUND',
        message: 'Tender could not be locked for authoritative deadline verification.',
      });
    }

    // Read clock_timestamp() only AFTER row-lock acquisition completes so waits
    // across lockTimeoutMs cannot rely on a pre-lock timestamp.
    const authoritativeNowUtc = await this.getAuthoritativeUtc(tx);

    return {
      authoritativeNowUtc,
      submissionDeadlineUtc: row.submission_deadline_utc,
      currentVersion: row.current_version,
      status: row.status,
    };
  }

  async getAuthoritativeUtc(tx?: Prisma.TransactionClient): Promise<Date> {
    const runner = tx ?? this.prisma;
    const rows = await runner.$queryRaw<Array<{ now_utc: Date }>>`
      SELECT clock_timestamp() AS now_utc
    `;
    return rows[0].now_utc;
  }
}
