-- Phase 7 additive fields for proposal narratives, withdrawal rationale, score comments, qualification rationale, and award rationale
ALTER TABLE proposals
  ADD COLUMN IF NOT EXISTS withdrawal_reason TEXT;

ALTER TABLE proposal_envelopes
  ADD COLUMN IF NOT EXISTS technical_narrative TEXT;

ALTER TABLE evaluation_scores
  ADD COLUMN IF NOT EXISTS comment TEXT;

ALTER TABLE evaluation_results
  ADD COLUMN IF NOT EXISTS qualification_rationale TEXT;

ALTER TABLE awards
  ADD COLUMN IF NOT EXISTS rationale TEXT NOT NULL DEFAULT '';

-- Enforce idempotency key uniqueness when present on submitted proposal versions
CREATE UNIQUE INDEX IF NOT EXISTS uq_proposal_version_idempotency_key
  ON proposal_versions (proposal_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
