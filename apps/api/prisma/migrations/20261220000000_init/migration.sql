-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "OrgType" AS ENUM ('BUYER', 'VENDOR');

-- CreateEnum
CREATE TYPE "OrgStatus" AS ENUM ('PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'REJECTED');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'DEACTIVATED');

-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('INVITED', 'ACTIVE', 'DEACTIVATED');

-- CreateEnum
CREATE TYPE "RoleType" AS ENUM ('PLATFORM_ADMIN', 'ORG_ADMIN', 'PROCUREMENT_OFFICER', 'EVALUATOR', 'VENDOR');

-- CreateEnum
CREATE TYPE "AwardApprovalMode" AS ENUM ('SINGLE_OFFICER', 'DUAL_APPROVAL');

-- CreateEnum
CREATE TYPE "TenderStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'SUBMISSION_CLOSED', 'EVALUATION', 'AWARDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EnvelopeMode" AS ENUM ('SINGLE', 'TWO_ENVELOPE');

-- CreateEnum
CREATE TYPE "AwardMethod" AS ENUM ('L1', 'QCBS', 'HIGHEST_TECH');

-- CreateEnum
CREATE TYPE "ProposalStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'WITHDRAWN', 'UNDER_EVALUATION', 'SELECTED', 'UNSUCCESSFUL');

-- CreateEnum
CREATE TYPE "EnvelopeType" AS ENUM ('COMBINED', 'COVER_1_TECHNICAL', 'COVER_2_FINANCIAL');

-- CreateEnum
CREATE TYPE "SealState" AS ENUM ('SEALED', 'OPENED_COMBINED', 'OPENED_TECHNICAL', 'LOCKED_DISQUALIFIED', 'OPENED_FINANCIAL');

-- CreateEnum
CREATE TYPE "FileStatus" AS ENUM ('PENDING_UPLOAD', 'UPLOADED', 'SCANNING', 'AVAILABLE', 'QUARANTINED', 'REJECTED');

-- CreateEnum
CREATE TYPE "FileVisibilityScope" AS ENUM ('PUBLIC_TENDER', 'PRIVATE_TENDER_DRAFT', 'VENDOR_VAULT', 'PROPOSAL_COVER_1', 'PROPOSAL_COVER_2');

-- CreateEnum
CREATE TYPE "AwardStatus" AS ENUM ('RECOMMENDED', 'APPROVED', 'PUBLISHED', 'REVOKED');

-- CreateEnum
CREATE TYPE "AiJobType" AS ENUM ('TENDER_SUMMARY', 'ELIGIBILITY_EXTRACTION', 'PROPOSAL_COMPARISON');

-- CreateEnum
CREATE TYPE "AiJobStatus" AS ENUM ('QUEUED', 'PROCESSING', 'NEEDS_REVIEW', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
    "mfa_secret_enc" TEXT,
    "last_login_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "org_type" "OrgType" NOT NULL,
    "status" "OrgStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "registration_number" TEXT NOT NULL,
    "country_code" VARCHAR(2),
    "award_approval_mode" "AwardApprovalMode" NOT NULL DEFAULT 'SINGLE_OFFICER',
    "amendment_extension_hours" INTEGER NOT NULL DEFAULT 72,
    "verified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "status" "MembershipStatus" NOT NULL DEFAULT 'INVITED',
    "invited_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accepted_at" TIMESTAMPTZ(6),
    "deactivated_at" TIMESTAMPTZ(6),

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_assignments" (
    "id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "role" "RoleType" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "assigned_by_user_id" UUID NOT NULL,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "role_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "active_org_id" UUID,
    "refresh_token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "ip_hash" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mfa_recovery_codes" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mfa_recovery_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_profiles" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "categories" TEXT[],
    "summary" TEXT,
    "annual_turnover" DECIMAL(18,2),
    "currency" VARCHAR(3),
    "compliance_verified" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vendor_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenders" (
    "id" UUID NOT NULL,
    "buyer_org_id" UUID NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "reference_code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "status" "TenderStatus" NOT NULL DEFAULT 'DRAFT',
    "envelope_mode" "EnvelopeMode" NOT NULL DEFAULT 'TWO_ENVELOPE',
    "award_method" "AwardMethod" NOT NULL DEFAULT 'L1',
    "current_version" INTEGER NOT NULL DEFAULT 0,
    "estimated_value" DECIMAL(18,2),
    "currency" VARCHAR(3) NOT NULL DEFAULT 'USD',
    "clarification_deadline_utc" TIMESTAMPTZ(6) NOT NULL,
    "submission_deadline_utc" TIMESTAMPTZ(6) NOT NULL,
    "opening_scheduled_utc" TIMESTAMPTZ(6) NOT NULL,
    "cancellation_reason" TEXT,
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tenders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tender_versions" (
    "id" UUID NOT NULL,
    "tender_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "scope_summary" TEXT NOT NULL,
    "clarification_deadline_utc" TIMESTAMPTZ(6) NOT NULL,
    "submission_deadline_utc" TIMESTAMPTZ(6) NOT NULL,
    "opening_scheduled_utc" TIMESTAMPTZ(6) NOT NULL,
    "technical_weight" DECIMAL(5,2) NOT NULL DEFAULT 70,
    "financial_weight" DECIMAL(5,2) NOT NULL DEFAULT 30,
    "snapshot_hash" TEXT NOT NULL,
    "published_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tender_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tender_requirements" (
    "id" UUID NOT NULL,
    "tender_version_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "threshold_text" TEXT,
    "required_evidence" TEXT,
    "confirmation_status" TEXT NOT NULL DEFAULT 'HUMAN_CONFIRMED',
    "source_ai_job_id" UUID,

    CONSTRAINT "tender_requirements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tender_documents" (
    "id" UUID NOT NULL,
    "tender_version_id" UUID NOT NULL,
    "stored_file_id" UUID NOT NULL,
    "doc_role" TEXT NOT NULL,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "is_public" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "tender_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tender_amendments" (
    "id" UUID NOT NULL,
    "tender_id" UUID NOT NULL,
    "from_version_id" UUID NOT NULL,
    "to_version_id" UUID NOT NULL,
    "amendment_type" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "old_submission_deadline_utc" TIMESTAMPTZ(6) NOT NULL,
    "new_submission_deadline_utc" TIMESTAMPTZ(6) NOT NULL,
    "extension_applied" BOOLEAN NOT NULL,
    "amended_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tender_amendments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clarification_questions" (
    "id" UUID NOT NULL,
    "tender_id" UUID NOT NULL,
    "vendor_org_id" UUID NOT NULL,
    "asked_by_user_id" UUID NOT NULL,
    "anonymized_label" TEXT NOT NULL,
    "question_text" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "submitted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clarification_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clarification_answers" (
    "id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "answered_by_user_id" UUID NOT NULL,
    "answer_text" TEXT NOT NULL,
    "published_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clarification_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "proposals" (
    "id" UUID NOT NULL,
    "tender_id" UUID NOT NULL,
    "vendor_org_id" UUID NOT NULL,
    "created_by_user_id" UUID NOT NULL,
    "attempt_number" INTEGER NOT NULL DEFAULT 1,
    "status" "ProposalStatus" NOT NULL DEFAULT 'DRAFT',
    "acknowledged_tender_version" INTEGER NOT NULL,
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "withdrawn_at" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "proposals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "proposal_versions" (
    "id" UUID NOT NULL,
    "proposal_id" UUID NOT NULL,
    "tender_version_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "snapshot_hash" TEXT NOT NULL,
    "is_immutable" BOOLEAN NOT NULL DEFAULT false,
    "idempotency_key" TEXT,
    "submitted_by_user_id" UUID,
    "submitted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "proposal_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "proposal_envelopes" (
    "id" UUID NOT NULL,
    "proposal_version_id" UUID NOT NULL,
    "envelope_type" "EnvelopeType" NOT NULL,
    "seal_state" "SealState" NOT NULL DEFAULT 'SEALED',
    "encryption_scheme" TEXT NOT NULL DEFAULT 'LOGICAL_MVP',
    "financial_total" DECIMAL(18,2),
    "currency" VARCHAR(3),
    "cipher_key_envelope" TEXT,
    "opened_at" TIMESTAMPTZ(6),

    CONSTRAINT "proposal_envelopes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "proposal_documents" (
    "id" UUID NOT NULL,
    "proposal_envelope_id" UUID NOT NULL,
    "stored_file_id" UUID NOT NULL,
    "requirement_id" UUID,
    "sha256_snapshot" TEXT NOT NULL,
    "s3_version_id_snapshot" TEXT,
    "attached_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "proposal_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "submission_receipts" (
    "id" UUID NOT NULL,
    "proposal_version_id" UUID NOT NULL,
    "tender_id" UUID NOT NULL,
    "vendor_org_id" UUID NOT NULL,
    "receipt_code" TEXT NOT NULL,
    "bundle_sha256" TEXT NOT NULL,
    "submitted_at_utc" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "submission_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "envelope_opening_events" (
    "id" UUID NOT NULL,
    "tender_id" UUID NOT NULL,
    "envelope_type" "EnvelopeType" NOT NULL,
    "opened_by_user_id" UUID NOT NULL,
    "opened_proposal_count" INTEGER NOT NULL,
    "notes" TEXT,
    "opened_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "envelope_opening_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evaluator_assignments" (
    "id" UUID NOT NULL,
    "tender_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'ALL',
    "status" TEXT NOT NULL DEFAULT 'ASSIGNED',
    "assigned_by_user_id" UUID NOT NULL,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evaluator_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coi_declarations" (
    "id" UUID NOT NULL,
    "evaluator_assignment_id" UUID NOT NULL,
    "decision" TEXT NOT NULL,
    "attestation_text" TEXT NOT NULL,
    "conflict_details" TEXT,
    "declared_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coi_declarations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evaluation_criteria" (
    "id" UUID NOT NULL,
    "tender_version_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "weight" DECIMAL(7,4) NOT NULL,
    "max_score" DECIMAL(8,2) NOT NULL,
    "display_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "evaluation_criteria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evaluation_scores" (
    "id" UUID NOT NULL,
    "proposal_id" UUID NOT NULL,
    "evaluator_assignment_id" UUID NOT NULL,
    "criteria_id" UUID NOT NULL,
    "score_value" DECIMAL(8,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "submitted_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "evaluation_scores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evaluation_comments" (
    "id" UUID NOT NULL,
    "proposal_id" UUID NOT NULL,
    "evaluator_assignment_id" UUID NOT NULL,
    "requirement_id" UUID,
    "eligibility_decision" TEXT,
    "comment_text" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evaluation_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evaluation_results" (
    "id" UUID NOT NULL,
    "tender_id" UUID NOT NULL,
    "proposal_id" UUID NOT NULL,
    "tech_status" TEXT NOT NULL DEFAULT 'PENDING',
    "technical_score" DECIMAL(8,4) NOT NULL DEFAULT 0,
    "financial_score" DECIMAL(8,4) NOT NULL DEFAULT 0,
    "composite_score" DECIMAL(8,4) NOT NULL DEFAULT 0,
    "rank" INTEGER,
    "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evaluation_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "awards" (
    "id" UUID NOT NULL,
    "tender_id" UUID NOT NULL,
    "winning_proposal_id" UUID NOT NULL,
    "recommended_by_user_id" UUID NOT NULL,
    "status" "AwardStatus" NOT NULL DEFAULT 'RECOMMENDED',
    "approval_mode" "AwardApprovalMode" NOT NULL,
    "award_amount" DECIMAL(18,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "override_justification" TEXT,
    "revocation_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "awards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "award_approvals" (
    "id" UUID NOT NULL,
    "award_id" UUID NOT NULL,
    "approver_user_id" UUID NOT NULL,
    "step_number" INTEGER NOT NULL,
    "decision" TEXT NOT NULL,
    "remarks" TEXT,
    "decided_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "award_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "award_publications" (
    "id" UUID NOT NULL,
    "award_id" UUID NOT NULL,
    "tender_id" UUID NOT NULL,
    "winning_vendor_name" TEXT NOT NULL,
    "award_amount" DECIMAL(18,2) NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "award_date_utc" TIMESTAMPTZ(6) NOT NULL,
    "public_summary" TEXT NOT NULL,
    "published_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "award_publications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stored_files" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "uploaded_by_user_id" UUID NOT NULL,
    "s3_bucket" TEXT NOT NULL,
    "s3_key" TEXT NOT NULL,
    "s3_version_id" TEXT,
    "original_filename" TEXT NOT NULL,
    "declared_mime" TEXT NOT NULL,
    "detected_mime" TEXT,
    "byte_size" BIGINT NOT NULL,
    "status" "FileStatus" NOT NULL DEFAULT 'PENDING_UPLOAD',
    "visibility_scope" "FileVisibilityScope" NOT NULL,
    "sha256_checksum" TEXT,
    "scanned_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "rejection_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_jobs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "tender_id" UUID NOT NULL,
    "tender_version_id" UUID NOT NULL,
    "requested_by_user_id" UUID NOT NULL,
    "job_type" "AiJobType" NOT NULL,
    "status" "AiJobStatus" NOT NULL DEFAULT 'QUEUED',
    "prompt_version" TEXT NOT NULL,
    "model_name" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "token_input" INTEGER,
    "token_output" INTEGER,
    "estimated_cost_usd" DECIMAL(10,6),
    "error_code" TEXT,
    "locked_by" TEXT,
    "locked_until" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "ai_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_results" (
    "id" UUID NOT NULL,
    "ai_job_id" UUID NOT NULL,
    "structured_payload" JSONB NOT NULL,
    "review_status" TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
    "reviewed_by_user_id" UUID,
    "review_notes" TEXT,
    "reviewed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_evidences" (
    "id" UUID NOT NULL,
    "ai_result_id" UUID NOT NULL,
    "stored_file_id" UUID,
    "claim_path" TEXT NOT NULL,
    "document_version" INTEGER,
    "page_number" INTEGER,
    "section_heading" TEXT,
    "excerpt_text" TEXT,
    "evidence_status" TEXT NOT NULL,

    CONSTRAINT "ai_evidences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "recipient_user_id" UUID NOT NULL,
    "organization_id" UUID,
    "event_type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link_path" TEXT,
    "dedupe_key" TEXT NOT NULL,
    "read_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL,
    "timestamp_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_user_id" UUID,
    "actor_role" TEXT NOT NULL,
    "organization_id" UUID,
    "action" TEXT NOT NULL,
    "resource_type" TEXT NOT NULL,
    "resource_id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "metadata_json" JSONB NOT NULL,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID,
    "topic" TEXT NOT NULL,
    "payload_json" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "run_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_by" TEXT,
    "locked_until" TIMESTAMPTZ(6),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_status_idx" ON "users"("status");

-- CreateIndex
CREATE INDEX "organizations_org_type_status_idx" ON "organizations"("org_type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_registration_number_org_type_key" ON "organizations"("registration_number", "org_type");

-- CreateIndex
CREATE INDEX "memberships_organization_id_status_idx" ON "memberships"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_user_id_organization_id_key" ON "memberships"("user_id", "organization_id");

-- CreateIndex
CREATE INDEX "role_assignments_membership_id_active_idx" ON "role_assignments"("membership_id", "active");

-- CreateIndex
CREATE INDEX "role_assignments_role_idx" ON "role_assignments"("role");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_refresh_token_hash_key" ON "sessions"("refresh_token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_revoked_at_idx" ON "sessions"("user_id", "revoked_at");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_user_id_used_at_idx" ON "password_reset_tokens"("user_id", "used_at");

-- CreateIndex
CREATE INDEX "mfa_recovery_codes_user_id_used_at_idx" ON "mfa_recovery_codes"("user_id", "used_at");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_profiles_organization_id_key" ON "vendor_profiles"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "tenders_reference_code_key" ON "tenders"("reference_code");

-- CreateIndex
CREATE INDEX "tenders_status_submission_deadline_utc_idx" ON "tenders"("status", "submission_deadline_utc");

-- CreateIndex
CREATE INDEX "tenders_buyer_org_id_status_idx" ON "tenders"("buyer_org_id", "status");

-- CreateIndex
CREATE INDEX "tenders_category_status_idx" ON "tenders"("category", "status");

-- CreateIndex
CREATE UNIQUE INDEX "tender_versions_tender_id_version_number_key" ON "tender_versions"("tender_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "tender_requirements_tender_version_id_code_key" ON "tender_requirements"("tender_version_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "tender_documents_tender_version_id_stored_file_id_key" ON "tender_documents"("tender_version_id", "stored_file_id");

-- CreateIndex
CREATE INDEX "tender_amendments_tender_id_created_at_idx" ON "tender_amendments"("tender_id", "created_at");

-- CreateIndex
CREATE INDEX "clarification_questions_tender_id_status_idx" ON "clarification_questions"("tender_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "clarification_answers_question_id_key" ON "clarification_answers"("question_id");

-- CreateIndex
CREATE INDEX "proposals_tender_id_status_idx" ON "proposals"("tender_id", "status");

-- CreateIndex
CREATE INDEX "proposals_vendor_org_id_status_idx" ON "proposals"("vendor_org_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "proposal_versions_proposal_id_version_number_key" ON "proposal_versions"("proposal_id", "version_number");

-- CreateIndex
CREATE INDEX "proposal_envelopes_seal_state_idx" ON "proposal_envelopes"("seal_state");

-- CreateIndex
CREATE UNIQUE INDEX "proposal_envelopes_proposal_version_id_envelope_type_key" ON "proposal_envelopes"("proposal_version_id", "envelope_type");

-- CreateIndex
CREATE UNIQUE INDEX "proposal_documents_proposal_envelope_id_stored_file_id_key" ON "proposal_documents"("proposal_envelope_id", "stored_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "submission_receipts_proposal_version_id_key" ON "submission_receipts"("proposal_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "submission_receipts_receipt_code_key" ON "submission_receipts"("receipt_code");

-- CreateIndex
CREATE INDEX "submission_receipts_tender_id_vendor_org_id_idx" ON "submission_receipts"("tender_id", "vendor_org_id");

-- CreateIndex
CREATE UNIQUE INDEX "envelope_opening_events_tender_id_envelope_type_key" ON "envelope_opening_events"("tender_id", "envelope_type");

-- CreateIndex
CREATE UNIQUE INDEX "evaluator_assignments_tender_id_membership_id_key" ON "evaluator_assignments"("tender_id", "membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "coi_declarations_evaluator_assignment_id_key" ON "coi_declarations"("evaluator_assignment_id");

-- CreateIndex
CREATE UNIQUE INDEX "evaluation_criteria_tender_version_id_code_key" ON "evaluation_criteria"("tender_version_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "evaluation_scores_proposal_id_evaluator_assignment_id_crite_key" ON "evaluation_scores"("proposal_id", "evaluator_assignment_id", "criteria_id");

-- CreateIndex
CREATE INDEX "evaluation_comments_proposal_id_evaluator_assignment_id_idx" ON "evaluation_comments"("proposal_id", "evaluator_assignment_id");

-- CreateIndex
CREATE UNIQUE INDEX "evaluation_results_proposal_id_key" ON "evaluation_results"("proposal_id");

-- CreateIndex
CREATE INDEX "evaluation_results_tender_id_rank_idx" ON "evaluation_results"("tender_id", "rank");

-- CreateIndex
CREATE INDEX "awards_tender_id_status_idx" ON "awards"("tender_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "award_approvals_award_id_step_number_key" ON "award_approvals"("award_id", "step_number");

-- CreateIndex
CREATE UNIQUE INDEX "award_publications_award_id_key" ON "award_publications"("award_id");

-- CreateIndex
CREATE INDEX "award_publications_tender_id_idx" ON "award_publications"("tender_id");

-- CreateIndex
CREATE UNIQUE INDEX "stored_files_s3_key_key" ON "stored_files"("s3_key");

-- CreateIndex
CREATE INDEX "stored_files_organization_id_visibility_scope_status_idx" ON "stored_files"("organization_id", "visibility_scope", "status");

-- CreateIndex
CREATE INDEX "ai_jobs_status_created_at_idx" ON "ai_jobs"("status", "created_at");

-- CreateIndex
CREATE INDEX "ai_jobs_tender_id_job_type_idx" ON "ai_jobs"("tender_id", "job_type");

-- CreateIndex
CREATE INDEX "ai_jobs_idempotency_key_idx" ON "ai_jobs"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "ai_results_ai_job_id_key" ON "ai_results"("ai_job_id");

-- CreateIndex
CREATE INDEX "ai_evidences_ai_result_id_stored_file_id_idx" ON "ai_evidences"("ai_result_id", "stored_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");

-- CreateIndex
CREATE INDEX "notifications_recipient_user_id_read_at_created_at_idx" ON "notifications"("recipient_user_id", "read_at", "created_at");

-- CreateIndex
CREATE INDEX "audit_events_organization_id_timestamp_utc_idx" ON "audit_events"("organization_id", "timestamp_utc");

-- CreateIndex
CREATE INDEX "audit_events_resource_type_resource_id_timestamp_utc_idx" ON "audit_events"("resource_type", "resource_id", "timestamp_utc");

-- CreateIndex
CREATE INDEX "audit_events_actor_user_id_timestamp_utc_idx" ON "audit_events"("actor_user_id", "timestamp_utc");

-- CreateIndex
CREATE INDEX "outbox_events_status_run_at_idx" ON "outbox_events"("status", "run_at");

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_assignments" ADD CONSTRAINT "role_assignments_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mfa_recovery_codes" ADD CONSTRAINT "mfa_recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_profiles" ADD CONSTRAINT "vendor_profiles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenders" ADD CONSTRAINT "tenders_buyer_org_id_fkey" FOREIGN KEY ("buyer_org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tender_versions" ADD CONSTRAINT "tender_versions_tender_id_fkey" FOREIGN KEY ("tender_id") REFERENCES "tenders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tender_requirements" ADD CONSTRAINT "tender_requirements_tender_version_id_fkey" FOREIGN KEY ("tender_version_id") REFERENCES "tender_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tender_documents" ADD CONSTRAINT "tender_documents_tender_version_id_fkey" FOREIGN KEY ("tender_version_id") REFERENCES "tender_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tender_documents" ADD CONSTRAINT "tender_documents_stored_file_id_fkey" FOREIGN KEY ("stored_file_id") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tender_amendments" ADD CONSTRAINT "tender_amendments_tender_id_fkey" FOREIGN KEY ("tender_id") REFERENCES "tenders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clarification_questions" ADD CONSTRAINT "clarification_questions_tender_id_fkey" FOREIGN KEY ("tender_id") REFERENCES "tenders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clarification_answers" ADD CONSTRAINT "clarification_answers_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "clarification_questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_tender_id_fkey" FOREIGN KEY ("tender_id") REFERENCES "tenders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_vendor_org_id_fkey" FOREIGN KEY ("vendor_org_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposal_versions" ADD CONSTRAINT "proposal_versions_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "proposals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposal_versions" ADD CONSTRAINT "proposal_versions_tender_version_id_fkey" FOREIGN KEY ("tender_version_id") REFERENCES "tender_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposal_envelopes" ADD CONSTRAINT "proposal_envelopes_proposal_version_id_fkey" FOREIGN KEY ("proposal_version_id") REFERENCES "proposal_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposal_documents" ADD CONSTRAINT "proposal_documents_proposal_envelope_id_fkey" FOREIGN KEY ("proposal_envelope_id") REFERENCES "proposal_envelopes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "proposal_documents" ADD CONSTRAINT "proposal_documents_stored_file_id_fkey" FOREIGN KEY ("stored_file_id") REFERENCES "stored_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "submission_receipts" ADD CONSTRAINT "submission_receipts_proposal_version_id_fkey" FOREIGN KEY ("proposal_version_id") REFERENCES "proposal_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "envelope_opening_events" ADD CONSTRAINT "envelope_opening_events_tender_id_fkey" FOREIGN KEY ("tender_id") REFERENCES "tenders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluator_assignments" ADD CONSTRAINT "evaluator_assignments_tender_id_fkey" FOREIGN KEY ("tender_id") REFERENCES "tenders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluator_assignments" ADD CONSTRAINT "evaluator_assignments_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coi_declarations" ADD CONSTRAINT "coi_declarations_evaluator_assignment_id_fkey" FOREIGN KEY ("evaluator_assignment_id") REFERENCES "evaluator_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluation_criteria" ADD CONSTRAINT "evaluation_criteria_tender_version_id_fkey" FOREIGN KEY ("tender_version_id") REFERENCES "tender_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluation_scores" ADD CONSTRAINT "evaluation_scores_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "proposals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluation_scores" ADD CONSTRAINT "evaluation_scores_evaluator_assignment_id_fkey" FOREIGN KEY ("evaluator_assignment_id") REFERENCES "evaluator_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluation_scores" ADD CONSTRAINT "evaluation_scores_criteria_id_fkey" FOREIGN KEY ("criteria_id") REFERENCES "evaluation_criteria"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluation_comments" ADD CONSTRAINT "evaluation_comments_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "proposals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluation_comments" ADD CONSTRAINT "evaluation_comments_evaluator_assignment_id_fkey" FOREIGN KEY ("evaluator_assignment_id") REFERENCES "evaluator_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluation_results" ADD CONSTRAINT "evaluation_results_tender_id_fkey" FOREIGN KEY ("tender_id") REFERENCES "tenders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluation_results" ADD CONSTRAINT "evaluation_results_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "proposals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "awards" ADD CONSTRAINT "awards_tender_id_fkey" FOREIGN KEY ("tender_id") REFERENCES "tenders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "award_approvals" ADD CONSTRAINT "award_approvals_award_id_fkey" FOREIGN KEY ("award_id") REFERENCES "awards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "award_publications" ADD CONSTRAINT "award_publications_award_id_fkey" FOREIGN KEY ("award_id") REFERENCES "awards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_jobs" ADD CONSTRAINT "ai_jobs_tender_id_fkey" FOREIGN KEY ("tender_id") REFERENCES "tenders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_results" ADD CONSTRAINT "ai_results_ai_job_id_fkey" FOREIGN KEY ("ai_job_id") REFERENCES "ai_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_evidences" ADD CONSTRAINT "ai_evidences_ai_result_id_fkey" FOREIGN KEY ("ai_result_id") REFERENCES "ai_results"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_evidences" ADD CONSTRAINT "ai_evidences_stored_file_id_fkey" FOREIGN KEY ("stored_file_id") REFERENCES "stored_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_user_id_fkey" FOREIGN KEY ("recipient_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

