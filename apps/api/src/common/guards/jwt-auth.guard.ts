import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { IS_PUBLIC_KEY, RequestWithPrincipal } from '../decorators/auth.decorators';
import { getRequestContext } from '../types/request-context';
import type { RoleType } from '@prisma/client';

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  mid: string | null;
  orgId: string | null;
  role: RoleType | null;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest<RequestWithPrincipal>();

    const authHeader = req.header('authorization');
    const bearerToken =
      authHeader && authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : undefined;
    const cookieToken =
      typeof req.cookies?.tenderly_access === 'string' ? req.cookies.tenderly_access : undefined;

    const rawToken = bearerToken ?? cookieToken;
    const isCookieAuth = !bearerToken && Boolean(cookieToken);

    if (!rawToken) {
      if (isPublic) return true;
      throw new UnauthorizedException({
        errorCode: 'UNAUTHORIZED',
        message: 'Authentication required.',
      });
    }

    let claims: AccessTokenClaims;
    try {
      claims = await this.jwtService.verifyAsync<AccessTokenClaims>(rawToken, {
        secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
        issuer: this.configService.getOrThrow<string>('JWT_ISSUER'),
        audience: this.configService.getOrThrow<string>('JWT_AUDIENCE'),
        algorithms: ['HS256'],
      });
    } catch {
      if (isPublic) return true;
      throw new UnauthorizedException({
        errorCode: 'SESSION_EXPIRED',
        message: 'Access token is invalid or expired.',
      });
    }

    const session = await this.prisma.session.findUnique({
      where: { id: claims.sid },
      include: { user: true },
    });

    if (
      !session ||
      session.revokedAt !== null ||
      session.expiresAt.getTime() <= Date.now() ||
      session.userId !== claims.sub ||
      session.user.status !== 'ACTIVE'
    ) {
      if (isPublic) return true;
      throw new UnauthorizedException({
        errorCode: 'SESSION_REVOKED',
        message: 'Session has been revoked or expired.',
      });
    }

    let activeMembershipId: string | null = claims.mid;
    let activeOrgId: string | null = claims.orgId;
    let activeOrgType: 'BUYER' | 'VENDOR' | null = null;
    let activeRole: RoleType | null = claims.role;

    if (claims.mid) {
      const membership = await this.prisma.membership.findUnique({
        where: { id: claims.mid },
        include: {
          organization: true,
          roleAssignments: { where: { active: true }, take: 1 },
        },
      });
      if (
        !membership ||
        membership.userId !== claims.sub ||
        membership.status !== 'ACTIVE' ||
        membership.roleAssignments.length === 0
      ) {
        if (isPublic) return true;
        throw new ForbiddenException({
          errorCode: 'MEMBERSHIP_INACTIVE',
          message: 'Organization membership is no longer active.',
        });
      }
      if (
        membership.organization.status === 'SUSPENDED' ||
        membership.organization.status === 'REJECTED'
      ) {
        if (isPublic) return true;
        throw new ForbiddenException({
          errorCode: 'ORG_SUSPENDED',
          message: 'Active organization is suspended or rejected.',
        });
      }
      activeMembershipId = membership.id;
      activeOrgId = membership.organizationId;
      activeOrgType = membership.organization.orgType;
      activeRole = membership.roleAssignments[0].role;
    }

    req.principal = {
      userId: session.user.id,
      email: session.user.email,
      fullName: session.user.fullName,
      sessionId: session.id,
      activeMembershipId,
      activeOrgId,
      activeOrgType,
      activeRole,
      isCookieAuth,
    };

    const store = getRequestContext();
    if (store) {
      store.principal = req.principal;
    }

    return true;
  }
}
