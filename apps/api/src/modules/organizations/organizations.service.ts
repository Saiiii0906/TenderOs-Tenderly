import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrgStatus, OrgType, Prisma, RoleType } from '@prisma/client';
import argon2 from 'argon2';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import { generateOpaqueToken } from '../../common/utilities/crypto.util';
import { OutboxService } from '../../infrastructure/outbox/outbox.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TransactionService } from '../../infrastructure/transactions/transaction.service';
import { AuditService } from '../audit/audit.service';
import {
  InviteMemberDto,
  RegisterOrganizationDto,
  UpdateMemberRoleDto,
  UpdateOrgSettingsDto,
  UpdateOrgStatusDto,
} from './organizations.dto';

const BUYER_ALLOWED_ROLES = new Set<RoleType>(['ORG_ADMIN', 'PROCUREMENT_OFFICER', 'EVALUATOR']);
const VENDOR_ALLOWED_ROLES = new Set<RoleType>(['ORG_ADMIN', 'VENDOR']);

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly txService: TransactionService,
    private readonly auditService: AuditService,
    private readonly outboxService: OutboxService,
  ) {}

  private serializeOrg(org: {
    id: string;
    name: string;
    orgType: OrgType;
    status: OrgStatus;
    registrationNumber: string;
    countryCode: string | null;
    awardApprovalMode: string;
    amendmentExtensionHours: number;
    createdAt: Date;
    verifiedAt: Date | null;
  }) {
    return {
      id: org.id,
      name: org.name,
      orgType: org.orgType,
      status: org.status,
      registrationNumber: org.registrationNumber,
      countryCode: org.countryCode ?? 'US',
      awardApprovalMode: org.awardApprovalMode,
      amendmentExtensionHours: org.amendmentExtensionHours,
      createdAt: org.createdAt.toISOString(),
      verifiedAt: org.verifiedAt ? org.verifiedAt.toISOString() : undefined,
    };
  }

  private assertRoleAllowedForOrgType(orgType: OrgType, role: RoleType): void {
    if (role === 'PLATFORM_ADMIN') {
      throw new ForbiddenException({
        errorCode: 'ROLE_ESCALATION_FORBIDDEN',
        message: 'Organization Administrators cannot assign Platform Administrator privileges.',
      });
    }
    const allowed = orgType === 'BUYER' ? BUYER_ALLOWED_ROLES : VENDOR_ALLOWED_ROLES;
    if (!allowed.has(role)) {
      throw new ForbiddenException({
        errorCode: 'ROLE_TYPE_MISMATCH',
        message: `Role "${role}" is incompatible with ${orgType} organization type.`,
      });
    }
  }

  private assertOrgManageScope(principal: AuthenticatedPrincipal, orgId: string): void {
    if (principal.activeRole !== 'ORG_ADMIN' || principal.activeOrgId !== orgId) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_TENANT_ACCESS',
        message: 'Cross-tenant organization management is prohibited.',
      });
    }
  }

  async registerOrganization(dto: RegisterOrganizationDto, requestId: string) {
    const existing = await this.prisma.organization.findUnique({
      where: {
        registrationNumber_orgType: {
          registrationNumber: dto.registrationNumber.trim(),
          orgType: dto.orgType,
        },
      },
    });
    if (existing) {
      throw new ConflictException({
        errorCode: 'TAX_ID_EXISTS',
        message: 'An organization with this registration number and type already exists.',
      });
    }

    const email = dto.adminEmail.trim().toLowerCase();
    const tempPassword = dto.adminPassword ?? `${generateOpaqueToken(18)}A1!`;
    const passwordHash = await argon2.hash(tempPassword, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });

    const result = await this.txService.withTenantTransaction(null, async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: dto.name.trim(),
          orgType: dto.orgType,
          status: 'PENDING_VERIFICATION',
          registrationNumber: dto.registrationNumber.trim(),
          countryCode: dto.countryCode.toUpperCase(),
        },
      });

      let user = await tx.user.findUnique({ where: { email } });
      if (!user) {
        user = await tx.user.create({
          data: {
            email,
            fullName: dto.adminFullName.trim(),
            passwordHash,
            status: 'ACTIVE',
          },
        });
      }

      const membership = await tx.membership.create({
        data: {
          userId: user.id,
          organizationId: org.id,
          status: 'ACTIVE',
          acceptedAt: new Date(),
        },
      });

      await tx.roleAssignment.create({
        data: {
          membershipId: membership.id,
          role: 'ORG_ADMIN',
          active: true,
          assignedByUserId: user.id,
        },
      });

      if (dto.orgType === 'VENDOR') {
        await tx.vendorProfile.create({
          data: {
            organizationId: org.id,
            categories: [],
            complianceVerified: false,
          },
        });
      }

      await this.outboxService.enqueue(tx, {
        organizationId: org.id,
        topic: 'organization.onboarding.submitted',
        payloadJson: { organizationId: org.id, orgType: org.orgType },
      });

      await this.auditService.append(
        {
          actorUserId: user.id,
          actorRole: 'ORG_ADMIN',
          organizationId: org.id,
          action: 'ORGANIZATION_REGISTERED',
          resourceType: 'Organization',
          resourceId: org.id,
          requestId,
          metadataJson: {
            summary: `Registered ${org.name} (${org.orgType}) awaiting verification`,
          },
        },
        tx,
      );

      return org;
    });

    return {
      organization: this.serializeOrg(result),
      message: 'Organization onboarding request queued for Platform Administrator review.',
    };
  }

  async listOrganizations(
    principal: AuthenticatedPrincipal,
    params: { status?: string; q?: string; page?: number; limit?: number },
  ) {
    const page = Number.isInteger(params.page) && (params.page ?? 0) >= 1 ? params.page! : 1;
    const limit =
      Number.isInteger(params.limit) && (params.limit ?? 0) >= 1
        ? Math.min(100, params.limit!)
        : 20;
    const where: Prisma.OrganizationWhereInput = {};
    const validStatuses = new Set(['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'REJECTED']);

    if (principal.activeRole !== 'PLATFORM_ADMIN') {
      where.id = principal.activeOrgId ?? '00000000-0000-0000-0000-000000000000';
    } else if (params.status && params.status !== 'ALL') {
      if (!validStatuses.has(params.status)) {
        throw new BadRequestException({
          errorCode: 'INVALID_STATUS_FILTER',
          message: 'Unsupported organization status filter.',
        });
      }
      where.status = params.status as OrgStatus;
    }

    if (params.q?.trim()) {
      where.OR = [
        { name: { contains: params.q.trim(), mode: 'insensitive' } },
        { registrationNumber: { contains: params.q.trim(), mode: 'insensitive' } },
      ];
    }

    const [total, rows] = await Promise.all([
      this.prisma.organization.count({ where }),
      this.prisma.organization.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      data: rows.map((o) => this.serializeOrg(o)),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async getOrganization(principal: AuthenticatedPrincipal, orgId: string) {
    const isAdmin = principal.activeRole === 'PLATFORM_ADMIN';
    if (!isAdmin && principal.activeOrgId !== orgId) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_TENANT_ACCESS',
        message: 'Cannot access organization details outside your active tenant.',
      });
    }

    const org = await this.prisma.organization.findUnique({ where: { id: orgId } });
    if (!org) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Organization not found.' });
    }
    return this.serializeOrg(org);
  }

  async updateStatus(
    principal: AuthenticatedPrincipal,
    orgId: string,
    dto: UpdateOrgStatusDto,
    requestId: string,
  ) {
    const updated = await this.txService.withTenantTransaction(orgId, async (tx) => {
      const lockedRows = await tx.$queryRaw<
        Array<{ id: string; status: OrgStatus; verified_at: Date | null }>
      >`
        SELECT id, status::text, verified_at
        FROM organizations
        WHERE id = ${orgId}::uuid
        FOR UPDATE
      `;
      const org = lockedRows[0];
      if (!org) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Organization not found.' });
      }

      const next = await tx.organization.update({
        where: { id: orgId },
        data: {
          status: dto.status,
          verifiedAt: dto.status === 'ACTIVE' && !org.verified_at ? new Date() : org.verified_at,
        },
      });

      if (dto.status === 'SUSPENDED' || dto.status === 'REJECTED') {
        await tx.session.updateMany({
          where: { activeOrgId: orgId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      await this.outboxService.enqueue(tx, {
        organizationId: orgId,
        topic: 'organization.status.updated',
        payloadJson: { organizationId: orgId, fromStatus: org.status, toStatus: dto.status },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'PLATFORM_ADMIN',
          organizationId: orgId,
          action: 'ORGANIZATION_STATUS_UPDATED',
          resourceType: 'Organization',
          resourceId: orgId,
          requestId,
          metadataJson: {
            fromStatus: org.status,
            toStatus: dto.status,
            reason: dto.reason ?? 'Status updated by Platform Admin',
            summary: `Changed organization status ${org.status} -> ${dto.status}`,
          },
        },
        tx,
      );

      return next;
    });

    return this.serializeOrg(updated);
  }

  async updateSettings(
    principal: AuthenticatedPrincipal,
    orgId: string,
    dto: UpdateOrgSettingsDto,
    requestId: string,
  ) {
    this.assertOrgManageScope(principal, orgId);
    const org = await this.prisma.organization.findUnique({ where: { id: orgId } });
    if (!org) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Organization not found.' });
    }

    const updated = await this.txService.withTenantTransaction(orgId, async (tx) => {
      const next = await tx.organization.update({
        where: { id: orgId },
        data: {
          ...(dto.awardApprovalMode ? { awardApprovalMode: dto.awardApprovalMode } : {}),
          ...(dto.amendmentExtensionHours
            ? { amendmentExtensionHours: dto.amendmentExtensionHours }
            : {}),
        },
      });
      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: 'ORG_ADMIN',
          organizationId: orgId,
          action: 'ORGANIZATION_SETTINGS_UPDATED',
          resourceType: 'Organization',
          resourceId: orgId,
          requestId,
          metadataJson: {
            awardApprovalMode: next.awardApprovalMode,
            amendmentExtensionHours: next.amendmentExtensionHours,
            summary: `Updated organization governance settings (${next.awardApprovalMode})`,
          },
        },
        tx,
      );
      return next;
    });

    return this.serializeOrg(updated);
  }

  async listMemberships(principal: AuthenticatedPrincipal, orgId: string) {
    if (
      principal.activeOrgId !== orgId ||
      (principal.activeRole !== 'ORG_ADMIN' && principal.activeRole !== 'PROCUREMENT_OFFICER')
    ) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_TENANT_ACCESS',
        message: 'You are not authorized to inspect this organization membership roster.',
      });
    }

    const rows = await this.prisma.membership.findMany({
      where: { organizationId: orgId },
      include: {
        user: true,
        organization: true,
        roleAssignments: { where: { active: true }, take: 1 },
      },
      orderBy: { invitedAt: 'asc' },
    });

    return rows.map((m) => ({
      id: m.id,
      userId: m.userId,
      userEmail: m.user.email,
      userFullName: m.user.fullName,
      organizationId: m.organizationId,
      organizationName: m.organization.name,
      orgType: m.organization.orgType,
      role:
        m.roleAssignments[0]?.role ??
        (m.organization.orgType === 'VENDOR' ? 'VENDOR' : 'EVALUATOR'),
      status: m.status,
      lastActiveAt: (m.acceptedAt ?? m.invitedAt).toISOString(),
    }));
  }

  async inviteMember(
    principal: AuthenticatedPrincipal,
    orgId: string,
    dto: InviteMemberDto,
    requestId: string,
  ) {
    this.assertOrgManageScope(principal, orgId);
    const org = await this.prisma.organization.findUnique({ where: { id: orgId } });
    if (!org) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Organization not found.' });
    }
    this.assertRoleAllowedForOrgType(org.orgType, dto.role);

    const email = dto.email.trim().toLowerCase();
    const initialPasswordHash = await argon2.hash(`${generateOpaqueToken(16)}A1!`, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });

    const created = await this.txService.withTenantTransaction(orgId, async (tx) => {
      let user = await tx.user.findUnique({ where: { email } });
      if (!user) {
        user = await tx.user.create({
          data: {
            email,
            fullName: dto.fullName.trim(),
            passwordHash: initialPasswordHash,
            status: 'ACTIVE',
          },
        });
      }

      const existingMembership = await tx.membership.findUnique({
        where: { userId_organizationId: { userId: user.id, organizationId: orgId } },
      });
      if (existingMembership && existingMembership.status !== 'DEACTIVATED') {
        throw new ConflictException({
          errorCode: 'MEMBER_ALREADY_EXISTS',
          message: 'User is already an active or invited member of this organization.',
        });
      }

      const membership = existingMembership
        ? await tx.membership.update({
            where: { id: existingMembership.id },
            data: { status: 'ACTIVE', deactivatedAt: null, acceptedAt: new Date() },
          })
        : await tx.membership.create({
            data: {
              userId: user.id,
              organizationId: orgId,
              status: 'ACTIVE',
              acceptedAt: new Date(),
            },
          });

      await tx.roleAssignment.updateMany({
        where: { membershipId: membership.id, active: true },
        data: { active: false, revokedAt: new Date() },
      });
      await tx.roleAssignment.create({
        data: {
          membershipId: membership.id,
          role: dto.role,
          active: true,
          assignedByUserId: principal.userId,
        },
      });

      await this.outboxService.enqueue(tx, {
        organizationId: orgId,
        topic: 'membership.invited',
        payloadJson: { membershipId: membership.id, role: dto.role },
      });

      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: 'ORG_ADMIN',
          organizationId: orgId,
          action: 'MEMBERSHIP_INVITED',
          resourceType: 'Membership',
          resourceId: membership.id,
          requestId,
          metadataJson: { role: dto.role, summary: `Granted ${dto.role} membership to ${email}` },
        },
        tx,
      );

      return { membership, user };
    });

    return {
      id: created.membership.id,
      userId: created.user.id,
      userEmail: created.user.email,
      userFullName: created.user.fullName,
      organizationId: org.id,
      organizationName: org.name,
      orgType: org.orgType,
      role: dto.role,
      status: created.membership.status,
      lastActiveAt: (created.membership.acceptedAt ?? created.membership.invitedAt).toISOString(),
    };
  }

  async updateMemberRole(
    principal: AuthenticatedPrincipal,
    orgId: string,
    membershipId: string,
    dto: UpdateMemberRoleDto,
    requestId: string,
  ) {
    this.assertOrgManageScope(principal, orgId);

    const result = await this.txService.withTenantTransaction(orgId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${orgId}::uuid FOR UPDATE`;

      const membership = await tx.membership.findUnique({
        where: { id: membershipId },
        include: {
          user: true,
          organization: true,
          roleAssignments: { where: { active: true } },
        },
      });
      if (!membership || membership.organizationId !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Membership not found.' });
      }

      this.assertRoleAllowedForOrgType(membership.organization.orgType, dto.role);

      const currentRole = membership.roleAssignments[0]?.role;
      if (currentRole === 'ORG_ADMIN' && dto.role !== 'ORG_ADMIN') {
        const otherAdmins = await tx.roleAssignment.count({
          where: {
            active: true,
            role: 'ORG_ADMIN',
            membership: { organizationId: orgId, status: 'ACTIVE', id: { not: membershipId } },
          },
        });
        if (otherAdmins === 0) {
          throw new ConflictException({
            errorCode: 'LAST_ADMIN_REMOVAL',
            message: 'Cannot remove or demote the last active Organization Administrator.',
          });
        }
      }

      await tx.roleAssignment.updateMany({
        where: { membershipId, active: true },
        data: { active: false, revokedAt: new Date() },
      });
      await tx.roleAssignment.create({
        data: {
          membershipId,
          role: dto.role,
          active: true,
          assignedByUserId: principal.userId,
        },
      });
      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: 'ORG_ADMIN',
          organizationId: orgId,
          action: 'MEMBERSHIP_ROLE_CHANGED',
          resourceType: 'Membership',
          resourceId: membershipId,
          requestId,
          metadataJson: {
            fromRole: currentRole ?? 'NONE',
            toRole: dto.role,
            summary: `Changed role to ${dto.role} for ${membership.user.email}`,
          },
        },
        tx,
      );

      return membership;
    });

    return {
      id: result.id,
      userId: result.userId,
      userEmail: result.user.email,
      userFullName: result.user.fullName,
      organizationId: result.organizationId,
      organizationName: result.organization.name,
      orgType: result.organization.orgType,
      role: dto.role,
      status: result.status,
      lastActiveAt: (result.acceptedAt ?? result.invitedAt).toISOString(),
    };
  }

  async deactivateMember(
    principal: AuthenticatedPrincipal,
    orgId: string,
    membershipId: string,
    requestId: string,
  ): Promise<void> {
    this.assertOrgManageScope(principal, orgId);

    await this.txService.withTenantTransaction(orgId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${orgId}::uuid FOR UPDATE`;

      const membership = await tx.membership.findUnique({
        where: { id: membershipId },
        include: { user: true, roleAssignments: { where: { active: true } } },
      });
      if (!membership || membership.organizationId !== orgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Membership not found.' });
      }

      if (membership.roleAssignments.some((r) => r.role === 'ORG_ADMIN')) {
        const otherAdmins = await tx.roleAssignment.count({
          where: {
            active: true,
            role: 'ORG_ADMIN',
            membership: { organizationId: orgId, status: 'ACTIVE', id: { not: membershipId } },
          },
        });
        if (otherAdmins === 0) {
          throw new ConflictException({
            errorCode: 'LAST_ADMIN_REMOVAL',
            message: 'Cannot deactivate the last active Organization Administrator.',
          });
        }
      }

      await tx.membership.update({
        where: { id: membershipId },
        data: { status: 'DEACTIVATED', deactivatedAt: new Date() },
      });
      await tx.roleAssignment.updateMany({
        where: { membershipId, active: true },
        data: { active: false, revokedAt: new Date() },
      });
      await tx.session.updateMany({
        where: { userId: membership.userId, activeOrgId: orgId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: 'ORG_ADMIN',
          organizationId: orgId,
          action: 'MEMBERSHIP_DEACTIVATED',
          resourceType: 'Membership',
          resourceId: membershipId,
          requestId,
          metadataJson: {
            summary: `Deactivated membership and revoked sessions for ${membership.user.email}`,
          },
        },
        tx,
      );
    });
  }

  async listPublicBuyers() {
    const buyers = await this.prisma.organization.findMany({
      where: {
        orgType: 'BUYER',
        status: 'ACTIVE',
        tenders: { some: { status: { not: 'DRAFT' }, deletedAt: null } },
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    return buyers;
  }
}
