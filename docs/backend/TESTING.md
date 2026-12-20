# Phases 5–7 Testing & Security Verification Guide

## 1. Backend Verification (`apps/api`)

All backend Jest suites run sequentially (`--runInBand`) under [jest.config.cjs](../../apps/api/jest.config.cjs). Integration and E2E suites target `tenderly_test` and require PostgreSQL, MinIO, and Mailpit running cleanly.

### Suites Implemented (8 Suites, 28 Tests Total)

1. **`test/unit/security.unit.spec.ts` (7 tests):** Env validation, AES-256-GCM + TOTP crypto, `AuditService` redaction/immutability, `RolesGuard`, `CsrfGuard`, `PlatformAdminBlindnessGuard`, and `AllExceptionsFilter`.
2. **`test/unit/phase6-scanner.unit.spec.ts` (3 tests):** `MalwareScannerService` magic-byte checks, ZIP Central Directory entry verification for `.docx`/`.xlsx`, spoofed/forged buffer rejection, EICAR/PE/PDF-JS/VBA-macro quarantine.
3. **`test/integration/database.integration.spec.ts` (5 tests):** Partial unique indexes, static `CHECK` constraints, `trg_audit_events_immutable`, transactional outbox rollback & `FOR UPDATE SKIP LOCKED` lease fencing, and post-lock `clock_timestamp()`.
4. **`test/integration/phase6-tender-lifecycle.integration.spec.ts` (2 tests):** Immutable published `TenderVersion v1` & `v2`, 72-hour substantive amendment rule enforcement (`422` vs extension), outbox notification deduplication, and concurrent amendment optimistic-version conflict (`409 STALE_TENDER_VERSION`).
5. **`test/integration/phase7-proposals-eval-awards.integration.spec.ts` (3 tests):** Scheduled `PUBLISHED -> SUBMISSION_CLOSED` automation via row lock + `clock_timestamp()`, concurrent draft/submit race protection + `Idempotency-Key` replay, `Prisma.Decimal` QCBS rankings, `RECUSED` evaluator exclusion, immutable submitted scores / locked qualification, and `DUAL_APPROVAL` SoD.
6. **`test/e2e/api.e2e.spec.ts` (6 tests):** Health probes, auth/sessions/refresh reuse detection, Platform Admin Blindness, cross-tenant `404`, TOTP MFA, Mailpit password reset, and rate limiting.
7. **`test/e2e/phase6-tenders-docs.e2e.spec.ts` (1 comprehensive scenario test):** Clean MinIO staging -> outbox scan -> `clean/` version pinning, reused presigned `PUT` tamper immunity, EICAR quarantine (`403` download / `409` retry), draft vs public visibility, invalid weight/whitespace cancellation `422`, publication, anonymized Q&A, buyer answer, cross-tenant denial, and tender cancellation.
8. **`test/e2e/phase7-full-lifecycle.e2e.spec.ts` (1 comprehensive scenario test):** Full Two-Envelope procurement end-to-end across HTTP + MinIO + Postgres: RFP upload, Vendor A draft/submit/withdraw/attempt #2, Vendor B submit, Cover 2 scope isolation (`422`), Platform Admin Blindness (`403`), scheduled closure, `409 BEFORE_OPENING_TIME`, Cover 1 opening, Evaluator COI Gate (`403` pre-COI download -> unlock Cover 1 -> Cover 2 still `403`), score submission, `qualify-technical` + `TECH_DISQUALIFIED` Cover 2 permanent lock, `open-financial`, single-bid override validation, `403 SELF_APPROVAL_FORBIDDEN`, Org Admin approval, public award notice (`AwardPublication`), and revocation (`AWARD_REVOKED`).

### Verification Command

```bash
cd apps/api
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/tenderly?schema=public" \
TEST_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/tenderly_test?schema=public" \
npm run format:check && npm run typecheck && npm run lint && npm run prisma:validate && npm run test:all && npm run build
```

## 2. Frontend Integration & Live Docker E2E (`apps/web`)

1. **Vitest + React Testing Library (`npm test`):**
   - **4 files, 27 tests passed**, including updated [httpApiIntegration.test.tsx](../../apps/web/tests/integration/httpApiIntegration.test.tsx) (verifying real `submitProposal` + `Idempotency-Key` header, real `GET /tenders?...`, and explicit `501 PHASE_NOT_IMPLEMENTED` on Phase 8 `requestAiJob`).
2. **Playwright Mock & Accessibility Suite (`procurement.spec.ts`):**
   - **7 passed** across WCAG 2.2 AA (`@axe-core/playwright`), Buyer/Vendor/Evaluator/Award flows, Platform Admin blindness, responsive breakpoints, and `prefers-reduced-motion`.
3. **Playwright Live Docker Stack (`tests/e2e/live-backend.spec.ts`, `PLAYWRIGHT_LIVE_URL=http://127.0.0.1:8081`):**
   - **3 / 3 passed**:
     - Auth, reload session restore, CSRF org switch, and scoped Vendor MinIO vault upload -> `Available`.
     - Full Phase 6 E2E journey (draft -> MinIO scan -> publish -> catalog -> Q&A -> `72h` amendment).
     - Full Phase 7 Two-Envelope E2E journey (Buyer publish -> Vendor Cover 1 + Cover 2 MinIO upload & scan -> binding submit + receipt -> live Docker OutboxWorker `PUBLISHED -> SUBMISSION_CLOSED` -> Cover 1 open & Assign Evaluator -> Evaluator COI clear, Cover 1 inspect & score -> Technical qualification lock & Cover 2 unlock -> DUAL_APPROVAL SoD block & Org Admin approval -> Public Award Notice verification).

## 3. Skipped / Environment-Scoped Checks

- Live `clamd` daemon scan (`docker compose --profile scanner`) was skipped in default macOS test runs because `clamav/clamav:stable` downloads ~400 MB `.cvd` signatures on boot; `SCANNER_MODE=dev_signature` magic-byte/ZIP-CD/EICAR verification ran across all unit, API E2E, and live Playwright suites.
