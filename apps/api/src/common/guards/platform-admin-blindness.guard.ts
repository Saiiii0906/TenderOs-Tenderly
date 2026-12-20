import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuditService } from '../../modules/audit/audit.service';
import { DENY_PLATFORM_ADMIN_KEY, RequestWithPrincipal } from '../decorators/auth.decorators';

@Injectable()
export class PlatformAdminBlindnessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auditService: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const denyPlatformAdmin = this.reflector.getAllAndOverride<boolean>(DENY_PLATFORM_ADMIN_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!denyPlatformAdmin) {
      return true;
    }

    const req = context.switchToHttp().getRequest<RequestWithPrincipal>();
    if (req.principal?.activeRole === 'PLATFORM_ADMIN') {
      await this.auditService.append({
        actorUserId: req.principal.userId,
        actorRole: 'PLATFORM_ADMIN',
        organizationId: null,
        action: 'PLATFORM_ADMIN_BLINDNESS_BLOCKED',
        resourceType: 'Security',
        resourceId: req.originalUrl,
        requestId: req.requestId ?? 'unknown',
        metadataJson: {
          method: req.method,
          path: req.originalUrl,
          reason: 'Platform Administrators are prohibited from private procurement resources.',
        },
      });
      throw new ForbiddenException({
        errorCode: 'PLATFORM_ADMIN_BLINDNESS',
        message:
          'Platform Administrators are blocked from accessing private tender drafts, proposals, files, or AI contents.',
      });
    }

    return true;
  }
}
