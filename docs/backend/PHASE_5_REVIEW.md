# Phase 5 Review & Readiness Report

## 1. Phase 5 Verification Matrix

| Check | Scope | Result |
| --- | --- | --- |
| `apps/api` format, typecheck, lint, `prisma validate` | Full NestJS + Prisma backend | Passed |
| `apps/api` Jest (`test/unit`, `test/integration`, `test/e2e`) | 3 suites (`security.unit`, `database.integration`, `api.e2e`) | **18 / 18 passed** |
| `apps/api` production build (`nest build`) | Compiled `dist/` output | Passed |
| `apps/web` format, typecheck, lint, Vite build | Full React 19 + TS frontend (`VITE_API_MODE` HTTP + mock) | Passed |
| `apps/web` Vitest (`npm test`) | 4 test files (`core`, `components`, `workflows`, `httpApiIntegration`) | **27 / 27 passed** |
| `apps/web` Playwright mock suite | `procurement.spec.ts` (axe WCAG 2.2 AA, roles, flows) | **7 passed** (live spec skipped when `PLAYWRIGHT_LIVE_URL` unset) |
| `apps/web` Playwright live Docker stack | `live-backend.spec.ts` against `http://127.0.0.1:8081` | **1 / 1 passed** (Postgres auth, reload restore, CSRF org switch, MinIO presigned PUT + `confirm`) |
| Docker Compose runtime (`docker compose ps`) | `postgres`, `minio`, `mailpit`, `api` (:3000), `web` (:8081) | All 5 running/healthy |

## 2. Architecture & Security Checklist

- **NestJS v11 LTS Baseline:** Pinned NestJS v11 (`^11.1.0`) because `@nestjs/*` v12 published pure ESM incompatible with CJS `ts-jest`.
- **PostgreSQL 37-Model Schema & Invariants:** Deployed `20261220000000_init` and `20261220000001_db_invariants` to empty DBs; verified partial unique indexes, static CHECK constraints, `clock_timestamp()` after `FOR UPDATE`, `SKIP LOCKED` outbox leasing, and `trg_audit_events_immutable`.
- **Platform Admin Blindness:** Global `PlatformAdminBlindnessGuard` runs ahead of `RolesGuard`, blocking private procurement controllers (`403 PLATFORM_ADMIN_BLINDNESS` + `PLATFORM_ADMIN_BLINDNESS_BLOCKED` audit), while `GET /api/v1/admin/ai-telemetry` returns operational metrics without `AiResult` or `AiEvidence`.
- **Boundary Discipline:** Phase 6–8 endpoints (tenders, clarifications, proposals, envelopes, COI/scoring, awards, AI inference) remain unimplemented and return explicit `501 PHASE_NOT_IMPLEMENTED` in `httpApiClient.ts` without falling back to `mockApiClient.ts`.
- **Unresolved Decisions Preserved:** BD-01 (Platform Admin Blindness implemented strictly), BD-03 (logical sealing columns/tables seeded), BD-04 (72-hour baseline left unresolved for Phase 6), BD-05 (AI worker deferred to Phase 8), BD-06 (`SINGLE_OFFICER` / `DUAL_APPROVAL` configurable per organization).
- **Pre-existing File Preserved:** `docs/architecture/SYSTEM_ARCHITECTURE.md` retains its prior local modification untouched and is excluded from the Phase 5 commit.

## 3. CodeRabbit CLI Review & Resolutions

- **Frontend (`--dir apps/web`, `--uncommitted --include-untracked`):** Reported `2` minor confirmed findings and `3` unverified findings (`exit 0`). All verified/confirmed issues were fixed cleanly:
  1. Added error handling (`try/catch`) and error clearing on edit/retry for password reset requests (`AuthPages.tsx`).
  2. Guarded `ProtectedRoute` (`isRestoringSession && !user`) and `login()` so an active login is never masked behind the initial `getMe()` skeleton (`RouteGuards.tsx`, `AuthContext.tsx`).
  3. Captured `epoch = ++authEpochRef.current` inside `logout()` so a slow server logout cannot wipe a subsequent sign-in session (`AuthContext.tsx`).
  4. Changed `updateVendorProfile` (`httpApiClient.ts` + optional `categories` in `vendors.controller.ts`) so omitting `categories` preserves saved categories instead of overwriting with `[]`.
- **Backend (`--dir apps/api`, `--uncommitted --include-untracked`):** Reported `12` confirmed findings and `15` unverified findings (`exit 0`). Resolved all 12 confirmed findings + key valid unverified items:
  1. **Post-lock Deadline Clock (`TransactionService`):** Split `SELECT ... FOR UPDATE` and `getAuthoritativeUtc(tx)` (`clock_timestamp()`) so waits up to `lockTimeoutMs` cannot compare against pre-lock timestamps.
  2. **Outbox Worker Lease Fencing (`OutboxService`):** Scoped `markDone` and `markFailedWithBackoff` to `{ id, status: 'PROCESSING', lockedBy: workerId }` (`updateMany`) so expired leases cannot overwrite another worker's completion.
  3. **SMTP TLS Policy (`MailService`):** Restricted `ignoreTLS: true` to local relays (`127.0.0.1`, `localhost`, `mailpit`) and enforced `requireTLS: true` on non-local SMTP hosts.
  4. **Concurrency-Safe Auth & Recovery (`AuthService`):** Rejected `enrollMfa()` when MFA is already enabled (`409 MFA_ALREADY_ENABLED`), guarded `verifyAndEnableMfa` on expected encrypted secret (`409 MFA_STATE_CHANGED`), converted recovery-code consumption and password-reset token redemption to conditional `updateMany` inside transactions (`usedAt: null`), and made refresh-token revocation conditional (`revokedAt: null`) so concurrent replay triggers full session-family revocation.
  5. **CSRF Path Normalization & JWT Public Route Bypass (`CsrfGuard`, `JwtAuthGuard`):** Normalized trailing slashes/casing for `/auth/refresh` CSRF enforcement and prevented stale cookies with inactive memberships from blocking `@Public()` routes.
  6. **Org & Document Concurrency/Filters (`OrganizationsService`, `DocumentsController`, `AuditController`, `seed.ts`):** Locked organization rows `FOR UPDATE` inside `updateStatus`, `updateMemberRole`, and `deactivateMember` transactions; validated `listOrganizations` pagination/status filters; preserved explicit empty filters on `GET /documents?ids=...`; RFC 4180 CSV-escaped all audit CSV columns; and resolved dynamic upserted IDs in `prisma/seed.ts`.
  7. Re-ran full `apps/api`, Docker rebuild (`api` + `web`), `apps/web`, Vitest, and Playwright mock + live verification suites after final edits — all passed cleanly.

