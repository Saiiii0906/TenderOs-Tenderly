import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'node:crypto';
import { IS_PUBLIC_KEY, RequestWithPrincipal, SKIP_CSRF_KEY } from '../decorators/auth.decorators';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<RequestWithPrincipal>();
    if (SAFE_METHODS.has(req.method.toUpperCase())) {
      return true;
    }

    const skipCsrf = this.reflector.getAllAndOverride<boolean>(SKIP_CSRF_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const normalizedPath = req.path.toLowerCase().replace(/\/+$/, '');
    const isRefreshRoute = normalizedPath.endsWith('/auth/refresh');
    if (skipCsrf || (isPublic && !isRefreshRoute)) {
      return true;
    }

    // Cookie-authenticated browser sessions require double-submit CSRF header
    const hasSessionCookie =
      typeof req.cookies?.tenderly_access === 'string' ||
      typeof req.cookies?.tenderly_refresh === 'string';

    if (!req.principal?.isCookieAuth && !hasSessionCookie) {
      return true;
    }

    const cookieCsrf =
      typeof req.cookies?.tenderly_csrf === 'string' ? req.cookies.tenderly_csrf : '';
    const headerCsrf = req.header('x-csrf-token') ?? '';

    if (!cookieCsrf || !headerCsrf) {
      throw new ForbiddenException({
        errorCode: 'CSRF_TOKEN_INVALID',
        message: 'Missing CSRF protection token.',
      });
    }

    const a = Buffer.from(cookieCsrf, 'utf8');
    const b = Buffer.from(headerCsrf, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new ForbiddenException({
        errorCode: 'CSRF_TOKEN_INVALID',
        message: 'Invalid CSRF protection token.',
      });
    }

    return true;
  }
}
