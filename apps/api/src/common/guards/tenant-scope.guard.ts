import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { REQUIRE_ACTIVE_ORG_KEY, RequestWithPrincipal } from '../decorators/auth.decorators';

@Injectable()
export class TenantScopeGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requireOrg = this.reflector.getAllAndOverride<boolean>(REQUIRE_ACTIVE_ORG_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requireOrg) {
      return true;
    }

    const req = context.switchToHttp().getRequest<RequestWithPrincipal>();
    const orgId = req.principal?.activeOrgId;
    if (!orgId) {
      throw new ForbiddenException({
        errorCode: 'ORG_CONTEXT_REQUIRED',
        message: 'An active verified organization context is required.',
      });
    }

    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
      select: { status: true },
    });
    if (!org || org.status !== 'ACTIVE') {
      throw new ForbiddenException({
        errorCode: 'ORG_NOT_ACTIVE',
        message: 'Organization must be active to perform this action.',
      });
    }

    return true;
  }
}
