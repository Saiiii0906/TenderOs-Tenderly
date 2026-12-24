# Phase 10B.1 — Live Backend Verification Report

**Date:** 2026-12-24  
**Target Stack:** Docker Compose (`tenderly-postgres`, `tenderly-minio`, `tenderly-mailpit`, `tenderly-api`, `tenderly-ai-worker`, `tenderly-web`)  
**AI Mode:** `AI_MODE=ollama` (`tenderly-ai-worker` healthy at `127.0.0.1:8001/health/ready`)  
**ngrok Status:** Offline (verified)  
**Final Live Suite Result:** **108 / 108 checks passed, 0 failed**

---

## 1. Confirmed Defect Fixed

### Cover 2 Financial Scoring Blocked After Technical Qualification Lock
- **Location:** `apps/api/src/modules/evaluations/evaluations.service.ts` (`upsertScores`)
- **Defect:** `EvaluationsService.upsertScores` checked `techQualLocked` and `existingSubmitted` (all `SUBMITTED` scores for the proposal) **before** inspecting the submitted `dto.scores` criteria categories. Once `qualify-technical` locked technical qualification and `open-financial` unlocked Cover 2, submitting `FINANCIAL` criteria scores via `PUT /api/v1/tenders/:tenderId/proposals/:proposalId/scores` failed with `409 TECH_QUAL_LOCKED`.
- **Fix:**
  - Validated `normalizedEntries` first (preserving `INVALID_CRITERION`, `ENVELOPE_LOCKED` before `cover2Opened`, and `SCORE_OUT_OF_RANGE`).
  - Scoped `TECH_QUAL_LOCKED` so it blocks `TECHNICAL` criteria modifications (or any submission before `cover2Opened`), while permitting `FINANCIAL` criteria scoring after `open-financial`.
  - Scoped `SCORES_ALREADY_SUBMITTED` to `criteriaId: { in: targetCriterionIds }` so previously submitted technical scores remain immutable without blocking initial financial score submission.
  - Updated `dto.submit` completeness check so post-qualification financial submissions require all `FINANCIAL` criteria.
- **Verification:** `apps/api` `typecheck`, `lint`, `test:unit` (2 suites, 11 tests), `nest build`, rebuilt `tenderly-api` Docker image, and re-ran full live verification (**108/108 passed**).

---

## 2. Live Endpoint Coverage Summary

| Domain | Endpoints Verified Live | Status | Key Security & Business Checks Verified |
| :--- | :--- | :--- | :--- |
| **Health** | `GET /health/live`, `GET /health/ready` | **PASSED** | `200 ok`, PostgreSQL `up`, S3/MinIO `up` |
| **Auth & Sessions** | `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`, `GET /auth/sessions`, `DELETE /auth/sessions/:sessionId`, `POST /auth/mfa/enroll`, `POST /auth/mfa/verify`, `POST /auth/mfa/disable`, `POST /auth/password-reset/request`, `POST /auth/password-reset/confirm` | **PASSED** | Invalid credentials (`401`), login rate limit (`429`), CSRF + HttpOnly cookies, refresh rotation, cross-tenant session delete denied (`404`), immediate session invalidation (`401`), invalid TOTP rejected (`401`), anti-enumeration reset (`200`), invalid reset token (`400`) |
| **Users** | `GET /users/me`, `PATCH /users/me` | **PASSED** | Profile read & mutation verified by read-back |
| **Organizations & Memberships** | `POST /organizations`, `GET /organizations`, `GET /organizations/directory/buyers`, `GET /organizations/:orgId`, `PATCH /organizations/:orgId/status`, `PATCH /organizations/:orgId/settings`, `GET/POST /organizations/:orgId/memberships`, `PATCH .../role`, `DELETE .../:membershipId` | **PASSED** | Duplicate Tax ID (`409`), Platform Admin status activation (`200`), non-admin status denied (`403`), cross-tenant settings denied (`403`), `amendmentExtensionHours < 24` (`422`), `VENDOR` role in `BUYER` org denied (`422`), non-admin org list scoped to own org |
| **Vendors** | `GET /vendors/profile`, `PUT /vendors/profile` | **PASSED** | Buyer org denied (`403`), Decimal turnover & categories persisted |
| **Documents (S3/MinIO)** | `POST /documents/upload-requests`, MinIO `PUT`, `POST /documents/:fileId/confirm`, `GET /documents`, `GET /documents/:fileId/status`, `POST /documents/:fileId/download-url`, `POST /documents/:fileId/retry-scan` | **PASSED** | Async scan to `AVAILABLE` (`202` -> `200`), Platform Admin blindness (`403` on list & download), retry on non-failed (`409`), Cover 2 download blocked before opening (`404`) |
| **Tenders** | `POST /tenders`, `GET /tenders`, `GET /tenders/:tenderId`, `PATCH /tenders/:tenderId`, `POST /tenders/:tenderId/publish`, `POST /tenders/:tenderId/amendments`, `POST /tenders/:tenderId/close-submissions`, `POST /tenders/:tenderId/cancel` | **PASSED** | Invalid deadline order (`422`), draft hidden from public (`404`) & Platform Admin (`403`), published edit rejected (`409`), v2 amendment & read-back, pre-deadline close blocked (`409`), post-deadline close (`200`) |
| **Clarifications** | `POST /tenders/:tenderId/clarifications`, `POST .../answer`, `GET /tenders/:tenderId/clarifications` | **PASSED** | Vendor question (`201`), Buyer answer (`201`), public Q&A read-back (`200`) |
| **Proposals** | `POST /tenders/:tenderId/proposals`, `GET /proposals/mine`, `GET /tenders/:tenderId/proposals/mine`, `PUT /tenders/:tenderId/proposals/:proposalId`, `POST .../submit`, `GET .../receipt`, `POST .../withdraw` | **PASSED** | Buyer denied (`403`), `TENDER_VERSION_CHANGED` (`409`), `Idempotency-Key` replay (`201`), receipt read (`200`), withdraw (`200`) & resubmission (`201`) |
| **Sealed Envelopes** | `POST .../open-combined`, `POST .../open-technical`, `POST .../qualify-technical`, `POST .../open-financial` | **PASSED** | Cover 2 opening blocked pre-qualification (`409`), `open-technical` (`200`), `qualify-technical` (`200`), `open-financial` (`200`), Single-Envelope `open-combined` (`200`) |
| **Evaluations** | `POST .../evaluators`, `POST .../coi-declaration`, `PUT .../proposals/:proposalId/scores`, `GET .../evaluation`, `GET .../comparison` | **PASSED** | Pre-COI scoring blocked (`403`), pre-Cover-2 financial scoring blocked (`403`), Cover 1 & Cover 2 scoring (`200`), `DECLARED_CONFLICT` recusal blocks comparison (`403`), evaluation & comparison read-back (`200`) |
| **Awards** | `POST .../awards`, `POST .../approve`, `POST .../publish`, `GET .../award`, `POST .../revoke` | **PASSED** | Self-approval blocked in `DUAL_APPROVAL` (`403`), Org Admin approval (`200`), publish (`200`), public award notice (`200`), short revocation reason rejected (`422`), revoke (`200`) |
| **AI Jobs & Telemetry** | `POST /ai/jobs`, `GET /ai/jobs/:jobId`, `GET /tenders/:tenderId/ai-jobs`, `GET /admin/ai-telemetry` | **PASSED** | Platform Admin denied on `/ai/jobs` & `/ai/jobs/:jobId` (`403`), pre-opening `PROPOSAL_COMPARISON` blocked (`403`), `TENDER_SUMMARY` queued (`202`) & polled (`200`), Platform Admin telemetry (`200`), non-admin denied (`403`) |
| **Audit & Notifications** | `GET /audit-events` (JSON & CSV), `GET /audit-events/summary`, `GET /notifications`, `PATCH /notifications/:id/read` | **PASSED** | Officer denied summary (`403`), Org Admin summary (`200`), CSV export (`200`), cross-user notification read denied (`404`), own notification read (`200`) |

---

## 3. Coverage Gaps & Unimplemented Routes

- **Unimplemented Routes:** `0` — all controller routes defined in `apps/api/src/modules/` are implemented.
- **Live Execution Gap:**
  - `PATCH /api/v1/ai/jobs/:jobId/review`: Not executed during this live run because the local host Ollama daemon was not running, leaving the newly queued `TENDER_SUMMARY` job in `QUEUED` while `tenderly-ai-worker` cleanly retried `/chat/completions` with bounded backoff.
  - `POST /api/v1/auth/logout` (authenticated): Tested unauthenticated (`401`); authenticated session revocation was verified live via `DELETE /api/v1/auth/sessions/:sessionId` (`204` -> subsequent `GET /auth/me` returned `401`).
