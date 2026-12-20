import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AllExceptionsFilter } from '../../src/common/filters/http-exception.filter';
import { CsrfGuard } from '../../src/common/guards/csrf.guard';
import { PlatformAdminBlindnessGuard } from '../../src/common/guards/platform-admin-blindness.guard';
import { RolesGuard } from '../../src/common/guards/roles.guard';
import {
  decryptAesGcm,
  encryptAesGcm,
  generateBase32Secret,
  generateTotpCode,
  verifyTotpCode,
} from '../../src/common/utilities/crypto.util';
import { validateEnv } from '../../src/config/env.validation';
import { AuditService } from '../../src/modules/audit/audit.service';

describe('Backend Security & Foundation Unit Tests', () => {
  describe('env validation', () => {
    const baseEnv = {
      NODE_ENV: 'development',
      PORT: '3000',
      DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/tenderly',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      SESSION_SECRET: 'b'.repeat(32),
      MFA_ENCRYPTION_KEY: 'c'.repeat(32),
      COOKIE_SECURE: 'false',
      ALLOW_DEV_SEED: 'false',
    };

    it('accepts valid configuration and rejects weak secrets or unsafe production flags', () => {
      const valid = validateEnv(baseEnv);
      expect(valid.PORT).toBe(3000);

      expect(() => validateEnv({ ...baseEnv, JWT_ACCESS_SECRET: 'short' })).toThrow();
      expect(() =>
        validateEnv({ ...baseEnv, NODE_ENV: 'production', COOKIE_SECURE: 'false' }),
      ).toThrow(/COOKIE_SECURE/);
      expect(() =>
        validateEnv({
          ...baseEnv,
          NODE_ENV: 'production',
          COOKIE_SECURE: 'true',
          ALLOW_DEV_SEED: 'true',
        }),
      ).toThrow(/ALLOW_DEV_SEED/);
    });
  });

  describe('AES-256-GCM and RFC 6238 TOTP crypto utilities', () => {
    it('encrypts/decrypts secrets round-trip and verifies TOTP time windows', () => {
      const key = 'encryption-key-at-least-32-chars!!';
      const secret = generateBase32Secret(20);
      const encrypted = encryptAesGcm(secret, key);
      expect(encrypted).not.toContain(secret);
      expect(decryptAesGcm(encrypted, key)).toBe(secret);

      const now = 1_700_000_000_000;
      const code = generateTotpCode(secret, now);
      expect(code).toMatch(/^\d{6}$/);
      expect(verifyTotpCode(secret, code, now)).toBe(true);
      expect(verifyTotpCode(secret, '000000', now)).toBe(false);
    });
  });

  describe('AuditService metadata sanitization & append-only contract', () => {
    it('redacts sensitive credential and financial fields cleanly and exposes no mutation methods', async () => {
      const createMock = jest.fn().mockResolvedValue({ id: 'aud-1' });
      const audit = new AuditService({ auditEvent: { create: createMock } } as never);

      expect((audit as unknown as Record<string, unknown>).update).toBeUndefined();
      expect((audit as unknown as Record<string, unknown>).delete).toBeUndefined();

      await audit.append({
        actorUserId: 'u-1',
        actorRole: 'PROCUREMENT_OFFICER',
        organizationId: 'o-1',
        action: 'TEST_EVENT',
        resourceType: 'Security',
        resourceId: 'res-1',
        requestId: 'req-1',
        metadataJson: {
          password: 'plaintext-password',
          mfaSecret: 'JBSWY3DPEHPK3PXP',
          financialTotal: '999999.00',
          safeField: 'allowed-value',
        },
      });

      const saved = createMock.mock.calls[0][0].data.metadataJson;
      expect(saved).toEqual({
        password: '[REDACTED]',
        mfaSecret: '[REDACTED]',
        financialTotal: '[REDACTED]',
        safeField: 'allowed-value',
      });
    });
  });

  describe('Authorization Guards (Roles, CSRF, PlatformAdminBlindness)', () => {
    const makeCtx = (req: Record<string, unknown>): ExecutionContext =>
      ({
        getHandler: () => () => undefined,
        getClass: () => class Dummy {},
        switchToHttp: () => ({ getRequest: () => req }),
      }) as unknown as ExecutionContext;

    it('PlatformAdminBlindnessGuard blocks PLATFORM_ADMIN and appends an audit record', async () => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(true),
      } as unknown as Reflector;
      const appendMock = jest.fn().mockResolvedValue({});
      const guard = new PlatformAdminBlindnessGuard(reflector, { append: appendMock } as never);

      await expect(
        guard.canActivate(
          makeCtx({
            method: 'GET',
            originalUrl: '/api/v1/vendors/profile',
            requestId: 'req-1',
            principal: { userId: 'u-admin', activeRole: 'PLATFORM_ADMIN' },
          }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(appendMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'PLATFORM_ADMIN_BLINDNESS_BLOCKED',
          actorRole: 'PLATFORM_ADMIN',
        }),
      );
    });

    it('CsrfGuard blocks cookie-authenticated state changes with missing or mismatched tokens', () => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(false),
      } as unknown as Reflector;
      const guard = new CsrfGuard(reflector);

      expect(() =>
        guard.canActivate(
          makeCtx({
            method: 'POST',
            path: '/api/v1/vendors/profile',
            cookies: { tenderly_access: 'jwt', tenderly_csrf: 'good-token' },
            header: () => 'wrong-token',
            principal: { isCookieAuth: true },
          }),
        ),
      ).toThrow(ForbiddenException);

      expect(
        guard.canActivate(
          makeCtx({
            method: 'POST',
            path: '/api/v1/vendors/profile',
            cookies: { tenderly_access: 'jwt', tenderly_csrf: 'good-token' },
            header: (h: string) => (h.toLowerCase() === 'x-csrf-token' ? 'good-token' : undefined),
            principal: { isCookieAuth: true },
          }),
        ),
      ).toBe(true);
    });

    it('RolesGuard enforces allowed roles fail-closed', () => {
      const reflector = {
        getAllAndOverride: jest.fn().mockReturnValue(['ORG_ADMIN']),
      } as unknown as Reflector;
      const guard = new RolesGuard(reflector);

      expect(() => guard.canActivate(makeCtx({ principal: { activeRole: 'VENDOR' } }))).toThrow(
        ForbiddenException,
      );
      expect(guard.canActivate(makeCtx({ principal: { activeRole: 'ORG_ADMIN' } }))).toBe(true);
    });
  });

  describe('AllExceptionsFilter error formatting', () => {
    it('returns normalized RFC-style error payload with requestId and hides internal details in prod', () => {
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      try {
        const jsonMock = jest.fn();
        const statusMock = jest.fn().mockReturnValue({ json: jsonMock });
        const host = {
          switchToHttp: () => ({
            getRequest: () => ({ method: 'GET', originalUrl: '/api/v1/test', requestId: 'req-99' }),
            getResponse: () => ({ status: statusMock }),
          }),
        } as unknown as ExecutionContext;

        const filter = new AllExceptionsFilter();
        filter.catch(new Error('sensitive postgres connection string'), host);

        expect(statusMock).toHaveBeenCalledWith(500);
        expect(jsonMock).toHaveBeenCalledWith(
          expect.objectContaining({
            statusCode: 500,
            errorCode: 'INTERNAL_SERVER_ERROR',
            message: 'An unexpected internal error occurred.',
            requestId: 'req-99',
          }),
        );
      } finally {
        process.env.NODE_ENV = prevEnv;
      }
    });
  });
});
