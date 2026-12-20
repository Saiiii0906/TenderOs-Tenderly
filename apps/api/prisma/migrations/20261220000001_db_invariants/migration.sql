-- Partial unique indexes & query optimization indexes (DATABASE_DESIGN.md Section 4.1)
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_role_per_membership
  ON role_assignments (membership_id, role)
  WHERE active = true;

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_proposal_per_vendor
  ON proposals (tender_id, vendor_org_id)
  WHERE status IN ('DRAFT', 'SUBMITTED', 'UNDER_EVALUATION');

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_award_per_tender
  ON awards (tender_id)
  WHERE status <> 'REVOKED';

CREATE UNIQUE INDEX IF NOT EXISTS uq_reusable_ai_job
  ON ai_jobs (idempotency_key)
  WHERE status IN ('QUEUED', 'PROCESSING', 'NEEDS_REVIEW', 'COMPLETED');

CREATE INDEX IF NOT EXISTS idx_tenders_open_deadline
  ON tenders (submission_deadline_utc)
  WHERE status = 'PUBLISHED';

-- Static domain integrity CHECK constraints (no volatile time comparisons)
ALTER TABLE tenders
  ADD CONSTRAINT chk_tenders_deadline_order
  CHECK (clarification_deadline_utc < submission_deadline_utc AND submission_deadline_utc <= opening_scheduled_utc);

ALTER TABLE tenders
  ADD CONSTRAINT chk_tenders_estimated_value_nonneg
  CHECK (estimated_value IS NULL OR estimated_value >= 0);

ALTER TABLE tender_versions
  ADD CONSTRAINT chk_tender_versions_weight_range
  CHECK (technical_weight >= 0 AND technical_weight <= 100 AND financial_weight >= 0 AND financial_weight <= 100 AND technical_weight + financial_weight = 100);

ALTER TABLE evaluation_criteria
  ADD CONSTRAINT chk_evaluation_criteria_weights
  CHECK (weight > 0 AND weight <= 100 AND max_score > 0);

ALTER TABLE evaluation_scores
  ADD CONSTRAINT chk_evaluation_scores_nonneg
  CHECK (score_value >= 0);

ALTER TABLE organizations
  ADD CONSTRAINT chk_organizations_ext_hours
  CHECK (amendment_extension_hours >= 24);

ALTER TABLE stored_files
  ADD CONSTRAINT chk_stored_files_byte_size_positive
  CHECK (byte_size > 0);

-- Append-only immutability trigger on audit_events
CREATE OR REPLACE FUNCTION prevent_audit_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only; UPDATE and DELETE are prohibited';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_events_immutable ON audit_events;
CREATE TRIGGER trg_audit_events_immutable
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_mutation();
