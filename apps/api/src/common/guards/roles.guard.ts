import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RoleType } from '@prisma/client';
import { RequestWithPrincipal, ROLES_KEY } from '../decorators/auth.decorators';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<RoleType[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const req = context.switchToHttp().getRequest<RequestWithPrincipal>();
    const role = req.principal?.activeRole ?? null;
    if (!role || !requiredRoles.includes(role)) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_ROLE',
        message: 'Your active organization role does not permit this operation.',
      });
    }

    return true;
  }
}
