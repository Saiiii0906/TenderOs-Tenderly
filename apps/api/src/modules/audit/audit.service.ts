import { Injectable } from '@nestjs/common';
import { Prisma, RoleType } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { AuthenticatedPrincipal } from '../../common/types/request-context';

export interface AppendAuditInput {
  actorUserId: string | null;
  actorRole: RoleType | 'SYSTEM';
  organizationId: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  requestId: string;
  metadataJson?: Record<string, unknown>;
}

const REDACTED_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'refreshtoken',
  'accesstoken',
  'resettoken',
  'secret',
  'mfasecret',
  'mfasecretenc',
  'totpcode',
  'recoverycode',
  'recoverycodes',
  'authorization',
  'cookie',
  'xcsrftoken',
  'apikey',
  'openaiapikey',
  'clientsecret',
  'financialtotal',
  'financialbidamount',
  'presignedurl',
  'presignedputurl',
  'downloadurl',
  'rawbytes',
  'extractedtext',
]);

function sanitizeMetadata(input?: Record<string, unknown>): Record<string, unknown> {
  if (!input) return {};
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input)) {
    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (REDACTED_KEYS.has(normalizedKey)) {
      clean[key] = '[REDACTED]';
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      clean[key] = sanitizeMetadata(val as Record<string, unknown>);
    } else {
      clean[key] = val;
    }
  }
  return clean;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Append-only audit writer. Never exposes update or delete methods; reinforced
   * by PostgreSQL trigger `trg_audit_events_immutable`.
   */
  async append(input: AppendAuditInput, tx?: Prisma.TransactionClient) {
    const client = tx ?? this.prisma;
    return client.auditEvent.create({
      data: {
        actorUserId: input.actorUserId,
        actorRole: input.actorRole,
        organizationId: input.organizationId,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        requestId: input.requestId,
        metadataJson: sanitizeMetadata(input.metadataJson) as Prisma.InputJsonValue,
      },
    });
  }

  async queryAuthorized(
    principal: AuthenticatedPrincipal,
    params: { tenderId?: string; action?: string; page?: number; limit?: number },
  ) {
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(100, Math.max(1, params.limit ?? 50));

    const where: Prisma.AuditEventWhereInput = {};

    if (principal.activeRole === 'PLATFORM_ADMIN') {
      // Blindness enforcement: Platform Admin only reads platform/security/org metadata events
      where.resourceType = { in: ['Organization', 'Session', 'Security'] };
    } else if (principal.activeRole === 'EVALUATOR') {
      const orgId = principal.activeOrgId ?? '00000000-0000-0000-0000-000000000000';
      where.organizationId = orgId;
      const clearedAssignments = await this.prisma.evaluatorAssignment.findMany({
        where: {
          status: 'COI_CLEARED',
          membership: {
            userId: principal.userId,
            organizationId: orgId,
            status: 'ACTIVE',
          },
        },
        select: { tenderId: true },
      });
      const clearedTenderIds = clearedAssignments.map((a) => a.tenderId);
      const scopedTenderIds = params.tenderId
        ? clearedTenderIds.filter((id) => id === params.tenderId)
        : clearedTenderIds;

      if (scopedTenderIds.length === 0) {
        return {
          data: [],
          meta: { page, limit, total: 0, totalPages: 1 },
        };
      }
      where.OR = [
        { resourceId: { in: scopedTenderIds } },
        ...scopedTenderIds.map((tid) => ({
          metadataJson: { path: ['tenderId'], equals: tid },
        })),
      ];
    } else {
      where.organizationId = principal.activeOrgId ?? '00000000-0000-0000-0000-000000000000';
    }

    if (params.action && params.action !== 'ALL') {
      where.action = params.action;
    }
    if (
      params.tenderId &&
      principal.activeRole !== 'PLATFORM_ADMIN' &&
      principal.activeRole !== 'EVALUATOR'
    ) {
      where.OR = [
        { resourceId: params.tenderId },
        { metadataJson: { path: ['tenderId'], equals: params.tenderId } },
      ];
    }

    const [total, rows] = await Promise.all([
      this.prisma.auditEvent.count({ where }),
      this.prisma.auditEvent.findMany({
        where,
        orderBy: { timestampUtc: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    const actorIds = Array.from(
      new Set(rows.map((r) => r.actorUserId).filter((id): id is string => Boolean(id))),
    );
    const actors =
      actorIds.length > 0
        ? await this.prisma.user.findMany({
            where: { id: { in: actorIds } },
            select: { id: true, fullName: true },
          })
        : [];
    const actorMap = new Map(actors.map((a) => [a.id, a.fullName]));

    return {
      data: rows.map((r) => {
        const meta = (r.metadataJson ?? {}) as Record<string, unknown>;
        const summary =
          typeof meta.summary === 'string'
            ? meta.summary
            : typeof meta.reason === 'string'
              ? meta.reason
              : `${r.action} on ${r.resourceType}`;
        return {
          id: r.id,
          timestampUtc: r.timestampUtc.toISOString(),
          actorUserId: r.actorUserId ?? 'system',
          actorName: r.actorUserId ? (actorMap.get(r.actorUserId) ?? 'User') : 'System',
          actorRole: r.actorRole as RoleType | 'SYSTEM',
          organizationId: r.organizationId ?? undefined,
          action: r.action,
          resourceType: r.resourceType,
          resourceId: r.resourceId,
          requestId: r.requestId,
          summary,
        };
      }),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }
}
