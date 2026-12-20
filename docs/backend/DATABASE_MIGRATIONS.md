# PostgreSQL Schema, Migrations & Database Invariants

Schema: [apps/api/prisma/schema.prisma](../../apps/api/prisma/schema.prisma)  
Migrations: [20261220000000_init](../../apps/api/prisma/migrations/20261220000000_init/migration.sql), [20261220000001_db_invariants](../../apps/api/prisma/migrations/20261220000001_db_invariants/migration.sql)  
Seed: [apps/api/prisma/seed.ts](../../apps/api/prisma/seed.ts)

## Schema Summary (37 Prisma Models)

Aligned with [DATABASE_DESIGN.md](../architecture/DATABASE_DESIGN.md) plus dedicated Phase 5 credential/MFA security models (`PasswordResetToken`, `MfaRecoveryCode`):

- **Identity & Tenancy (8):** `User`, `Organization`, `Membership`, `RoleAssignment`, `Session`, `VendorProfile`, `PasswordResetToken`, `MfaRecoveryCode`
- **Tender Management (8):** `Tender`, `TenderVersion`, `TenderRequirement`, `TenderDocument`, `TenderAmendment`, `ClarificationQuestion`, `ClarificationAnswer`, `EvaluationCriterion`
- **Proposal & Sealed Bidding (6):** `Proposal`, `ProposalVersion`, `ProposalEnvelope`, `ProposalDocument`, `SubmissionReceipt`, `EnvelopeOpeningEvent`
- **Evaluation (5):** `EvaluatorAssignment`, `ConflictOfInterestDeclaration`, `EvaluationScore`, `EvaluationComment`, `EvaluationResult`
- **Awards (3):** `Award`, `AwardApproval`, `AwardPublication`
- **Platform Infrastructure (7):** `StoredFile`, `Notification`, `AuditEvent`, `AiJob`, `AiResult`, `AiEvidence`, `OutboxEvent`

Conventions preserved:
- `@db.Uuid` primary & foreign keys throughout
- `@db.Timestamptz(6)` for all UTC timestamps
- `@db.Decimal(...)` for monetary values (`estimatedValue`, `annualTurnover`, `financialBidAmount`) and scoring weights/totals (never `Float`)
- `BIGINT` (`BigInt`) for byte sizes (`StoredFile.byteSize`)

## Reviewed SQL Invariants (`20261220000001_db_invariants`)

Prisma cannot natively express partial unique indexes, multi-column static CHECKs, or BEFORE triggers; these are enforced directly in PostgreSQL:

| Invariant Name | Target Table | Definition & Purpose |
| --- | --- | --- |
| `uq_active_role_per_membership` | `role_assignments` | Partial unique `(membership_id, role) WHERE active = true` |
| `uq_active_proposal_per_vendor` | `proposals` | Partial unique `(tender_id, vendor_org_id) WHERE status IN ('DRAFT','SUBMITTED','UNDER_EVALUATION')` |
| `uq_active_award_per_tender` | `awards` | Partial unique `(tender_id) WHERE status <> 'REVOKED'` |
| `uq_reusable_ai_job` | `ai_jobs` | Partial unique `(idempotency_key) WHERE status IN ('QUEUED','PROCESSING','NEEDS_REVIEW','COMPLETED')` |
| `idx_tenders_open_deadline` | `tenders` | Partial index on `(submission_deadline_utc) WHERE status = 'PUBLISHED'` |
| `chk_tenders_deadline_order` | `tenders` | Static CHECK: `clarification_deadline_utc < submission_deadline_utc AND submission_deadline_utc <= opening_scheduled_utc` |
| `chk_tenders_estimated_value_nonneg` | `tenders` | Static CHECK: `estimated_value IS NULL OR estimated_value >= 0` |
| `chk_tender_versions_weight_range` | `tender_versions` | Static CHECK: weights in `0..100` and `technical_weight + financial_weight = 100` |
| `chk_evaluation_criteria_weights` | `evaluation_criteria` | Static CHECK: `weight > 0 AND weight <= 100 AND max_score > 0` |
| `chk_evaluation_scores_nonneg` | `evaluation_scores` | Static CHECK: `score_value >= 0` |
| `chk_organizations_ext_hours` | `organizations` | Static CHECK: `amendment_extension_hours >= 24` |
| `chk_stored_files_byte_size_positive` | `stored_files` | Static CHECK: `byte_size > 0` |
| `trg_audit_events_immutable` | `audit_events` | `BEFORE UPDATE OR DELETE` trigger invoking `prevent_audit_mutation()` |

## Server-Authoritative Deadlines & Outbox Locking

- **Deadline Verification (`TransactionService.lockTenderAndCheckDeadline`):** Locks the `tenders` row `FOR UPDATE` first and reads `clock_timestamp() AS authoritative_now_utc` **inside** the locked query rather than stale transaction-start `NOW()`. Lock order convention is `tenders -> child rows` with `lock_timeout = 3000ms`.
- **Transactional Outbox (`OutboxService`):** `enqueue(tx, ...)` writes inside the caller's ACID transaction. `claimPendingBatch()` claims work via `FOR UPDATE SKIP LOCKED` with lease timeouts (`locked_until`), exponential backoff (`10s * 2^(attempts-1)` capped at `3600s`), and `DEAD_LETTER` transition after 5 failed attempts.
- **Unresolved BD-04 Note:** Phase 5 does not implement tender amendment submission (Phase 6) and preserves BD-04's unresolved 72-hour baseline wording without altering approved PRD rules.

## Fresh Migration Execution

```bash
# Always deploy committed SQL migrations (never use prisma db push in shared/CI envs)
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/tenderly" npx prisma migrate deploy
npx tsx prisma/seed.ts
```

Note on privileged DB roles: The `trg_audit_events_immutable` trigger prevents all ordinary `UPDATE` and `DELETE` operations from the application role; privileged DBA superusers remain subject to infrastructure-level separation in production.
