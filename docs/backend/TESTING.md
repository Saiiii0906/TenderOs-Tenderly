# Phase 5 Testing & Security Verification Guide

## 1. Backend Verification (`apps/api`)

All backend Jest suites run sequentially (`--runInBand`) under [jest.config.cjs](../../apps/api/jest.config.cjs). Integration and E2E suites target `tenderly_test` (never `tenderly` or production schemas) and require PostgreSQL, MinIO, and Mailpit running (e.g. via `docker compose up -d postgres minio mailpit`).

### Suites Implemented

1. **Unit Tests (`test/unit/security.unit.spec.ts`, 7 tests):**
   - Environment validation (`validateEnv()`): rejects short secrets, `COOKIE_SECURE=false` in production, and `ALLOW_DEV_SEED=true` in production.
   - Crypto utilities: AES-256-GCM round-trip encryption/decryption and RFC 6238 TOTP code generation/verification.
   - `AuditService`: verifies append-only API surface (no `update`/`delete`) and automatic redaction of credentials and financial secrets.
   - Guards & exception normalization: `RolesGuard`, `CsrfGuard`, `PlatformAdminBlindnessGuard`, and `AllExceptionsFilter` stack-trace suppression.
2. **PostgreSQL Integration Tests (`test/integration/database.integration.spec.ts`, 5 tests):**
   - Unique email and partial unique `uq_active_role_per_membership`.
   - Partial unique `uq_active_proposal_per_vendor`, `uq_active_award_per_tender`, and static `CHECK` constraints (`chk_tenders_deadline_order`, `chk_tender_versions_weight_range`).
   - Immutability trigger `trg_audit_events_immutable` blocking `UPDATE` and `DELETE` on `audit_events`.
   - Transactional Outbox rollback atomicity and PostgreSQL `FOR UPDATE SKIP LOCKED` worker claiming + lease recovery / backoff.
   - Authoritative post-lock `clock_timestamp()` check via `TransactionService.lockTenderAndCheckDeadline`.
3. **API E2E Security & Workflow Tests (`test/e2e/api.e2e.spec.ts`, 6 tests):**
   - Health probes (`/health/live`, `/health/ready` verifying Postgres + MinIO), login, invalid credentials anti-enumeration (`401`), session listing/revocation, logout, and Swagger OpenAPI spec serving.
   - Platform Admin Blindness across vendor profiles, document uploads, and aggregate AI telemetry (`403 PLATFORM_ADMIN_BLINDNESS` + `PLATFORM_ADMIN_BLINDNESS_BLOCKED` audit entry) plus cross-tenant `404` anti-enumeration.
   - Refresh token rotation, active organization switching with `X-CSRF-Token`, reuse detection revoking compromised sessions (`401 TOKEN_REUSE_DETECTED`), and cross-orgType role validation (`422 INVALID_ROLE_FOR_ORG_TYPE`).
   - TOTP MFA enrollment, verification enforcement at login (`401 MFA_REQUIRED`), and disablement.
   - Password reset request dispatch to Mailpit SMTP + reset confirmation revoking active sessions.
   - Real MinIO presigned PUT -> staging `confirm` (`SCANNING` + outbox) -> `403 FILE_NOT_AVAILABLE` enforcement prior to scan completion.

### Latest Verified Backend Run

```bash
cd apps/api
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/tenderly?schema=public" \
TEST_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/tenderly_test?schema=public" \
npm run format:check && npm run typecheck && npm run lint && npm run prisma:validate && npm run test:all && npm run build
```

- `format:check`, `typecheck`, `lint`, `prisma:validate`, `build`: passed (`exit 0`).
- `test:all`: **3 suites passed, 18 tests passed**.

## 2. Frontend Integration & Live Docker E2E (`apps/web`)

1. **Vitest + React Testing Library (`npm test`):**
   - **4 files, 27 tests passed**, including [httpApiIntegration.test.tsx](../../apps/web/tests/integration/httpApiIntegration.test.tsx) (`credentials: 'include'`, `X-CSRF-Token`, explicit `401`/`403`/`NETWORK_FAILURE`/`501 PHASE_NOT_IMPLEMENTED` propagation without mock fallback, session restoration, and cache cleanup).
2. **Playwright Mock Regression (`npm run test:e2e`):**
   - **7 passed** (across `procurement.spec.ts`, preserving Phase 4 WCAG 2.2 AA & workflow coverage); `live-backend.spec.ts` skips automatically unless `PLAYWRIGHT_LIVE_URL` is set.
3. **Playwright Live Docker Stack (`tests/e2e/live-backend.spec.ts`):**
   - Executed against `PLAYWRIGHT_LIVE_URL=http://127.0.0.1:8081` (`nginx` + NestJS API + PostgreSQL 16 + MinIO + Mailpit): **1 passed** (Platform Admin login & org queue, page reload HttpOnly session restoration via `/auth/me`, clean sign out, Procurement Officer sign in + CSRF org switch persisted across reload, and Vendor upload directly into MinIO via presigned PUT -> backend `confirm` -> `SCANNING`).
