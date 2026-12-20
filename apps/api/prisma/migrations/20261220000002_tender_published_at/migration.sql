-- Add explicit published_at_utc column on tenders for deterministic catalog sorting
ALTER TABLE tenders
  ADD COLUMN IF NOT EXISTS published_at_utc TIMESTAMPTZ(6);

CREATE INDEX IF NOT EXISTS idx_tenders_published_at
  ON tenders (published_at_utc DESC)
  WHERE status <> 'DRAFT';
