# Authentication, Sessions, CSRF, MFA & Password Reset

Implementation: [auth.controller.ts](../../apps/api/src/modules/auth/auth.controller.ts), [auth.service.ts](../../apps/api/src/modules/auth/auth.service.ts), [jwt-auth.guard.ts](../../apps/api/src/common/guards/jwt-auth.guard.ts), [csrf.guard.ts](../../apps/api/src/common/guards/csrf.guard.ts), [crypto.util.ts](../../apps/api/src/common/utilities/crypto.util.ts).

## Authentication & Session Architecture

1. **Password Hashing:** Argon2id (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 1`). Plaintext passwords are never logged or stored. Generic `INVALID_CREDENTIALS` (`401`) is returned for bad email, bad password, or suspended accounts to prevent account enumeration.
2. **Cookies (Browser Auth):**
   - `tenderly_access` — `HttpOnly`, `SameSite=Lax`, `Path=/api/v1`, 15-minute TTL, signed HS256 JWT (`iss=tenderly-api`, `aud=tenderly-web`, `sid`, `sub`, `orgId`, `role`, `orgType`).
   - `tenderly_refresh` — `HttpOnly`, `SameSite=Lax`, `Path=/api/v1`, 7-day TTL, opaque random token stored only as `HMAC-SHA256(SESSION_SECRET, raw)` (`Session.refreshTokenHash`).
   - `tenderly_csrf` — `httpOnly: false`, `SameSite=Lax`, `Path=/`, readable by the React app to send `X-CSRF-Token`.
   - `COOKIE_SECURE` is `false` only in HTTP localhost dev/Docker and enforced `true` when `NODE_ENV=production`.
3. **Bearer Mode:** Non-browser / API clients may present `Authorization: Bearer <accessToken>`. `JwtAuthGuard` still verifies `Session.revokedAt IS NULL`, `Session.expiresAt > now`, `User.status = ACTIVE`, and active `Membership` status on every request.
4. **Refresh Token Rotation & Reuse Detection:**
   - `POST /api/v1/auth/refresh` compares HMAC hash against `Session.refreshTokenHash`, issues a new refresh secret, updates `Session.refreshTokenHash` + `previousTokenHash`, and rotates `tenderly_csrf`.
   - Presenting an already-rotated `previousTokenHash` revokes the entire session (`revokedAt = now()`), logs `AUTH_REFRESH_REUSE_DETECTED`, and returns `401 TOKEN_REUSE_DETECTED`.
5. **Organization Switching:** `POST /api/v1/auth/refresh` accepts `{ organizationId }`, verifies an `ACTIVE` `Membership` + `ACTIVE` (or verified onboarding) organization context for the caller, updates `Session.activeOrgId`, re-issues JWT/cookies, and logs `AUTH_ORG_SWITCHED`.

## CSRF Protection (`CsrfGuard`)

- Safe HTTP methods (`GET`, `HEAD`, `OPTIONS`) pass without CSRF check.
- Any state-changing request (`POST`, `PUT`, `PATCH`, `DELETE`) presenting cookie auth (`tenderly_access` or `tenderly_refresh`)—including `/api/v1/auth/refresh` even though it is `@Public()`—must supply a matching `X-CSRF-Token` header verified with `crypto.timingSafeEqual`. Missing or mismatched tokens throw `403 CSRF_TOKEN_INVALID`.

## TOTP Multi-Factor Authentication (MFA)

Implemented via native RFC 6238 HMAC-SHA1 (`crypto.util.ts`) + AES-256-GCM encryption:
1. `POST /api/v1/auth/mfa/enroll` generates a Base32 TOTP secret, encrypts it into `User.mfaSecretEnc`, creates 6 single-use recovery codes (stored hashed via `HMAC-SHA256`), and returns the `otpauth://` provisioning URI + recovery codes **once**.
2. `POST /api/v1/auth/mfa/verify` (throttled `10/min`) validates the 6-digit TOTP code (`±1` 30s time window) and sets `User.mfaEnabled = true`.
3. `POST /api/v1/auth/login` rejects MFA-enabled users with `401 MFA_REQUIRED` if `totpCode` is absent, and accepts a valid TOTP code or unused recovery code.
4. `POST /api/v1/auth/mfa/disable` requires both password verification and a valid TOTP/recovery code, revoking other active sessions.

## Password Reset Workflow

1. `POST /api/v1/auth/password-reset/request` (throttled `5/min`) always returns a generic `200` acceptance message regardless of email existence (anti-enumeration). For existing active users, it creates a 15-minute `PasswordResetToken` (hashed with `HMAC-SHA256`) and dispatches an email via [MailService](../../apps/api/src/infrastructure/mail/mail.service.ts) to Mailpit (`SMTP_HOST:SMTP_PORT`).
2. `POST /api/v1/auth/password-reset/confirm` (throttled `10/min`) validates token expiration and `usedAt IS NULL`, hashes the new password with Argon2id, marks the token consumed, and revokes **all active sessions** for the user atomically in a transaction.
