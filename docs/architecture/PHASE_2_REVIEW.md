# Tenderly — Phase 2 Architecture Review & Business Decision Register

**Version:** 2.0 (Phase 2 — Validation, BD-01..BD-06 Review, CodeRabbit & Ralph Loop)  
**Date:** 2026-12-19  
**Source of Truth:** [PRD.md](../PRD.md) · [ROADMAP.md](../ROADMAP.md)  

---

## 1. Business Decision Review (`BD-01` through `BD-06`)

| ID | Topic & Current Assumption | Architectural Impact | Recommended Approach | Risks | User Confirmation Required? | Phase 3 Unblocked? |
| :- | :--- | :--- | :--- | :--- | :---: | :---: |
| **BD-01** | **Jurisdiction & Compliance Standard:** Jurisdiction-agnostic core using GePNIC-inspired Two-Envelope workflow. | Determines configurable terminology, currency defaults, and statutory fields on `Tender` & `Organization`. | Keep `Organization.countryCode` and configurable `Tender` labels/award methods (`L1`/`QCBS`/`HIGHEST_TECH`) rather than hardcoding single-country rules. | Regional tender formats later needing custom mandatory tax/compliance fields. | Yes (before Phase 5 seed/production defaults) | **Yes** |
| **BD-02** | **Data & Audit Retention Period:** **7-year** default minimum retention for published tenders, proposals, awards, and `audit_events`. | Shapes PostgreSQL `audit_events` partitioning plan and S3 Object Lock / Glacier lifecycle rules in Phase 10. | Retain 7 years by default; keep transient `sessions` (90d), `DONE` outbox (30d), and `QUARANTINED` files (30d). | Storage cost vs legal under-retention if target market mandates 10 years. | Recommended before Phase 10 IaC | **Yes** |
| **BD-03** | **Logical vs Cryptographic Sealed Bids:** **Logical sealing** in MVP (`ProposalEnvelope.seal_state`, private S3 SSE-KMS, API/AI guards); client-side PKI/DSC deferred to `v1.2`. | Avoids browser DSC hardware plugins in MVP while reserving `encryption_scheme` & `cipher_key_envelope` columns on `ProposalEnvelope`. | Proceed with Logical Sealing (`ADR-008`) for MVP; re-evaluate PKI/DSC if enterprise/government pilot requires hardware signing at launch. | Privileged cloud/DB admins must be strictly governed via IAM/MFA + audit log shipping. | Yes (confirm MVP launch acceptability) | **Yes** |
| **BD-04** | **72-Hour Amendment Rule:** Substantive amendments within 72h of closing require `new_deadline >= GREATEST(old_deadline, amendment_time + 72h)`. | Implemented in `TenderVersionsService` using PostgreSQL `clock_timestamp()` and `Organization.amendment_extension_hours`. | Use proposed `amendment_time + 72h` floor (consistent with [PRD.md](../PRD.md) §6.2) with configurable per-org hours (`>= 24h`). | Buyers expecting `old_deadline + 72h` instead of `amendment_time + 72h`. | **Yes** (confirm interpretation) | **Yes** |
| **BD-05** | **OpenAI Data Handling & ZDR:** Do **not** assume Zero Data Retention (ZDR) is active by default; Staging/Prod require verified ZDR or approved DPA before real tender data. | Requires PII masking pre-LLM, Cover 2 exclusion pre-opening, and a Phase 10 deployment verification gate (`ADR-010`). | Develop/test with synthetic data through Phase 8; enforce ZDR/DPA verification checklist before enabling real tenant documents. | Processing real confidential vendor proposals without confirmed ZDR violates enterprise trust. | Yes (before Phase 10 staging/prod live data) | **Yes** |
| **BD-06** | **Single vs Dual Award Approval:** `Organization.award_approval_mode` defaults to `SINGLE_OFFICER` in MVP, with `DUAL_APPROVAL` supported via `AwardApproval`. | Both modes share identical `Award` + `AwardApproval` tables and `RECOMMENDED -> APPROVED -> PUBLISHED` state machine. | Keep `SINGLE_OFFICER` as MVP default and allow Buyer Org Admins to toggle `DUAL_APPROVAL` in settings (`PATCH /organizations/:orgId/settings`). | Single-officer self-approval carries higher fraud risk for large public contracts unless toggled off. | Recommended (confirm MVP default) | **Yes** |

---

## 2. Phase 2 Consistency Validation (14-Point Checklist)

| # | Verification Criterion | Result | Evidence / Notes |
| :- | :--- | :---: | :--- |
| 1 | Every MVP user story (`US-01`–`US-25`) maps to architecture components | **PASS** | Mapped across 17 NestJS modules ([SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) §3.2) and 7 React feature slices ([FRONTEND_ARCHITECTURE.md](FRONTEND_ARCHITECTURE.md) §1–2). |
| 2 | Every role maps to authorization rules | **PASS** | All 5 roles enforced via `JwtAuthGuard -> TenantScopeGuard -> RolesGuard -> PlatformAdminBlindnessGuard` ([SECURITY_ARCHITECTURE.md](SECURITY_ARCHITECTURE.md) §1). |
| 3 | Every lifecycle transition has validation & audit events | **PASS** | Tender (§6.1), Proposal/Envelope (§7), Award (§8.2), and StoredFile (§10.2) transitions emit atomic `AuditEvent` & `OutboxEvent` rows. |
| 4 | Single and Two-Envelope modes work with proposed model | **PASS** | `Tender.envelopeMode` (`SINGLE`/`TWO_ENVELOPE`) + `ProposalEnvelope.envelopeType` (`COMBINED`, `COVER_1_TECHNICAL`, `COVER_2_FINANCIAL`). |
| 5 | Financial data remains locked until authorized opening | **PASS** | `Cover 2` gated behind `OPENED_FINANCIAL` across REST responses, S3 presigning, Pino log redaction, search, exports, and Python AI worker. |
| 6 | PostgreSQL time governs deadlines | **PASS** | Authoritative `clock_timestamp()` evaluated *after* `SELECT ... FOR UPDATE` lock acquisition (explicitly avoiding `NOW()` lock-wait staleness). |
| 7 | Concurrent submissions are safe | **PASS** | Partial unique active proposal index + `Idempotency-Key` + `acknowledged_tender_version` check under `Tender` row lock. |
| 8 | AI access respects confidentiality | **PASS** | Python worker re-verifies PostgreSQL tender state, COI clearance, and Cover 2 seal state prior to S3 download and on API retrieval ([AI_ARCHITECTURE.md](AI_ARCHITECTURE.md) §3). |
| 9 | S3 access is authorized | **PASS** | Private S3 buckets, `staging/ -> clean/` copy + `s3_version_id` pinning, `SCANNING -> AVAILABLE` quarantine gate, 60–120s presigned `GET` with `Content-Disposition: attachment`. |
| 10 | Database constraints support business invariants | **PASS** | UUID PKs, `TIMESTAMPTZ`, `DECIMAL(18,2)`/`(18,4)`, partial unique indexes, deadline `CHECK` constraints, and `audit_events` immutability trigger. |
| 11 | API contracts match the data model | **PASS** | `/api/v1` endpoints, schemas, error codes (`400–500`), pagination, and anti-enumeration rules align 1:1 with Prisma models ([API_CONTRACT.md](API_CONTRACT.md)). |
| 12 | Frontend architecture supports Phase 3 design | **PASS** | Feature slices, route guards, navy/teal design tokens, loading/empty/error/deadline states ready for Stitch MCP (`docs/ux.md`). |
| 13 | No secrets are included | **PASS** | Verified zero AWS keys, OpenAI keys, JWT secrets, or `.env` values in any architecture file; private prompt docs excluded in `.git/info/exclude`. |
| 14 | No unnecessary application code introduced | **PASS** | Documentation-only phase; zero `apps/` or runtime code files created. |

---

## 3. Ralph Loop Bounded Verification Log (Max 5 Iterations)

- **Tool Availability:** Standalone `ralph` CLI is not installed in this environment; bounded manual verification iterations were executed against all Phase 2 deliverables.
- **Iteration 1 (Schema & Endpoint Cross-Check):**
  - *Findings:* (1) `EvaluationComment` in [DATABASE_DESIGN.md](DATABASE_DESIGN.md) lacked an explicit Prisma `@relation` back to `Proposal`, and `EvaluationResult` lacked a `@relation` to `Tender`. (2) `StoredFile.visibilityScope` used an untyped `String` instead of an explicit enum matching `API_CONTRACT.md`. (3) `API_CONTRACT.md` referenced `/admin/ai-telemetry` for Platform Admin AI cost monitoring without a dedicated endpoint row.
  - *Fixes Applied:* Added `EvaluationComment -> Proposal` and `EvaluationResult -> Tender` Prisma relations, added `enum FileVisibilityScope` (`PUBLIC_TENDER`, `PRIVATE_TENDER_DRAFT`, `VENDOR_VAULT`, `PROPOSAL_COVER_1`, `PROPOSAL_COVER_2`) with composite index `(organizationId, visibilityScope, status)`, and added `GET /admin/ai-telemetry` to [API_CONTRACT.md](API_CONTRACT.md).
- **Iteration 2 (Concurrency, Sealing & BD Alignment Check):**
  - *Checks:* Verified `clock_timestamp()` after `FOR UPDATE`, `Idempotency-Key` on proposal submit & AI jobs, `Cover 2` exclusion in AI worker, `BD-01`–`BD-06` non-blocking status for Phase 3, and private file exclusions in `.git/info/exclude`.
  - *Result:* All 14 validation checks passed with zero remaining schema/API mismatches. **Loop stopped cleanly at Iteration 2.**

---

## 4. CodeRabbit Review Status & Findings

- **CLI Check:** `coderabbit auth status --agent` (with `coderabbit` on `PATH`) returned `authenticated: true` (`Saiiii0906`).
- **Review Execution (Pass 1 & Pass 2):** Executed `coderabbit review --agent --uncommitted` across all Phase 2 deliverables in `docs/architecture/`. Pass 1 returned 7 findings (6 major, 1 minor); Pass 2 re-verification returned 3 findings (2 major, 1 minor) plus 1 unverified single-envelope qualification question, all resolved below.
- **Pass 1 Findings & Resolutions:**
  1. **[Major] Bind scans and downloads to an immutable object version (`SYSTEM_ARCHITECTURE.md`, `DATABASE_DESIGN.md`, `SECURITY_ARCHITECTURE.md`):** Isolated presigned `PUT`s to `staging/...`, added worker version-specific copy to immutable `clean/...` prefix on clean scan, and pinned destination `s3_version_id` on `StoredFile` and `ProposalDocument`.
  2. **[Major] Allow a new AI job after `FAILED` (`DATABASE_DESIGN.md`, `AI_ARCHITECTURE.md`):** Replaced unconditional `@unique` on `AiJob.idempotencyKey` with a partial unique index `uq_reusable_ai_job` covering `('QUEUED', 'PROCESSING', 'NEEDS_REVIEW', 'COMPLETED')` so failed jobs can be retried cleanly.
  3. **[Major] Define an opening path for single-envelope bids (`SYSTEM_ARCHITECTURE.md`, `DATABASE_DESIGN.md`, `API_CONTRACT.md`, `AI_ARCHITECTURE.md`, `SECURITY_ARCHITECTURE.md`):** Added `SealState.OPENED_COMBINED`, `POST /tenders/:tenderId/envelopes/open-combined`, and single-envelope evaluation/AI comparison access rules.
  4. **[Major] Bind the deadline in the second query (`SYSTEM_ARCHITECTURE.md`):** Bound the locked row's `submission_deadline_utc` as `$1::timestamptz` in `SELECT (clock_timestamp() < $1::timestamptz) AS within_deadline`.
  5. **[Major] Normalize technical scores before applying QCBS weight (`SYSTEM_ARCHITECTURE.md`):** Clarified that technical `EvaluationCriteria.weight` sums to `100.0000` (normalizing $S_T$ onto `0–100`) prior to applying `w_T` + `w_F` = `1.0000`.
  6. **[Major] Poll all nonterminal upload and job states (`FRONTEND_ARCHITECTURE.md`):** Updated TanStack Query `refetchInterval` to poll from initial states (`PENDING_UPLOAD`/`UPLOADED`/`SCANNING` and `QUEUED`/`PROCESSING`) until terminal states.
  7. **[Minor] Use a portable login command (`PHASE_2_REVIEW.md`):** Removed host-specific absolute path references in favor of `coderabbit auth login` with `coderabbit` on `PATH`.
- **Pass 2 Findings & Resolutions:**
  1. **[Major] Pin-only uploads can fail on download (`SYSTEM_ARCHITECTURE.md`):** Removed the ambiguous pin-only branch so all clean uploads follow one consistent version-specific `CopyObject` from `staging/...` to `clean/...` and record the destination `s3_version_id`.
  2. **[Major] Exempt vendors' own proposals from buyer seal gate (`SECURITY_ARCHITECTURE.md`):** Scoped `ProposalEnvelope.seal_state` gating to Buyer/AI access while preserving owning Vendor read/download access before opening.
  3. **[Minor] Test isolation from reused PUTs instead of rejecting reuse (`SECURITY_ARCHITECTURE.md`):** Updated Threat #8 verification to test that reusing a staging presigned `PUT` cannot alter the served `clean/` object or `s3_version_id`.
  4. **[Unverified] Single-envelope qualification path (`SYSTEM_ARCHITECTURE.md`, `API_CONTRACT.md`):** Clarified `POST /tenders/:tenderId/envelopes/qualify-technical` records `EvaluationResult.techStatus = TECH_QUALIFIED` / `TECH_DISQUALIFIED` for both `TWO_ENVELOPE` (Cover 1) and `SINGLE` (`COMBINED`) tenders prior to Award.
- **Pass 3 Findings & Resolutions (0 Critical/Major, 1 Minor, 1 Unverified):**
  1. **[Minor] Clean copy source version pinning (`SYSTEM_ARCHITECTURE.md`):** Specified that the scan worker captures `stagingVersionId` directly from `GetObject` during scan and passes `CopySource: "...?versionId={stagingVersionId}"` to `CopyObject` into `clean/...`.
  2. **[Unverified] Conflicted evaluators in score completeness (`API_CONTRACT.md`):** Explicitly clarified that `qualify-technical` requires scores from all active non-recused (`COI_CLEARED`) evaluators only, excluding `RECUSED` evaluators.
