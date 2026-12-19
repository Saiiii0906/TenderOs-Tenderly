# Tenderly — PostgreSQL & Prisma Database Design

**Version:** 2.0 (Phase 2 — Relational Data Model, Prisma Schema, Indexing & Retention)  
**Date:** 2026-12-19  
**Source of Truth:** [PRD.md](../PRD.md) · [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md)  

---

## 1. Core Data Design Principles

1. **UUID Primary Keys:** All entities use PostgreSQL `UUID` (`@db.Uuid`, `uuid_generate_v4()` / `gen_random_uuid()`) to prevent ID enumeration across tenants.
2. **UTC Timezone Awareness:** Every timestamp uses `TIMESTAMPTZ` (`DateTime @db.Timestamptz(6)`), persisted strictly in UTC. Deadline validations use `clock_timestamp()` after row lock acquisition.
3. **Exact Decimal Arithmetic:** All financial amounts, tender estimates, criteria weights, and evaluation scores use `DECIMAL(18,2)` or `DECIMAL(18,4)` (`@db.Decimal(...)`). Floating-point types (`FLOAT`, `DOUBLE`) are banned for money or scoring.
4. **Immutable Historical Versioning:** Published specifications (`TenderVersion`) and submitted bids (`ProposalVersion`, `SubmissionReceipt`) are never mutated in place. Amendments and resubmissions create new versioned snapshots.
5. **Append-Only Audit Integrity:** `AuditEvent` rows cannot be updated or deleted via application roles (`REVOKE UPDATE, DELETE` + PostgreSQL `BEFORE UPDATE OR DELETE` trigger in migrations).
6. **Minimal Soft Deletion:** Soft delete (`deleted_at`) is restricted strictly to `Tender` in `DRAFT` state (discarded drafts) or non-submitted `Proposal` drafts. Published tenders, submitted/withdrawn proposals, awards, and audit events are never deleted.

---

## 2. Entity Relationship Diagram

```mermaid
erDiagram
    Organization ||--o{ Membership : has
    User ||--o{ Membership : holds
    Membership ||--o{ RoleAssignment : has
    User ||--o{ Session : owns
    Organization ||--o| VendorProfile : maintains
    Organization ||--o{ StoredFile : owns
    Organization ||--o{ Tender : procures

    Tender ||--o{ TenderVersion : snapshots
    TenderVersion ||--o{ TenderRequirement : defines
    TenderVersion ||--o{ TenderDocument : attaches
    TenderVersion ||--o{ EvaluationCriteria : configures
    Tender ||--o{ TenderAmendment : records
    Tender ||--o{ ClarificationQuestion : receives
    ClarificationQuestion ||--o| ClarificationAnswer : answers

    Tender ||--o{ Proposal : receives
    Organization ||--o{ Proposal : submits
    Proposal ||--o{ ProposalVersion : snapshots
    ProposalVersion ||--o{ ProposalEnvelope : contains
    ProposalEnvelope ||--o{ ProposalDocument : links
    ProposalVersion ||--o| SubmissionReceipt : proves
    Tender ||--o{ EnvelopeOpeningEvent : logs

    Tender ||--o{ EvaluatorAssignment : assigns
    EvaluatorAssignment ||--o| ConflictOfInterestDeclaration : declares
    Proposal ||--o{ EvaluationScore : receives
    EvaluationCriteria ||--o{ EvaluationScore : scored_on
    Proposal ||--o{ EvaluationComment : annotated_by
    Proposal ||--o| EvaluationResult : summarizes

    Tender ||--o{ Award : yields
    Award ||--o{ AwardApproval : approved_by
    Award ||--o| AwardPublication : publishes

    Tender ||--o{ AiJob : analyzes
    AiJob ||--o| AiResult : produces
    AiResult ||--o{ AiEvidence : cites

    Organization ||--o{ AuditEvent : scopes
    User ||--o{ Notification : receives
    Organization ||--o{ OutboxEvent : queues
```

---

## 3. Entity Dictionary

### 3.1 Identity & Tenancy

| Entity | Purpose | PK & FKs | Key Fields (Req / Opt) | Unique & Indexes | Tenant Ownership | Lifecycle & Retention |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **User** | Global human identity | PK `id` (UUID) | Req: `email`, `password_hash`, `full_name`, `status`, `created_at`; Opt: `mfa_secret_enc`, `mfa_enabled`, `last_login_at` | Unique(`email`); Idx(`status`) | Global identity; scoped via `Membership` | `ACTIVE`/`SUSPENDED`/`DEACTIVATED`; retain 7y for audit attribution |
| **Organization** | Buyer or Vendor tenant | PK `id` (UUID) | Req: `name`, `org_type` (`BUYER`/`VENDOR`), `status` (`PENDING_VERIFICATION`/`ACTIVE`/`SUSPENDED`/`REJECTED`), `registration_number`, `award_approval_mode`, `amendment_extension_hours`; Opt: `country_code`, `website`, `verified_at` | Unique(`registration_number`, `org_type`); Idx(`org_type`, `status`) | Self-owned tenant root | Platform Admin approves; never hard-deleted (7y+) |
| **Membership** | Links `User` to `Organization` | PK `id`; FK `user_id`, `organization_id` | Req: `status` (`INVITED`/`ACTIVE`/`DEACTIVATED`), `invited_at`; Opt: `accepted_at`, `deactivated_at` | Unique(`user_id`, `organization_id`); Idx(`organization_id`, `status`) | Belongs to `organization_id` | Revoking membership invalidates user's org sessions |
| **RoleAssignment** | Granular role grants per membership | PK `id`; FK `membership_id`, `assigned_by_user_id` | Req: `role` (`PLATFORM_ADMIN`/`ORG_ADMIN`/`PROCUREMENT_OFFICER`/`EVALUATOR`/`VENDOR`), `active`, `assigned_at`; Opt: `revoked_at` | Partial Unique(`membership_id`, `role`) `WHERE active = true`; Idx(`role`) | Scoped via `Membership.organization_id` | Immutable history of role grants/revocations (7y) |
| **Session** | Active refresh/auth sessions | PK `id`; FK `user_id`, `active_org_id` (Opt) | Req: `refresh_token_hash`, `expires_at`, `created_at`; Opt: `revoked_at`, `ip_hash`, `user_agent` | Unique(`refresh_token_hash`); Idx(`user_id`, `revoked_at`) | User-owned; tracks `active_org_id` | Purged/expired 90 days after expiry/revocation |
| **VendorProfile** | Supplier capabilities & vault link | PK `id`; FK `organization_id` | Req: `organization_id`, `categories` (`text[]`), `compliance_verified`; Opt: `summary`, `annual_turnover`, `currency`, `established_year` | Unique(`organization_id`); GIN Idx(`categories`) | Owned by Vendor `organization_id` | Active while org active; retained 7y |

### 3.2 Tender Management

| Entity | Purpose | PK & FKs | Key Fields (Req / Opt) | Unique & Indexes | Tenant Ownership | Lifecycle & Retention |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Tender** | Root procurement event & live state | PK `id`; FK `buyer_org_id`, `created_by_user_id` | Req: `reference_code`, `title`, `status` (`DRAFT`/`PUBLISHED`/`SUBMISSION_CLOSED`/`EVALUATION`/`AWARDED`/`CANCELLED`), `envelope_mode` (`SINGLE`/`TWO_ENVELOPE`), `award_method` (`L1`/`QCBS`/`HIGHEST_TECH`), `current_version`, `clarification_deadline_utc`, `submission_deadline_utc`, `opening_scheduled_utc`; Opt: `estimated_value` (`Decimal(18,2)`), `currency`, `cancellation_reason`, `deleted_at` | Unique(`reference_code`); Idx(`status`, `submission_deadline_utc`); Idx(`buyer_org_id`, `status`) | Owned by `buyer_org_id` | Draft soft-deletable; Published+ retained >= 7y |
| **TenderVersion** | Immutable published spec snapshot | PK `id`; FK `tender_id`, `published_by_user_id` | Req: `version_number`, `title`, `scope_summary`, `clarification_deadline_utc`, `submission_deadline_utc`, `opening_scheduled_utc`, `technical_weight`, `financial_weight`, `snapshot_hash`, `created_at` | Unique(`tender_id`, `version_number`) | Via `Tender.buyer_org_id` | Strictly immutable once created; retained >= 7y |
| **TenderRequirement** | Eligibility checklist items | PK `id`; FK `tender_version_id`, `source_ai_job_id` (Opt) | Req: `code`, `category`, `title`, `mandatory`, `confirmation_status` (`HUMAN_CONFIRMED`/`DRAFT_AI`/`DISMISSED`); Opt: `threshold_text`, `required_evidence` | Unique(`tender_version_id`, `code`) | Via `Tender` | Immutable per published `TenderVersion` (7y) |
| **TenderDocument** | Links `StoredFile` to `TenderVersion` | PK `id`; FK `tender_version_id`, `stored_file_id` | Req: `doc_role` (`NIT`/`BOQ`/`SCOPE`/`CORRIGENDUM`), `display_order`, `is_public` | Unique(`tender_version_id`, `stored_file_id`) | Via `Tender` | Immutable per published `TenderVersion` (7y) |
| **TenderAmendment** | Tracks corrigenda & 72h extensions | PK `id`; FK `tender_id`, `from_version_id`, `to_version_id`, `amended_by_user_id` | Req: `amendment_type` (`SUBSTANTIVE`/`DEADLINE_ONLY`), `summary`, `reason`, `old_submission_deadline_utc`, `new_submission_deadline_utc`, `extension_applied`, `created_at` | Idx(`tender_id`, `created_at`) | Via `Tender.buyer_org_id` | Append-only; retained >= 7y |
| **ClarificationQuestion** | Vendor pre-bid questions | PK `id`; FK `tender_id`, `vendor_org_id`, `asked_by_user_id` | Req: `question_text`, `anonymized_label`, `status` (`PENDING`/`ANSWERED`/`DISMISSED`), `submitted_at` | Idx(`tender_id`, `status`) | Question by `vendor_org_id`; public once answered (anonymized) | Immutable; retained >= 7y |
| **ClarificationAnswer** | Officer official Q&A response | PK `id`; FK `question_id`, `answered_by_user_id` | Req: `answer_text`, `published_at` | Unique(`question_id`) | Via `Tender.buyer_org_id` | Immutable once published; retained >= 7y |

### 3.3 Proposal Management

| Entity | Purpose | PK & FKs | Key Fields (Req / Opt) | Unique & Indexes | Tenant Ownership | Lifecycle & Retention |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Proposal** | Vendor's bid lifecycle container | PK `id`; FK `tender_id`, `vendor_org_id`, `created_by_user_id` | Req: `attempt_number`, `status` (`DRAFT`/`SUBMITTED`/`WITHDRAWN`/`UNDER_EVALUATION`/`SELECTED`/`UNSUCCESSFUL`), `acknowledged_tender_version`, `lock_version`; Opt: `withdrawn_at`, `deleted_at` | Partial Unique(`tender_id`, `vendor_org_id`) `WHERE status IN ('DRAFT','SUBMITTED','UNDER_EVALUATION')`; Idx(`tender_id`, `status`) | Owned by `vendor_org_id`; Buyer blind pre-opening | Submitted/Withdrawn retained >= 7y |
| **ProposalVersion** | Immutable snapshot per submit | PK `id`; FK `proposal_id`, `tender_version_id`, `submitted_by_user_id` | Req: `version_number`, `snapshot_hash`, `is_immutable`, `idempotency_key`, `created_at`; Opt: `submitted_at` | Unique(`proposal_id`, `version_number`); Unique(`vendor_org_id`, `idempotency_key`) via `Proposal` | Via `Proposal.vendor_org_id` | Immutable once `SUBMITTED`; retained >= 7y |
| **ProposalEnvelope** | Logical sealing unit (Cover 1 / 2) | PK `id`; FK `proposal_version_id` | Req: `envelope_type` (`COMBINED`/`COVER_1_TECHNICAL`/`COVER_2_FINANCIAL`), `seal_state` (`SEALED`/`OPENED_TECHNICAL`/`LOCKED_DISQUALIFIED`/`OPENED_FINANCIAL`), `encryption_scheme`; Opt: `financial_total` (`Decimal(18,2)`), `currency`, `opened_at`, `cipher_key_envelope` | Unique(`proposal_version_id`, `envelope_type`); Idx(`seal_state`) | Via `Proposal` + Buyer state gate | Strict state-gated reads; retained >= 7y |
| **ProposalDocument** | Links `StoredFile` to Envelope | PK `id`; FK `proposal_envelope_id`, `stored_file_id`, `requirement_id` (Opt) | Req: `sha256_snapshot`, `attached_at` | Unique(`proposal_envelope_id`, `stored_file_id`) | Via `ProposalEnvelope` | Immutable post-submit; retained >= 7y |
| **SubmissionReceipt** | Tamper-evident submission proof | PK `id`; FK `proposal_version_id`, `tender_id`, `vendor_org_id` | Req: `receipt_code`, `submitted_at_utc`, `bundle_sha256`, `created_at` | Unique(`proposal_version_id`); Unique(`receipt_code`) | `vendor_org_id` (Buyer count only pre-open) | Permanent immutable proof (>= 7y) |
| **EnvelopeOpeningEvent** | Records official Cover 1 / 2 openings | PK `id`; FK `tender_id`, `opened_by_user_id` | Req: `envelope_type`, `opened_at_utc`, `opened_proposal_count`, `notes` | Unique(`tender_id`, `envelope_type`) | `Tender.buyer_org_id` | Immutable event; retained >= 7y |

### 3.4 Evaluation & Awards

| Entity | Purpose | PK & FKs | Key Fields (Req / Opt) | Unique & Indexes | Tenant Ownership | Lifecycle & Retention |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **EvaluatorAssignment** | Grants evaluator access to tender | PK `id`; FK `tender_id`, `membership_id`, `assigned_by_user_id` | Req: `scope` (`ALL`/`TECHNICAL_ONLY`/`FINANCIAL_ONLY`), `status` (`ASSIGNED`/`COI_CLEARED`/`RECUSED`), `assigned_at` | Unique(`tender_id`, `membership_id`) | `Tender.buyer_org_id` | Immutable history; retained >= 7y |
| **ConflictOfInterestDeclaration** | Mandatory COI sign-off | PK `id`; FK `evaluator_assignment_id` | Req: `decision` (`NO_CONFLICT`/`DECLARED_CONFLICT`), `attestation_text`, `declared_at_utc`; Opt: `conflict_details` | Unique(`evaluator_assignment_id`) | `Tender.buyer_org_id` | Immutable attestation; retained >= 7y |
| **EvaluationCriteria** | Weighted rubric item | PK `id`; FK `tender_version_id` | Req: `code`, `category` (`TECHNICAL`/`FINANCIAL`), `title`, `weight` (`Decimal(7,4)`), `max_score` (`Decimal(8,2)`), `display_order` | Unique(`tender_version_id`, `code`) | `Tender.buyer_org_id` | Immutable per `TenderVersion` (7y) |
| **EvaluationScore** | Evaluator score per criterion | PK `id`; FK `proposal_id`, `evaluator_assignment_id`, `criteria_id` | Req: `score_value` (`Decimal(8,2)`), `status` (`DRAFT`/`SUBMITTED`), `updated_at`; Opt: `submitted_at` | Unique(`proposal_id`, `evaluator_assignment_id`, `criteria_id`) | `Tender.buyer_org_id` | Locked once `SUBMITTED`; retained >= 7y |
| **EvaluationComment** | Rationale & eligibility check notes | PK `id`; FK `proposal_id`, `evaluator_assignment_id`, `requirement_id` (Opt) | Req: `comment_text`, `eligibility_decision` (`PASS`/`FAIL`/`NEEDS_INFO` Opt), `created_at` | Idx(`proposal_id`, `evaluator_assignment_id`) | `Tender.buyer_org_id` | Never visible to Vendors; retained >= 7y |
| **EvaluationResult** | Consolidated proposal ranking | PK `id`; FK `tender_id`, `proposal_id` | Req: `tech_status` (`PENDING`/`TECH_QUALIFIED`/`TECH_DISQUALIFIED`), `technical_score` (`Decimal(8,4)`), `financial_score` (`Decimal(8,4)`), `composite_score` (`Decimal(8,4)`), `rank`, `computed_at` | Unique(`proposal_id`); Idx(`tender_id`, `rank`) | `Tender.buyer_org_id` | Finalized prior to Award; retained >= 7y |
| **Award** | Formal award decision | PK `id`; FK `tender_id`, `winning_proposal_id`, `recommended_by_user_id` | Req: `status` (`RECOMMENDED`/`APPROVED`/`PUBLISHED`/`REVOKED`), `award_amount` (`Decimal(18,2)`), `currency`, `approval_mode` (`SINGLE_OFFICER`/`DUAL_APPROVAL`); Opt: `override_justification`, `revocation_reason` | Partial Unique(`tender_id`) `WHERE status != 'REVOKED'` | `Tender.buyer_org_id` | Retained >= 7y |
| **AwardApproval** | Sign-off record supporting single/dual | PK `id`; FK `award_id`, `approver_user_id` | Req: `decision` (`APPROVED`/`REJECTED`), `step_number`, `decided_at_utc`; Opt: `remarks` | Unique(`award_id`, `step_number`) | `Tender.buyer_org_id` | Immutable sign-off; retained >= 7y |
| **AwardPublication** | Public Award Notice snapshot | PK `id`; FK `award_id`, `tender_id` | Req: `winning_vendor_name`, `award_amount` (`Decimal(18,2)`), `currency`, `award_date_utc`, `public_summary`, `published_at_utc` | Unique(`award_id`) | Public notice (`Tender.status = AWARDED`) | Immutable public record (7y+) |

### 3.5 Platform, Files, AI & Outbox

| Entity | Purpose | PK & FKs | Key Fields (Req / Opt) | Unique & Indexes | Tenant Ownership | Lifecycle & Retention |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **StoredFile** | Private S3 object metadata & scan state | PK `id`; FK `organization_id`, `uploaded_by_user_id` | Req: `s3_bucket`, `s3_key`, `original_filename`, `declared_mime`, `detected_mime`, `byte_size`, `status` (`PENDING_UPLOAD`/`UPLOADED`/`SCANNING`/`AVAILABLE`/`QUARANTINED`/`REJECTED`), `visibility_scope`; Opt: `sha256_checksum`, `scanned_at` | Unique(`s3_key`); Idx(`organization_id`, `status`) | Owned by `organization_id` | Quarantined files purged after 30d; attached files 7y |
| **AiJob** | Async Python/OpenAI job record | PK `id`; FK `organization_id`, `tender_id`, `tender_version_id`, `requested_by_user_id` | Req: `job_type` (`TENDER_SUMMARY`/`ELIGIBILITY_EXTRACTION`/`PROPOSAL_COMPARISON`), `status` (`QUEUED`/`PROCESSING`/`NEEDS_REVIEW`/`COMPLETED`/`FAILED`), `prompt_version`, `model_name`, `idempotency_key`, `attempts`, `max_attempts`; Opt: `token_input`, `token_output`, `estimated_cost_usd` (`Decimal(10,6)`), `error_code`, `locked_by`, `locked_until` | Unique(`idempotency_key`); Idx(`status`, `created_at`) | Scoped to `organization_id` + `tender_id` | Job metadata 7y; superseded results flagged |
| **AiResult** | Structured OpenAI JSON output | PK `id`; FK `ai_job_id`, `reviewed_by_user_id` (Opt) | Req: `structured_payload` (`JsonB`), `review_status` (`PENDING_REVIEW`/`APPROVED`/`OVERRIDDEN`), `created_at`; Opt: `review_notes`, `reviewed_at` | Unique(`ai_job_id`) | Via `AiJob` | Retained 7y for auditability |
| **AiEvidence** | Page/section citation per AI claim | PK `id`; FK `ai_result_id`, `stored_file_id` | Req: `claim_path`, `document_version`, `page_number`, `section_heading`, `excerpt_text`, `evidence_status` (`FOUND`/`MISSING_EVIDENCE`/`CONFLICT`) | Idx(`ai_result_id`, `stored_file_id`) | Via `AiResult` | Retained 7y |
| **Notification** | In-app user notifications | PK `id`; FK `recipient_user_id`, `organization_id` | Req: `event_type`, `title`, `body`, `dedupe_key`, `created_at`; Opt: `link_path`, `read_at` | Unique(`dedupe_key`); Idx(`recipient_user_id`, `read_at`, `created_at`) | User + `organization_id` | Retained 1y (read) / 2y |
| **AuditEvent** | Append-only compliance log | PK `id`; FK `actor_user_id` (Opt), `organization_id` (Opt) | Req: `timestamp_utc`, `actor_role`, `action`, `resource_type`, `resource_id`, `request_id`, `metadata_json` (no secrets/bid values) | Idx(`organization_id`, `timestamp_utc`); Idx(`resource_type`, `resource_id`, `timestamp_utc`) | Scoped by `organization_id` | **Never deleted/updated**; >= 7y |
| **OutboxEvent** | Transactional async event queue | PK `id`; FK `organization_id` (Opt) | Req: `topic`, `payload_json`, `status` (`PENDING`/`PROCESSING`/`DONE`/`DEAD_LETTER`), `attempts`, `run_at`, `created_at`; Opt: `locked_by`, `locked_until`, `last_error` | Idx(`status`, `run_at`) | Optional `organization_id` | Purged 30d after `DONE`; `DEAD_LETTER` alerted |

---

## 4. Prisma Schema Blueprint (`schema.prisma`)

> **Note:** Phase 2 defines the complete Prisma blueprint below without executing production migrations. Partial unique indexes (`WHERE status IN (...)`) and append-only triggers on `audit_events` are applied inside custom SQL steps of the initial Prisma migration in Phase 5.

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum OrgType {
  BUYER
  VENDOR
}

enum OrgStatus {
  PENDING_VERIFICATION
  ACTIVE
  SUSPENDED
  REJECTED
}

enum UserStatus {
  ACTIVE
  SUSPENDED
  DEACTIVATED
}

enum MembershipStatus {
  INVITED
  ACTIVE
  DEACTIVATED
}

enum RoleType {
  PLATFORM_ADMIN
  ORG_ADMIN
  PROCUREMENT_OFFICER
  EVALUATOR
  VENDOR
}

enum AwardApprovalMode {
  SINGLE_OFFICER
  DUAL_APPROVAL
}

enum TenderStatus {
  DRAFT
  PUBLISHED
  SUBMISSION_CLOSED
  EVALUATION
  AWARDED
  CANCELLED
}

enum EnvelopeMode {
  SINGLE
  TWO_ENVELOPE
}

enum AwardMethod {
  L1
  QCBS
  HIGHEST_TECH
}

enum ProposalStatus {
  DRAFT
  SUBMITTED
  WITHDRAWN
  UNDER_EVALUATION
  SELECTED
  UNSUCCESSFUL
}

enum EnvelopeType {
  COMBINED
  COVER_1_TECHNICAL
  COVER_2_FINANCIAL
}

enum SealState {
  SEALED
  OPENED_COMBINED
  OPENED_TECHNICAL
  LOCKED_DISQUALIFIED
  OPENED_FINANCIAL
}

enum FileStatus {
  PENDING_UPLOAD
  UPLOADED
  SCANNING
  AVAILABLE
  QUARANTINED
  REJECTED
}

enum FileVisibilityScope {
  PUBLIC_TENDER
  PRIVATE_TENDER_DRAFT
  VENDOR_VAULT
  PROPOSAL_COVER_1
  PROPOSAL_COVER_2
}

enum AwardStatus {
  RECOMMENDED
  APPROVED
  PUBLISHED
  REVOKED
}

enum AiJobType {
  TENDER_SUMMARY
  ELIGIBILITY_EXTRACTION
  PROPOSAL_COMPARISON
}

enum AiJobStatus {
  QUEUED
  PROCESSING
  NEEDS_REVIEW
  COMPLETED
  FAILED
}

model User {
  id           String     @id @default(uuid()) @db.Uuid
  email        String     @unique
  passwordHash String     @map("password_hash")
  fullName     String     @map("full_name")
  status       UserStatus @default(ACTIVE)
  mfaEnabled   Boolean    @default(false) @map("mfa_enabled")
  mfaSecretEnc String?    @map("mfa_secret_enc")
  lastLoginAt  DateTime?  @map("last_login_at") @db.Timestamptz(6)
  createdAt    DateTime   @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt    DateTime   @updatedAt @map("updated_at") @db.Timestamptz(6)

  memberships   Membership[]
  sessions      Session[]
  notifications Notification[]

  @@index([status])
  @@map("users")
}

model Organization {
  id                      String            @id @default(uuid()) @db.Uuid
  name                    String
  orgType                 OrgType           @map("org_type")
  status                  OrgStatus         @default(PENDING_VERIFICATION)
  registrationNumber      String            @map("registration_number")
  countryCode             String?           @map("country_code") @db.VarChar(2)
  awardApprovalMode       AwardApprovalMode @default(SINGLE_OFFICER) @map("award_approval_mode")
  amendmentExtensionHours Int               @default(72) @map("amendment_extension_hours")
  verifiedAt              DateTime?         @map("verified_at") @db.Timestamptz(6)
  createdAt               DateTime          @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt               DateTime          @updatedAt @map("updated_at") @db.Timestamptz(6)

  memberships   Membership[]
  vendorProfile VendorProfile?
  tenders       Tender[]
  proposals     Proposal[]
  storedFiles   StoredFile[]

  @@unique([registrationNumber, orgType])
  @@index([orgType, status])
  @@map("organizations")
}

model Membership {
  id             String           @id @default(uuid()) @db.Uuid
  userId         String           @map("user_id") @db.Uuid
  organizationId String           @map("organization_id") @db.Uuid
  status         MembershipStatus @default(INVITED)
  invitedAt      DateTime         @default(now()) @map("invited_at") @db.Timestamptz(6)
  acceptedAt     DateTime?        @map("accepted_at") @db.Timestamptz(6)
  deactivatedAt  DateTime?        @map("deactivated_at") @db.Timestamptz(6)

  user                 User                  @relation(fields: [userId], references: [id])
  organization         Organization          @relation(fields: [organizationId], references: [id])
  roleAssignments      RoleAssignment[]
  evaluatorAssignments EvaluatorAssignment[]

  @@unique([userId, organizationId])
  @@index([organizationId, status])
  @@map("memberships")
}

model RoleAssignment {
  id               String    @id @default(uuid()) @db.Uuid
  membershipId     String    @map("membership_id") @db.Uuid
  role             RoleType
  active           Boolean   @default(true)
  assignedByUserId String    @map("assigned_by_user_id") @db.Uuid
  assignedAt       DateTime  @default(now()) @map("assigned_at") @db.Timestamptz(6)
  revokedAt        DateTime? @map("revoked_at") @db.Timestamptz(6)

  membership Membership @relation(fields: [membershipId], references: [id])

  @@index([membershipId, active])
  @@index([role])
  @@map("role_assignments")
}

model Session {
  id               String    @id @default(uuid()) @db.Uuid
  userId           String    @map("user_id") @db.Uuid
  activeOrgId      String?   @map("active_org_id") @db.Uuid
  refreshTokenHash String    @unique @map("refresh_token_hash")
  expiresAt        DateTime  @map("expires_at") @db.Timestamptz(6)
  revokedAt        DateTime? @map("revoked_at") @db.Timestamptz(6)
  ipHash           String?   @map("ip_hash")
  userAgent        String?   @map("user_agent")
  createdAt        DateTime  @default(now()) @map("created_at") @db.Timestamptz(6)

  user User @relation(fields: [userId], references: [id])

  @@index([userId, revokedAt])
  @@map("sessions")
}

model VendorProfile {
  id                 String   @id @default(uuid()) @db.Uuid
  organizationId     String   @unique @map("organization_id") @db.Uuid
  categories         String[]
  summary            String?
  annualTurnover     Decimal? @map("annual_turnover") @db.Decimal(18, 2)
  currency           String?  @db.VarChar(3)
  complianceVerified Boolean  @default(false) @map("compliance_verified")
  updatedAt          DateTime @updatedAt @map("updated_at") @db.Timestamptz(6)

  organization Organization @relation(fields: [organizationId], references: [id])

  @@map("vendor_profiles")
}

model Tender {
  id                      String       @id @default(uuid()) @db.Uuid
  buyerOrgId              String       @map("buyer_org_id") @db.Uuid
  createdByUserId         String       @map("created_by_user_id") @db.Uuid
  referenceCode           String       @unique @map("reference_code")
  title                   String
  category                String
  status                  TenderStatus @default(DRAFT)
  envelopeMode            EnvelopeMode @default(TWO_ENVELOPE) @map("envelope_mode")
  awardMethod             AwardMethod  @default(L1) @map("award_method")
  currentVersion          Int          @default(0) @map("current_version")
  estimatedValue          Decimal?     @map("estimated_value") @db.Decimal(18, 2)
  currency                String       @default("USD") @db.VarChar(3)
  clarificationDeadline   DateTime     @map("clarification_deadline_utc") @db.Timestamptz(6)
  submissionDeadline      DateTime     @map("submission_deadline_utc") @db.Timestamptz(6)
  openingScheduledAt      DateTime     @map("opening_scheduled_utc") @db.Timestamptz(6)
  cancellationReason      String?      @map("cancellation_reason")
  deletedAt               DateTime?    @map("deleted_at") @db.Timestamptz(6)
  createdAt               DateTime     @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt               DateTime     @updatedAt @map("updated_at") @db.Timestamptz(6)

  buyerOrg             Organization            @relation(fields: [buyerOrgId], references: [id])
  versions             TenderVersion[]
  amendments           TenderAmendment[]
  clarifications       ClarificationQuestion[]
  proposals            Proposal[]
  openingEvents        EnvelopeOpeningEvent[]
  evaluatorAssignments EvaluatorAssignment[]
  evaluationResults    EvaluationResult[]
  awards               Award[]
  aiJobs               AiJob[]

  @@index([status, submissionDeadline])
  @@index([buyerOrgId, status])
  @@index([category, status])
  @@map("tenders")
}

model TenderVersion {
  id                    String   @id @default(uuid()) @db.Uuid
  tenderId              String   @map("tender_id") @db.Uuid
  versionNumber         Int      @map("version_number")
  title                 String
  scopeSummary          String   @map("scope_summary")
  clarificationDeadline DateTime @map("clarification_deadline_utc") @db.Timestamptz(6)
  submissionDeadline    DateTime @map("submission_deadline_utc") @db.Timestamptz(6)
  openingScheduledAt    DateTime @map("opening_scheduled_utc") @db.Timestamptz(6)
  technicalWeight       Decimal  @default(70) @map("technical_weight") @db.Decimal(5, 2)
  financialWeight       Decimal  @default(30) @map("financial_weight") @db.Decimal(5, 2)
  snapshotHash          String   @map("snapshot_hash")
  publishedByUserId     String   @map("published_by_user_id") @db.Uuid
  createdAt             DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  tender           Tender               @relation(fields: [tenderId], references: [id])
  requirements     TenderRequirement[]
  documents        TenderDocument[]
  criteria         EvaluationCriteria[]
  proposalVersions ProposalVersion[]

  @@unique([tenderId, versionNumber])
  @@map("tender_versions")
}

model TenderRequirement {
  id                 String  @id @default(uuid()) @db.Uuid
  tenderVersionId    String  @map("tender_version_id") @db.Uuid
  code               String
  category           String
  title              String
  mandatory          Boolean @default(true)
  thresholdText      String? @map("threshold_text")
  requiredEvidence   String? @map("required_evidence")
  confirmationStatus String  @default("HUMAN_CONFIRMED") @map("confirmation_status")
  sourceAiJobId      String? @map("source_ai_job_id") @db.Uuid

  tenderVersion TenderVersion @relation(fields: [tenderVersionId], references: [id])

  @@unique([tenderVersionId, code])
  @@map("tender_requirements")
}

model TenderDocument {
  id              String  @id @default(uuid()) @db.Uuid
  tenderVersionId String  @map("tender_version_id") @db.Uuid
  storedFileId    String  @map("stored_file_id") @db.Uuid
  docRole         String  @map("doc_role")
  displayOrder    Int     @default(0) @map("display_order")
  isPublic        Boolean @default(true) @map("is_public")

  tenderVersion TenderVersion @relation(fields: [tenderVersionId], references: [id])
  storedFile    StoredFile    @relation(fields: [storedFileId], references: [id])

  @@unique([tenderVersionId, storedFileId])
  @@map("tender_documents")
}

model TenderAmendment {
  id                    String   @id @default(uuid()) @db.Uuid
  tenderId              String   @map("tender_id") @db.Uuid
  fromVersionId         String   @map("from_version_id") @db.Uuid
  toVersionId           String   @map("to_version_id") @db.Uuid
  amendmentType         String   @map("amendment_type")
  summary               String
  reason                String
  oldSubmissionDeadline DateTime @map("old_submission_deadline_utc") @db.Timestamptz(6)
  newSubmissionDeadline DateTime @map("new_submission_deadline_utc") @db.Timestamptz(6)
  extensionApplied      Boolean  @map("extension_applied")
  amendedByUserId       String   @map("amended_by_user_id") @db.Uuid
  createdAt             DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  tender Tender @relation(fields: [tenderId], references: [id])

  @@index([tenderId, createdAt])
  @@map("tender_amendments")
}

model ClarificationQuestion {
  id              String   @id @default(uuid()) @db.Uuid
  tenderId        String   @map("tender_id") @db.Uuid
  vendorOrgId     String   @map("vendor_org_id") @db.Uuid
  askedByUserId   String   @map("asked_by_user_id") @db.Uuid
  anonymizedLabel String   @map("anonymized_label")
  questionText    String   @map("question_text")
  status          String   @default("PENDING")
  submittedAt     DateTime @default(now()) @map("submitted_at") @db.Timestamptz(6)

  tender Tender               @relation(fields: [tenderId], references: [id])
  answer ClarificationAnswer?

  @@index([tenderId, status])
  @@map("clarification_questions")
}

model ClarificationAnswer {
  id               String   @id @default(uuid()) @db.Uuid
  questionId       String   @unique @map("question_id") @db.Uuid
  answeredByUserId String   @map("answered_by_user_id") @db.Uuid
  answerText       String   @map("answer_text")
  publishedAt      DateTime @default(now()) @map("published_at") @db.Timestamptz(6)

  question ClarificationQuestion @relation(fields: [questionId], references: [id])

  @@map("clarification_answers")
}

model Proposal {
  id                        String         @id @default(uuid()) @db.Uuid
  tenderId                  String         @map("tender_id") @db.Uuid
  vendorOrgId               String         @map("vendor_org_id") @db.Uuid
  createdByUserId           String         @map("created_by_user_id") @db.Uuid
  attemptNumber             Int            @default(1) @map("attempt_number")
  status                    ProposalStatus @default(DRAFT)
  acknowledgedTenderVersion Int            @map("acknowledged_tender_version")
  lockVersion               Int            @default(0) @map("lock_version")
  withdrawnAt               DateTime?      @map("withdrawn_at") @db.Timestamptz(6)
  deletedAt                 DateTime?      @map("deleted_at") @db.Timestamptz(6)
  createdAt                 DateTime       @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt                 DateTime       @updatedAt @map("updated_at") @db.Timestamptz(6)

  tender             Tender              @relation(fields: [tenderId], references: [id])
  vendorOrg          Organization        @relation(fields: [vendorOrgId], references: [id])
  versions           ProposalVersion[]
  evaluationScores   EvaluationScore[]
  evaluationComments EvaluationComment[]
  evaluationResult   EvaluationResult?

  @@index([tenderId, status])
  @@index([vendorOrgId, status])
  @@map("proposals")
}

model ProposalVersion {
  id                String    @id @default(uuid()) @db.Uuid
  proposalId        String    @map("proposal_id") @db.Uuid
  tenderVersionId   String    @map("tender_version_id") @db.Uuid
  versionNumber     Int       @map("version_number")
  snapshotHash      String    @map("snapshot_hash")
  isImmutable       Boolean   @default(false) @map("is_immutable")
  idempotencyKey    String?   @map("idempotency_key")
  submittedByUserId String?   @map("submitted_by_user_id") @db.Uuid
  submittedAt       DateTime? @map("submitted_at") @db.Timestamptz(6)
  createdAt         DateTime  @default(now()) @map("created_at") @db.Timestamptz(6)

  proposal      Proposal           @relation(fields: [proposalId], references: [id])
  tenderVersion TenderVersion      @relation(fields: [tenderVersionId], references: [id])
  envelopes     ProposalEnvelope[]
  receipt       SubmissionReceipt?

  @@unique([proposalId, versionNumber])
  @@map("proposal_versions")
}

model ProposalEnvelope {
  id                String       @id @default(uuid()) @db.Uuid
  proposalVersionId String       @map("proposal_version_id") @db.Uuid
  envelopeType      EnvelopeType @map("envelope_type")
  sealState         SealState    @default(SEALED) @map("seal_state")
  encryptionScheme  String       @default("LOGICAL_MVP") @map("encryption_scheme")
  financialTotal    Decimal?     @map("financial_total") @db.Decimal(18, 2)
  currency          String?      @db.VarChar(3)
  cipherKeyEnvelope String?      @map("cipher_key_envelope")
  openedAt          DateTime?    @map("opened_at") @db.Timestamptz(6)

  proposalVersion ProposalVersion    @relation(fields: [proposalVersionId], references: [id])
  documents       ProposalDocument[]

  @@unique([proposalVersionId, envelopeType])
  @@index([sealState])
  @@map("proposal_envelopes")
}

model ProposalDocument {
  id                  String   @id @default(uuid()) @db.Uuid
  proposalEnvelopeId  String   @map("proposal_envelope_id") @db.Uuid
  storedFileId        String   @map("stored_file_id") @db.Uuid
  requirementId       String?  @map("requirement_id") @db.Uuid
  sha256Snapshot      String   @map("sha256_snapshot")
  s3VersionIdSnapshot String?  @map("s3_version_id_snapshot")
  attachedAt          DateTime @default(now()) @map("attached_at") @db.Timestamptz(6)

  proposalEnvelope ProposalEnvelope @relation(fields: [proposalEnvelopeId], references: [id])
  storedFile       StoredFile       @relation(fields: [storedFileId], references: [id])

  @@unique([proposalEnvelopeId, storedFileId])
  @@map("proposal_documents")
}

model SubmissionReceipt {
  id                String   @id @default(uuid()) @db.Uuid
  proposalVersionId String   @unique @map("proposal_version_id") @db.Uuid
  tenderId          String   @map("tender_id") @db.Uuid
  vendorOrgId       String   @map("vendor_org_id") @db.Uuid
  receiptCode       String   @unique @map("receipt_code")
  bundleSha256      String   @map("bundle_sha256")
  submittedAtUtc    DateTime @map("submitted_at_utc") @db.Timestamptz(6)
  createdAt         DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  proposalVersion ProposalVersion @relation(fields: [proposalVersionId], references: [id])

  @@index([tenderId, vendorOrgId])
  @@map("submission_receipts")
}

model EnvelopeOpeningEvent {
  id                  String       @id @default(uuid()) @db.Uuid
  tenderId            String       @map("tender_id") @db.Uuid
  envelopeType        EnvelopeType @map("envelope_type")
  openedByUserId      String       @map("opened_by_user_id") @db.Uuid
  openedProposalCount Int          @map("opened_proposal_count")
  notes               String?
  openedAtUtc         DateTime     @default(now()) @map("opened_at_utc") @db.Timestamptz(6)

  tender Tender @relation(fields: [tenderId], references: [id])

  @@unique([tenderId, envelopeType])
  @@map("envelope_opening_events")
}

model EvaluatorAssignment {
  id               String   @id @default(uuid()) @db.Uuid
  tenderId         String   @map("tender_id") @db.Uuid
  membershipId     String   @map("membership_id") @db.Uuid
  scope            String   @default("ALL")
  status           String   @default("ASSIGNED")
  assignedByUserId String   @map("assigned_by_user_id") @db.Uuid
  assignedAt       DateTime @default(now()) @map("assigned_at") @db.Timestamptz(6)

  tender         Tender                         @relation(fields: [tenderId], references: [id])
  membership     Membership                     @relation(fields: [membershipId], references: [id])
  coiDeclaration ConflictOfInterestDeclaration?
  scores         EvaluationScore[]
  comments       EvaluationComment[]

  @@unique([tenderId, membershipId])
  @@map("evaluator_assignments")
}

model ConflictOfInterestDeclaration {
  id                    String   @id @default(uuid()) @db.Uuid
  evaluatorAssignmentId String   @unique @map("evaluator_assignment_id") @db.Uuid
  decision              String
  attestationText       String   @map("attestation_text")
  conflictDetails       String?  @map("conflict_details")
  declaredAtUtc         DateTime @default(now()) @map("declared_at_utc") @db.Timestamptz(6)

  assignment EvaluatorAssignment @relation(fields: [evaluatorAssignmentId], references: [id])

  @@map("coi_declarations")
}

model EvaluationCriteria {
  id              String  @id @default(uuid()) @db.Uuid
  tenderVersionId String  @map("tender_version_id") @db.Uuid
  code            String
  category        String
  title           String
  weight          Decimal @db.Decimal(7, 4)
  maxScore        Decimal @map("max_score") @db.Decimal(8, 2)
  displayOrder    Int     @default(0) @map("display_order")

  tenderVersion TenderVersion     @relation(fields: [tenderVersionId], references: [id])
  scores        EvaluationScore[]

  @@unique([tenderVersionId, code])
  @@map("evaluation_criteria")
}

model EvaluationScore {
  id                    String    @id @default(uuid()) @db.Uuid
  proposalId            String    @map("proposal_id") @db.Uuid
  evaluatorAssignmentId String    @map("evaluator_assignment_id") @db.Uuid
  criteriaId            String    @map("criteria_id") @db.Uuid
  scoreValue            Decimal   @map("score_value") @db.Decimal(8, 2)
  status                String    @default("DRAFT")
  submittedAt           DateTime? @map("submitted_at") @db.Timestamptz(6)
  updatedAt             DateTime  @updatedAt @map("updated_at") @db.Timestamptz(6)

  proposal            Proposal            @relation(fields: [proposalId], references: [id])
  evaluatorAssignment EvaluatorAssignment @relation(fields: [evaluatorAssignmentId], references: [id])
  criteria            EvaluationCriteria  @relation(fields: [criteriaId], references: [id])

  @@unique([proposalId, evaluatorAssignmentId, criteriaId])
  @@map("evaluation_scores")
}

model EvaluationComment {
  id                    String   @id @default(uuid()) @db.Uuid
  proposalId            String   @map("proposal_id") @db.Uuid
  evaluatorAssignmentId String   @map("evaluator_assignment_id") @db.Uuid
  requirementId         String?  @map("requirement_id") @db.Uuid
  eligibilityDecision   String?  @map("eligibility_decision")
  commentText           String   @map("comment_text")
  createdAt             DateTime @default(now()) @map("created_at") @db.Timestamptz(6)

  proposal            Proposal            @relation(fields: [proposalId], references: [id])
  evaluatorAssignment EvaluatorAssignment @relation(fields: [evaluatorAssignmentId], references: [id])

  @@index([proposalId, evaluatorAssignmentId])
  @@map("evaluation_comments")
}

model EvaluationResult {
  id             String   @id @default(uuid()) @db.Uuid
  tenderId       String   @map("tender_id") @db.Uuid
  proposalId     String   @unique @map("proposal_id") @db.Uuid
  techStatus     String   @default("PENDING") @map("tech_status")
  technicalScore Decimal  @default(0) @map("technical_score") @db.Decimal(8, 4)
  financialScore Decimal  @default(0) @map("financial_score") @db.Decimal(8, 4)
  compositeScore Decimal  @default(0) @map("composite_score") @db.Decimal(8, 4)
  rank           Int?
  computedAt     DateTime @default(now()) @map("computed_at") @db.Timestamptz(6)

  tender   Tender   @relation(fields: [tenderId], references: [id])
  proposal Proposal @relation(fields: [proposalId], references: [id])

  @@index([tenderId, rank])
  @@map("evaluation_results")
}

model Award {
  id                    String            @id @default(uuid()) @db.Uuid
  tenderId              String            @map("tender_id") @db.Uuid
  winningProposalId     String            @map("winning_proposal_id") @db.Uuid
  recommendedByUserId   String            @map("recommended_by_user_id") @db.Uuid
  status                AwardStatus       @default(RECOMMENDED)
  approvalMode          AwardApprovalMode @map("approval_mode")
  awardAmount           Decimal           @map("award_amount") @db.Decimal(18, 2)
  currency              String            @db.VarChar(3)
  overrideJustification String?           @map("override_justification")
  revocationReason      String?           @map("revocation_reason")
  createdAt             DateTime          @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt             DateTime          @updatedAt @map("updated_at") @db.Timestamptz(6)

  tender      Tender            @relation(fields: [tenderId], references: [id])
  approvals   AwardApproval[]
  publication AwardPublication?

  @@index([tenderId, status])
  @@map("awards")
}

model AwardApproval {
  id             String   @id @default(uuid()) @db.Uuid
  awardId        String   @map("award_id") @db.Uuid
  approverUserId String   @map("approver_user_id") @db.Uuid
  stepNumber     Int      @map("step_number")
  decision       String
  remarks        String?
  decidedAtUtc   DateTime @default(now()) @map("decided_at_utc") @db.Timestamptz(6)

  award Award @relation(fields: [awardId], references: [id])

  @@unique([awardId, stepNumber])
  @@map("award_approvals")
}

model AwardPublication {
  id                String   @id @default(uuid()) @db.Uuid
  awardId           String   @unique @map("award_id") @db.Uuid
  tenderId          String   @map("tender_id") @db.Uuid
  winningVendorName String   @map("winning_vendor_name")
  awardAmount       Decimal  @map("award_amount") @db.Decimal(18, 2)
  currency          String   @db.VarChar(3)
  awardDateUtc      DateTime @map("award_date_utc") @db.Timestamptz(6)
  publicSummary     String   @map("public_summary")
  publishedAtUtc    DateTime @default(now()) @map("published_at_utc") @db.Timestamptz(6)

  award Award @relation(fields: [awardId], references: [id])

  @@index([tenderId])
  @@map("award_publications")
}

model StoredFile {
  id               String     @id @default(uuid()) @db.Uuid
  organizationId   String     @map("organization_id") @db.Uuid
  uploadedByUserId String     @map("uploaded_by_user_id") @db.Uuid
  s3Bucket         String              @map("s3_bucket")
  s3Key            String              @unique @map("s3_key")
  s3VersionId      String?             @map("s3_version_id")
  originalFilename String              @map("original_filename")
  declaredMime     String     @map("declared_mime")
  detectedMime     String?    @map("detected_mime")
  byteSize         BigInt     @map("byte_size")
  status           FileStatus          @default(PENDING_UPLOAD)
  visibilityScope  FileVisibilityScope @map("visibility_scope")
  sha256Checksum   String?             @map("sha256_checksum")
  scannedAt        DateTime?           @map("scanned_at") @db.Timestamptz(6)
  createdAt        DateTime            @default(now()) @map("created_at") @db.Timestamptz(6)

  organization      Organization       @relation(fields: [organizationId], references: [id])
  tenderDocuments   TenderDocument[]
  proposalDocuments ProposalDocument[]
  aiEvidences       AiEvidence[]

  @@index([organizationId, visibilityScope, status])
  @@map("stored_files")
}

model AiJob {
  id                String      @id @default(uuid()) @db.Uuid
  organizationId    String      @map("organization_id") @db.Uuid
  tenderId          String      @map("tender_id") @db.Uuid
  tenderVersionId   String      @map("tender_version_id") @db.Uuid
  requestedByUserId String      @map("requested_by_user_id") @db.Uuid
  jobType           AiJobType   @map("job_type")
  status            AiJobStatus @default(QUEUED)
  promptVersion     String      @map("prompt_version")
  modelName         String      @map("model_name")
  idempotencyKey    String      @map("idempotency_key")
  attempts          Int         @default(0)
  maxAttempts       Int         @default(3) @map("max_attempts")
  tokenInput        Int?        @map("token_input")
  tokenOutput       Int?        @map("token_output")
  estimatedCostUsd  Decimal?    @map("estimated_cost_usd") @db.Decimal(10, 6)
  errorCode         String?     @map("error_code")
  lockedBy          String?     @map("locked_by")
  lockedUntil       DateTime?   @map("locked_until") @db.Timestamptz(6)
  createdAt         DateTime    @default(now()) @map("created_at") @db.Timestamptz(6)
  completedAt       DateTime?   @map("completed_at") @db.Timestamptz(6)

  tender Tender    @relation(fields: [tenderId], references: [id])
  result AiResult?

  @@index([status, createdAt])
  @@index([tenderId, jobType])
  @@index([idempotencyKey])
  @@map("ai_jobs")
}

model AiResult {
  id                String    @id @default(uuid()) @db.Uuid
  aiJobId           String    @unique @map("ai_job_id") @db.Uuid
  structuredPayload Json      @map("structured_payload")
  reviewStatus      String    @default("PENDING_REVIEW") @map("review_status")
  reviewedByUserId  String?   @map("reviewed_by_user_id") @db.Uuid
  reviewNotes       String?   @map("review_notes")
  reviewedAt        DateTime? @map("reviewed_at") @db.Timestamptz(6)
  createdAt         DateTime  @default(now()) @map("created_at") @db.Timestamptz(6)

  aiJob     AiJob        @relation(fields: [aiJobId], references: [id])
  evidences AiEvidence[]

  @@map("ai_results")
}

model AiEvidence {
  id              String  @id @default(uuid()) @db.Uuid
  aiResultId      String  @map("ai_result_id") @db.Uuid
  storedFileId    String? @map("stored_file_id") @db.Uuid
  claimPath       String  @map("claim_path")
  documentVersion Int?    @map("document_version")
  pageNumber      Int?    @map("page_number")
  sectionHeading  String? @map("section_heading")
  excerptText     String? @map("excerpt_text")
  evidenceStatus  String  @map("evidence_status")

  aiResult   AiResult    @relation(fields: [aiResultId], references: [id])
  storedFile StoredFile? @relation(fields: [storedFileId], references: [id])

  @@index([aiResultId, storedFileId])
  @@map("ai_evidences")
}

model Notification {
  id              String    @id @default(uuid()) @db.Uuid
  recipientUserId String    @map("recipient_user_id") @db.Uuid
  organizationId  String?   @map("organization_id") @db.Uuid
  eventType       String    @map("event_type")
  title           String
  body            String
  linkPath        String?   @map("link_path")
  dedupeKey       String    @unique @map("dedupe_key")
  readAt          DateTime? @map("read_at") @db.Timestamptz(6)
  createdAt       DateTime  @default(now()) @map("created_at") @db.Timestamptz(6)

  recipient User @relation(fields: [recipientUserId], references: [id])

  @@index([recipientUserId, readAt, createdAt])
  @@map("notifications")
}

model AuditEvent {
  id             String   @id @default(uuid()) @db.Uuid
  timestampUtc   DateTime @default(now()) @map("timestamp_utc") @db.Timestamptz(6)
  actorUserId    String?  @map("actor_user_id") @db.Uuid
  actorRole      String   @map("actor_role")
  organizationId String?  @map("organization_id") @db.Uuid
  action         String
  resourceType   String   @map("resource_type")
  resourceId     String   @map("resource_id")
  requestId      String   @map("request_id")
  metadataJson   Json     @map("metadata_json")

  @@index([organizationId, timestampUtc])
  @@index([resourceType, resourceId, timestampUtc])
  @@index([actorUserId, timestampUtc])
  @@map("audit_events")
}

model OutboxEvent {
  id             String    @id @default(uuid()) @db.Uuid
  organizationId String?   @map("organization_id") @db.Uuid
  topic          String
  payloadJson    Json      @map("payload_json")
  status         String    @default("PENDING")
  attempts       Int       @default(0)
  runAt          DateTime  @default(now()) @map("run_at") @db.Timestamptz(6)
  lockedBy       String?   @map("locked_by")
  lockedUntil    DateTime? @map("locked_until") @db.Timestamptz(6)
  lastError      String?   @map("last_error")
  createdAt      DateTime  @default(now()) @map("created_at") @db.Timestamptz(6)

  @@index([status, runAt])
  @@map("outbox_events")
}
```

### 4.1 Database-Level Constraints & Raw SQL Additions
Applied in the initial Prisma SQL migration:
- **Partial Unique Index (Active Proposals):**
  ```sql
  CREATE UNIQUE INDEX uq_active_proposal_per_vendor
  ON proposals (tender_id, vendor_org_id)
  WHERE status IN ('DRAFT', 'SUBMITTED', 'UNDER_EVALUATION');
  ```
- **Partial Unique Index (Active Award per Tender):**
  ```sql
  CREATE UNIQUE INDEX uq_active_award_per_tender
  ON awards (tender_id)
  WHERE status <> 'REVOKED';
  ```
- **Partial Unique Index (Reusable AI Jobs — allows re-run after `FAILED`):**
  ```sql
  CREATE UNIQUE INDEX uq_reusable_ai_job
  ON ai_jobs (idempotency_key)
  WHERE status IN ('QUEUED', 'PROCESSING', 'NEEDS_REVIEW', 'COMPLETED');
  ```
- **Check Constraints:**
  - `tenders`: `CHECK (clarification_deadline_utc < submission_deadline_utc AND submission_deadline_utc <= opening_scheduled_utc)`
  - `evaluation_criteria`: `CHECK (weight > 0 AND weight <= 100 AND max_score > 0)`
  - `evaluation_scores`: `CHECK (score_value >= 0)`
- **Append-Only `audit_events` Trigger:**
  ```sql
  CREATE OR REPLACE FUNCTION prevent_audit_mutation() RETURNS trigger AS $$
  BEGIN
    RAISE EXCEPTION 'audit_events is append-only; UPDATE and DELETE are prohibited';
  END;
  $$ LANGUAGE plpgsql;

  CREATE TRIGGER trg_audit_events_immutable
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();
  ```

---

## 5. Indexing & Retention Strategy

### 5.1 Indexing Strategy
- **Public Tender Search:** B-Tree indexes on `(status, submission_deadline_utc)` and `(category, status)` plus a PostgreSQL `GIN` trigram (`pg_trgm`) or `tsvector` index on `tenders(title)` for fast keyword search without requiring Elasticsearch in MVP.
- **Deadline Closure Sweeper:** Partial index `CREATE INDEX idx_tenders_open_deadline ON tenders (submission_deadline_utc) WHERE status = 'PUBLISHED';` keeps the 30-second closure scan $O(\log N)$.
- **Queue Workers (`OutboxEvent` & `AiJob`):** Composite `(status, run_at)` and `(status, created_at)` indexes enable fast `FOR UPDATE SKIP LOCKED` polling.
- **Audit Queries:** Composite `(resource_type, resource_id, timestamp_utc)` and `(organization_id, timestamp_utc)` support tender-timeline exports and org compliance audits.

### 5.2 Data Retention Strategy (`BD-02`)
- **7-Year Default Retention:** Tenders (`Published`+), `TenderVersion`, `TenderAmendment`, `ProposalVersion`, `SubmissionReceipt`, `Evaluation*`, `Award*`, `AiResult`, `AiEvidence`, and `AuditEvent` are retained for **7 years** minimum (configurable to 10 years or perpetual per buyer jurisdiction).
- **Cold Archival:** After 2 years post-award, large `audit_events` partitions (monthly/yearly range partitioning planned before scale) and S3 attachments transition to S3 Glacier Instant Retrieval with S3 Object Lock.
- **Transient Data Cleanup:** Expired `sessions` (90 days), `QUARANTINED`/`REJECTED` unattached files (30 days), and `DONE` `outbox_events` (30 days) are pruned by scheduled maintenance jobs.
