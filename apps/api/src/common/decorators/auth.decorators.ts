import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { RoleType } from '@prisma/client';
import { Request } from 'express';
import { AuthenticatedPrincipal } from '../types/request-context';

export const IS_PUBLIC_KEY = 'tenderly:is_public';
export const ROLES_KEY = 'tenderly:roles';
export const DENY_PLATFORM_ADMIN_KEY = 'tenderly:deny_platform_admin';
export const SKIP_CSRF_KEY = 'tenderly:skip_csrf';
export const REQUIRE_ACTIVE_ORG_KEY = 'tenderly:require_active_org';

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
export const Roles = (...roles: RoleType[]) => SetMetadata(ROLES_KEY, roles);
export const DenyPlatformAdmin = () => SetMetadata(DENY_PLATFORM_ADMIN_KEY, true);
export const SkipCsrf = () => SetMetadata(SKIP_CSRF_KEY, true);
export const RequireActiveOrg = () => SetMetadata(REQUIRE_ACTIVE_ORG_KEY, true);

export interface RequestWithPrincipal extends Request {
  requestId?: string;
  principal?: AuthenticatedPrincipal;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedPrincipal => {
    const req = ctx.switchToHttp().getRequest<RequestWithPrincipal>();
    if (!req.principal) {
      throw new Error('CurrentUser accessed on unauthenticated route');
    }
    return req.principal;
  },
);

export const OptionalUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedPrincipal | undefined => {
    const req = ctx.switchToHttp().getRequest<RequestWithPrincipal>();
    return req.principal;
  },
);
