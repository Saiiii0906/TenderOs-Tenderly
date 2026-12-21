-- Phase 8 AI job retry scheduling and sanitized error message columns
ALTER TABLE ai_jobs
  ADD COLUMN IF NOT EXISTS error_message TEXT,
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_ai_jobs_claimable
  ON ai_jobs (status, next_retry_at, created_at)
  WHERE status = 'QUEUED';
