import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { MembershipStatus, OrgType, RoleType } from '@prisma/client';
import argon2 from 'argon2';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { MailService } from '../../infrastructure/mail/mail.service';
import { AuditService } from '../audit/audit.service';
import { AccessTokenClaims } from '../../common/guards/jwt-auth.guard';
import { AuthenticatedPrincipal } from '../../common/types/request-context';
import {
  buildOtpAuthUri,
  decryptAesGcm,
  encryptAesGcm,
  generateBase32Secret,
  generateOpaqueToken,
  hmacSha256Hex,
  verifyTotpCode,
} from '../../common/utilities/crypto.util';
import {
  ConfirmPasswordResetDto,
  DisableMfaDto,
  LoginDto,
  RefreshSessionDto,
  RequestPasswordResetDto,
  VerifyMfaDto,
} from './auth.dto';

export interface AuthSessionBundle {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  payload: {
    accessToken: string;
    user: {
      id: string;
      email: string;
      fullName: string;
      status: string;
      mfaEnabled: boolean;
      lastLoginAt: string;
    };
    memberships: Array<{
      id: string;
      userId: string;
      userEmail: string;
      userFullName: string;
      organizationId: string;
      organizationName: string;
      orgType: OrgType;
      role: RoleType;
      status: MembershipStatus;
      lastActiveAt: string;
    }>;
    activeMembership: {
      id: string;
      userId: string;
      userEmail: string;
      userFullName: string;
      organizationId: string;
      organizationName: string;
      orgType: OrgType;
      role: RoleType;
      status: MembershipStatus;
      lastActiveAt: string;
    } | null;
  };
}

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 15 * 60 * 1000;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly auditService: AuditService,
    private readonly mailService: MailService,
  ) {}

  private hashToken(raw: string): string {
    const secret = this.configService.getOrThrow<string>('SESSION_SECRET');
    return hmacSha256Hex(secret, raw);
  }

  private async signAccessToken(claims: AccessTokenClaims): Promise<string> {
    return this.jwtService.signAsync(claims, {
      secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
      issuer: this.configService.getOrThrow<string>('JWT_ISSUER'),
      audience: this.configService.getOrThrow<string>('JWT_AUDIENCE'),
      expiresIn: '15m',
      algorithm: 'HS256',
    });
  }

  private async buildAuthPayload(userId: string, activeOrgId: string | null) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        memberships: {
          where: { status: 'ACTIVE' },
          include: {
            organization: true,
            roleAssignments: { where: { active: true }, take: 1 },
          },
          orderBy: { invitedAt: 'asc' },
        },
      },
    });
    if (!user) {
      throw new UnauthorizedException({ errorCode: 'UNAUTHORIZED', message: 'User not found.' });
    }

    const memberships = user.memberships
      .filter((m) => m.roleAssignments.length > 0 && m.organization.status !== 'REJECTED')
      .map((m) => ({
        id: m.id,
        userId: user.id,
        userEmail: user.email,
        userFullName: user.fullName,
        organizationId: m.organizationId,
        organizationName: m.organization.name,
        orgType: m.organization.orgType,
        role: m.roleAssignments[0].role,
        status: m.status,
        lastActiveAt: (m.acceptedAt ?? m.invitedAt).toISOString(),
      }));

    const activeMembership =
      (activeOrgId ? memberships.find((m) => m.organizationId === activeOrgId) : null) ??
      memberships[0] ??
      null;

    return {
      userDto: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        status: user.status,
        mfaEnabled: user.mfaEnabled,
        lastLoginAt: (user.lastLoginAt ?? new Date()).toISOString(),
      },
      memberships,
      activeMembership,
    };
  }

  async login(
    dto: LoginDto,
    meta: { ipHash: string; userAgent: string; requestId: string },
  ): Promise<AuthSessionBundle> {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (!user) {
      await this.auditService.append({
        actorUserId: null,
        actorRole: 'SYSTEM',
        organizationId: null,
        action: 'AUTH_LOGIN_FAILED',
        resourceType: 'Security',
        resourceId: 'login',
        requestId: meta.requestId,
        metadataJson: { reason: 'Unknown account or invalid credentials' },
      });
      throw new UnauthorizedException({
        errorCode: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException({
        errorCode: 'USER_SUSPENDED',
        message: 'Account is suspended or deactivated.',
      });
    }

    const passwordValid = await argon2.verify(user.passwordHash, dto.password);
    if (!passwordValid) {
      await this.auditService.append({
        actorUserId: user.id,
        actorRole: 'SYSTEM',
        organizationId: null,
        action: 'AUTH_LOGIN_FAILED',
        resourceType: 'Security',
        resourceId: user.id,
        requestId: meta.requestId,
        metadataJson: { reason: 'Invalid password' },
      });
      throw new UnauthorizedException({
        errorCode: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    if (user.mfaEnabled) {
      const mfaKey = this.configService.getOrThrow<string>('MFA_ENCRYPTION_KEY');
      let mfaOk = false;

      if (dto.totpCode && user.mfaSecretEnc) {
        const plainSecret = decryptAesGcm(user.mfaSecretEnc, mfaKey);
        mfaOk = verifyTotpCode(plainSecret, dto.totpCode);
      } else if (dto.recoveryCode) {
        const codeHash = this.hashToken(dto.recoveryCode.trim().toUpperCase());
        const claimed = await this.prisma.mfaRecoveryCode.updateMany({
          where: { userId: user.id, codeHash, usedAt: null },
          data: { usedAt: new Date() },
        });
        mfaOk = claimed.count === 1;
      }

      if (!mfaOk) {
        await this.auditService.append({
          actorUserId: user.id,
          actorRole: 'SYSTEM',
          organizationId: null,
          action: 'AUTH_MFA_FAILED',
          resourceType: 'Security',
          resourceId: user.id,
          requestId: meta.requestId,
          metadataJson: { reason: 'Invalid MFA TOTP or recovery code' },
        });
        throw new UnauthorizedException({
          errorCode: 'MFA_REQUIRED',
          message: 'Valid 6-digit TOTP MFA code or recovery code required.',
        });
      }
    }

    const { userDto, memberships, activeMembership } = await this.buildAuthPayload(user.id, null);

    const refreshToken = generateOpaqueToken(32);
    const csrfToken = generateOpaqueToken(24);
    const refreshTokenHash = this.hashToken(refreshToken);

    const session = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      });
      const created = await tx.session.create({
        data: {
          userId: user.id,
          activeOrgId: activeMembership?.organizationId ?? null,
          refreshTokenHash,
          expiresAt: new Date(Date.now() + SESSION_TTL_MS),
          ipHash: meta.ipHash,
          userAgent: meta.userAgent.slice(0, 200),
        },
      });
      await this.auditService.append(
        {
          actorUserId: user.id,
          actorRole: activeMembership?.role ?? 'SYSTEM',
          organizationId: activeMembership?.organizationId ?? null,
          action: 'AUTH_LOGIN_SUCCESS',
          resourceType: 'Session',
          resourceId: created.id,
          requestId: meta.requestId,
          metadataJson: { summary: `Authenticated session established for ${user.email}` },
        },
        tx,
      );
      return created;
    });

    const accessToken = await this.signAccessToken({
      sub: user.id,
      sid: session.id,
      mid: activeMembership?.id ?? null,
      orgId: activeMembership?.organizationId ?? null,
      role: activeMembership?.role ?? null,
    });

    return {
      accessToken,
      refreshToken,
      csrfToken,
      payload: {
        accessToken,
        user: { ...userDto, lastLoginAt: new Date().toISOString() },
        memberships,
        activeMembership,
      },
    };
  }

  async refresh(
    rawRefreshToken: string | undefined,
    dto: RefreshSessionDto,
    requestId: string,
  ): Promise<AuthSessionBundle> {
    if (!rawRefreshToken) {
      throw new UnauthorizedException({
        errorCode: 'UNAUTHORIZED',
        message: 'Refresh token missing.',
      });
    }

    const tokenHash = this.hashToken(rawRefreshToken);
    const existing = await this.prisma.session.findUnique({
      where: { refreshTokenHash: tokenHash },
      include: { user: true },
    });

    if (!existing) {
      throw new UnauthorizedException({
        errorCode: 'SESSION_REVOKED',
        message: 'Invalid refresh token.',
      });
    }

    if (existing.revokedAt !== null) {
      // Reuse detection: invalidate every active session for this user immediately
      await this.prisma.session.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.auditService.append({
        actorUserId: existing.userId,
        actorRole: 'SYSTEM',
        organizationId: existing.activeOrgId,
        action: 'SESSION_REUSE_DETECTED',
        resourceType: 'Security',
        resourceId: existing.id,
        requestId,
        metadataJson: { summary: 'Revoked refresh token reused; all user sessions terminated.' },
      });
      throw new UnauthorizedException({
        errorCode: 'SESSION_REVOKED',
        message: 'Session expired or revoked.',
      });
    }

    if (existing.expiresAt.getTime() <= Date.now() || existing.user.status !== 'ACTIVE') {
      throw new UnauthorizedException({
        errorCode: 'SESSION_EXPIRED',
        message: 'Session has expired.',
      });
    }

    const {
      userDto,
      memberships,
      activeMembership: currentDefault,
    } = await this.buildAuthPayload(existing.userId, existing.activeOrgId);

    let nextActive = currentDefault;
    if (dto.activeMembershipId) {
      const target = memberships.find((m) => m.id === dto.activeMembershipId);
      if (!target) {
        throw new ForbiddenException({
          errorCode: 'FORBIDDEN_MEMBERSHIP',
          message: 'Target organization membership is not active or not owned by user.',
        });
      }
      nextActive = target;
    }

    // Rotate refresh token atomically while preserving session ID or creating successor
    const newRefreshToken = generateOpaqueToken(32);
    const csrfToken = generateOpaqueToken(24);
    const newHash = this.hashToken(newRefreshToken);

    const nextSession = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.session.updateMany({
        where: { id: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (claimed.count !== 1) {
        return null;
      }
      const created = await tx.session.create({
        data: {
          userId: existing.userId,
          activeOrgId: nextActive?.organizationId ?? null,
          refreshTokenHash: newHash,
          expiresAt: new Date(Date.now() + SESSION_TTL_MS),
          ipHash: existing.ipHash,
          userAgent: existing.userAgent,
        },
      });
      if (dto.activeMembershipId && nextActive) {
        await this.auditService.append(
          {
            actorUserId: existing.userId,
            actorRole: nextActive.role,
            organizationId: nextActive.organizationId,
            action: 'AUTH_ORG_SWITCHED',
            resourceType: 'Session',
            resourceId: created.id,
            requestId,
            metadataJson: {
              summary: `Switched active workspace to ${nextActive.organizationName}`,
            },
          },
          tx,
        );
      }
      return created;
    });

    if (!nextSession) {
      await this.prisma.session.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.auditService.append({
        actorUserId: existing.userId,
        actorRole: 'SYSTEM',
        organizationId: existing.activeOrgId,
        action: 'SESSION_REUSE_DETECTED',
        resourceType: 'Security',
        resourceId: existing.id,
        requestId,
        metadataJson: {
          summary: 'Concurrent/revoked refresh token reused; all user sessions terminated.',
        },
      });
      throw new UnauthorizedException({
        errorCode: 'SESSION_REVOKED',
        message: 'Session expired or revoked.',
      });
    }

    const accessToken = await this.signAccessToken({
      sub: existing.userId,
      sid: nextSession.id,
      mid: nextActive?.id ?? null,
      orgId: nextActive?.organizationId ?? null,
      role: nextActive?.role ?? null,
    });

    return {
      accessToken,
      refreshToken: newRefreshToken,
      csrfToken,
      payload: {
        accessToken,
        user: userDto,
        memberships,
        activeMembership: nextActive,
      },
    };
  }

  async getMe(principal: AuthenticatedPrincipal) {
    const { userDto, memberships, activeMembership } = await this.buildAuthPayload(
      principal.userId,
      principal.activeOrgId,
    );
    return {
      accessToken: '',
      user: userDto,
      memberships,
      activeMembership,
    };
  }

  async logout(principal: AuthenticatedPrincipal, requestId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.session.updateMany({
        where: { id: principal.sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'SYSTEM',
          organizationId: principal.activeOrgId,
          action: 'AUTH_LOGOUT',
          resourceType: 'Session',
          resourceId: principal.sessionId,
          requestId,
          metadataJson: { summary: 'User signed out and revoked active session' },
        },
        tx,
      );
    });
  }

  async listSessions(principal: AuthenticatedPrincipal) {
    const sessions = await this.prisma.session.findMany({
      where: {
        userId: principal.userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    return sessions.map((s) => ({
      id: s.id,
      userId: s.userId,
      activeOrgId: s.activeOrgId,
      deviceLabel: s.userAgent ?? 'Web Browser',
      ipMasked: s.ipHash ? s.ipHash.slice(0, 12) : 'masked',
      createdAt: s.createdAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      current: s.id === principal.sessionId,
    }));
  }

  async revokeSession(
    principal: AuthenticatedPrincipal,
    sessionId: string,
    requestId: string,
  ): Promise<void> {
    const target = await this.prisma.session.findUnique({ where: { id: sessionId } });
    if (!target) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Session not found.' });
    }

    const isOwner = target.userId === principal.userId;
    if (!isOwner) {
      if (principal.activeRole !== 'ORG_ADMIN' || !principal.activeOrgId) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Session not found.' });
      }
      const sameOrgMember = await this.prisma.membership.findUnique({
        where: {
          userId_organizationId: {
            userId: target.userId,
            organizationId: principal.activeOrgId,
          },
        },
      });
      if (!sameOrgMember) {
        throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'Session not found.' });
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.session.update({
        where: { id: sessionId },
        data: { revokedAt: new Date() },
      });
      await this.auditService.append(
        {
          actorUserId: principal.userId,
          actorRole: principal.activeRole ?? 'SYSTEM',
          organizationId: principal.activeOrgId,
          action: 'SESSION_REVOKED',
          resourceType: 'Session',
          resourceId: sessionId,
          requestId,
          metadataJson: { summary: `Revoked session ${sessionId}` },
        },
        tx,
      );
    });
  }

  async enrollMfa(principal: AuthenticatedPrincipal) {
    const user = await this.prisma.user.findUnique({ where: { id: principal.userId } });
    if (!user) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'User not found.' });
    }
    if (user.mfaEnabled) {
      throw new ConflictException({
        errorCode: 'MFA_ALREADY_ENABLED',
        message: 'Disable existing MFA via password verification before re-enrolling.',
      });
    }

    const mfaKey = this.configService.getOrThrow<string>('MFA_ENCRYPTION_KEY');
    const secret = generateBase32Secret(20);
    const recoveryCodes = Array.from({ length: 6 }, () =>
      generateOpaqueToken(6).toUpperCase().slice(0, 10),
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          mfaSecretEnc: encryptAesGcm(secret, mfaKey),
          mfaEnabled: false,
        },
      });
      await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
      await tx.mfaRecoveryCode.createMany({
        data: recoveryCodes.map((code) => ({
          userId: user.id,
          codeHash: this.hashToken(code),
        })),
      });
    });

    return {
      secret,
      otpauthUri: buildOtpAuthUri(user.email, secret),
      recoveryCodes,
    };
  }

  async verifyAndEnableMfa(
    principal: AuthenticatedPrincipal,
    dto: VerifyMfaDto,
    requestId: string,
  ): Promise<{ mfaEnabled: boolean }> {
    const user = await this.prisma.user.findUnique({ where: { id: principal.userId } });
    if (!user || !user.mfaSecretEnc) {
      throw new BadRequestException({
        errorCode: 'MFA_NOT_ENROLLED',
        message: 'Enroll MFA first before verifying TOTP.',
      });
    }

    const mfaKey = this.configService.getOrThrow<string>('MFA_ENCRYPTION_KEY');
    const secret = decryptAesGcm(user.mfaSecretEnc, mfaKey);
    if (!verifyTotpCode(secret, dto.totpCode)) {
      throw new UnauthorizedException({
        errorCode: 'INVALID_MFA_CODE',
        message: 'Invalid 6-digit TOTP verification code.',
      });
    }

    const expectedSecretEnc = user.mfaSecretEnc;
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id: user.id, mfaSecretEnc: expectedSecretEnc },
        data: { mfaEnabled: true },
      });
      if (updated.count !== 1) {
        throw new ConflictException({
          errorCode: 'MFA_STATE_CHANGED',
          message: 'MFA enrollment secret changed during verification. Restart enrollment.',
        });
      }
      await this.auditService.append(
        {
          actorUserId: user.id,
          actorRole: principal.activeRole ?? 'SYSTEM',
          organizationId: principal.activeOrgId,
          action: 'MFA_ENABLED',
          resourceType: 'Security',
          resourceId: user.id,
          requestId,
          metadataJson: { summary: 'TOTP Multi-Factor Authentication verified and enabled.' },
        },
        tx,
      );
    });

    return { mfaEnabled: true };
  }

  async disableMfa(
    principal: AuthenticatedPrincipal,
    dto: DisableMfaDto,
    requestId: string,
  ): Promise<{ mfaEnabled: boolean }> {
    const user = await this.prisma.user.findUnique({ where: { id: principal.userId } });
    if (!user) {
      throw new NotFoundException({ errorCode: 'NOT_FOUND', message: 'User not found.' });
    }
    if (user.mfaEnabled) {
      throw new ConflictException({
        errorCode: 'MFA_ALREADY_ENABLED',
        message: 'Disable existing MFA via password verification before re-enrolling.',
      });
    }

    const passwordOk = await argon2.verify(user.passwordHash, dto.currentPassword);
    if (!passwordOk) {
      throw new UnauthorizedException({
        errorCode: 'INVALID_CREDENTIALS',
        message: 'Current password is incorrect.',
      });
    }

    if (user.mfaEnabled) {
      const mfaKey = this.configService.getOrThrow<string>('MFA_ENCRYPTION_KEY');
      let verified = false;
      if (dto.totpCode && user.mfaSecretEnc) {
        verified = verifyTotpCode(decryptAesGcm(user.mfaSecretEnc, mfaKey), dto.totpCode);
      } else if (dto.recoveryCode) {
        const match = await this.prisma.mfaRecoveryCode.findFirst({
          where: {
            userId: user.id,
            codeHash: this.hashToken(dto.recoveryCode.trim().toUpperCase()),
            usedAt: null,
          },
        });
        verified = Boolean(match);
      }
      if (!verified) {
        throw new UnauthorizedException({
          errorCode: 'INVALID_MFA_CODE',
          message: 'Valid TOTP or recovery code required to disable MFA.',
        });
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { mfaEnabled: false, mfaSecretEnc: null },
      });
      await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
      await this.auditService.append(
        {
          actorUserId: user.id,
          actorRole: principal.activeRole ?? 'SYSTEM',
          organizationId: principal.activeOrgId,
          action: 'MFA_DISABLED',
          resourceType: 'Security',
          resourceId: user.id,
          requestId,
          metadataJson: { summary: 'TOTP MFA disabled by authenticated user.' },
        },
        tx,
      );
    });

    return { mfaEnabled: false };
  }

  async requestPasswordReset(dto: RequestPasswordResetDto, requestId: string) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });

    if (user && user.status === 'ACTIVE') {
      const rawToken = generateOpaqueToken(32);
      const tokenHash = this.hashToken(rawToken);
      await this.prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
        },
      });
      const origin = this.configService
        .get<string>('FRONTEND_ORIGIN', 'http://localhost:5173')
        .split(',')[0];
      await this.mailService.sendPasswordResetEmail({
        toEmail: user.email,
        fullName: user.fullName,
        resetUrl: `${origin}/login?resetToken=${encodeURIComponent(rawToken)}`,
        expiresMinutes: 15,
      });
      await this.auditService.append({
        actorUserId: user.id,
        actorRole: 'SYSTEM',
        organizationId: null,
        action: 'PASSWORD_RESET_REQUESTED',
        resourceType: 'Security',
        resourceId: user.id,
        requestId,
        metadataJson: { summary: 'Password reset token dispatched cleanly' },
      });
    }

    // Generic response prevents email/account enumeration
    return {
      message:
        'If an active account matches that email, password reset instructions have been sent.',
    };
  }

  async confirmPasswordReset(dto: ConfirmPasswordResetDto, requestId: string) {
    const tokenHash = this.hashToken(dto.token);
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!record || record.usedAt !== null || record.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException({
        errorCode: 'INVALID_RESET_TOKEN',
        message: 'Password reset token is invalid or expired.',
      });
    }

    const newHash = await argon2.hash(dto.newPassword, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
    });

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException({
          errorCode: 'INVALID_RESET_TOKEN',
          message: 'Password reset token is invalid or expired.',
        });
      }
      await tx.user.update({
        where: { id: record.userId },
        data: { passwordHash: newHash },
      });
      await tx.session.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.auditService.append(
        {
          actorUserId: record.userId,
          actorRole: 'SYSTEM',
          organizationId: null,
          action: 'PASSWORD_RESET_COMPLETED',
          resourceType: 'Security',
          resourceId: record.userId,
          requestId,
          metadataJson: { summary: 'Password reset confirmed and prior sessions invalidated.' },
        },
        tx,
      );
    });

    return { message: 'Password updated cleanly. Please sign in with your new credentials.' };
  }
}
