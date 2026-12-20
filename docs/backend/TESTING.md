# Phase 5 & 6 Testing & Security Verification Guide

## 1. Backend Verification (`apps/api`)

All backend Jest suites run sequentially (`--runInBand`) under [jest.config.cjs](../../apps/api/jest.config.cjs). Integration and E2E suites target `tenderly_test` and require PostgreSQL, MinIO, and Mailpit running cleanly.

### Suites Implemented (6 Suites, 24 Tests Total)

1. **`test/unit/security.unit.spec.ts` (7 tests):** Env validation, AES-256-GCM + TOTP crypto, `AuditService` redaction/immutability, `RolesGuard`, `CsrfGuard`, `PlatformAdminBlindnessGuard`, and `AllExceptionsFilter`.
2. **`test/unit/phase6-scanner.unit.spec.ts` (3 tests):** `MalwareScannerService` magic-byte checks, ZIP Central Directory entry verification for `.docx`/`.xlsx`, spoofed/forged buffer rejection, EICAR/PE/PDF-JS/VBA-macro quarantine.
3. **`test/integration/database.integration.spec.ts` (5 tests):** Partial unique indexes, static `CHECK` constraints, `trg_audit_events_immutable`, transactional outbox rollback & `FOR UPDATE SKIP LOCKED` lease fencing, and post-lock `clock_timestamp()`.
4. **`test/integration/phase6-tender-lifecycle.integration.spec.ts` (2 tests):** Immutable published `TenderVersion v1` & `v2`, 72-hour substantive amendment rule enforcement (`422` vs extension), outbox notification deduplication, and concurrent amendment optimistic-version conflict (`409 STALE_TENDER_VERSION`).
5. **`test/e2e/api.e2e.spec.ts` (6 tests):** Health probes, auth/sessions/refresh reuse detection, Platform Admin Blindness, cross-tenant `404`, TOTP MFA, Mailpit password reset, and rate limiting.
6. **`test/e2e/phase6-tenders-docs.e2e.spec.ts` (1 comprehensive scenario test):** Clean MinIO staging -> outbox scan -> `clean/` version pinning, reused presigned `PUT` tamper immunity, EICAR quarantine (`403` download / `409` retry), draft vs public visibility (`404` unauthenticated / `403` Platform Admin / `0` drafts for unassigned Evaluator), invalid weight/whitespace cancellation `422`, publication, anonymized `Vendor Query #1` Q&A, buyer answer, cross-tenant denial, and tender cancellation.

### Latest Verified Backend Run

```bash
cd apps/api
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/tenderly?schema=public" \
TEST_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/tenderly_test?schema=public" \
npm run format:check && npm run typecheck && npm run lint && npm run prisma:validate && npm run test:all && npm run build
```

- `format:check`, `typecheck`, `lint`, `prisma:validate`, `build`: passed (`exit 0`).
- `test:all`: **6 suites passed, 24 tests passed**.

## 2. Frontend Integration & Live Docker E2E (`apps/web`)

1. **Vitest + React Testing Library (`npm test`):**
   - **4 files, 27 tests passed**, including updated [httpApiIntegration.test.tsx](../../apps/web/tests/integration/httpApiIntegration.test.tsx) (verifies real `GET /tenders?...` HTTP request plus explicit `501` boundary on Phase 7 `submitProposal` / Phase 8 `requestAiJob`).
2. **Playwright Mock Regression (`npm run test:e2e`):**
   - **7 passed** (`procurement.spec.ts` across WCAG 2.2 AA & mocked workflows; 2 live-stack tests skipped when `PLAYWRIGHT_LIVE_URL` is unset).
3. **Playwright Live Docker Stack (`tests/e2e/live-backend.spec.ts`):**
   - Executed against `PLAYWRIGHT_LIVE_URL=http://127.0.0.1:8081`: **2 / 2 passed**:
     - Auth, reload session restore, CSRF org switch, and scoped Vendor MinIO vault upload -> `Available`.
     - Full Phase 6 E2E journey: Buyer Officer draft creation -> MinIO upload & scan to `Available` -> publish `v1` -> anonymous public catalog discovery & document tab -> Vendor clarification query (`Vendor Query #1`) -> Buyer official answer -> `72h` amendment `v2` -> verified public tender detail with zero vendor PII leak.

## 3. Skipped / Environment-Scoped Checks

- Live `clamd` daemon scan (`docker compose --profile scanner`) was skipped in default macOS test runs because `clamav/clamav:stable` downloads ~400 MB `.cvd` definitions on boot; `SCANNER_MODE=dev_signature` magic-byte/ZIP-CD/EICAR verification ran end-to-end across unit, API E2E, and live Playwright suites, and the `clamd` TCP `zINSTREAM` path is ready behind `SCANNER_MODE=clamav`.
