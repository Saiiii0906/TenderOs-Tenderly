# Tenderly Python AI Worker (`services/ai-worker`)

FastAPI health/metrics service and asynchronous PostgreSQL-backed AI document intelligence worker for **Tenderly**.

> **Principle:** *AI assists, humans decide.* All AI findings transition to `NEEDS_REVIEW` (`PENDING_REVIEW`) and require explicit human `APPROVED` or `OVERRIDDEN` action via `PATCH /api/v1/ai/jobs/:jobId/review`.

## Capabilities

1. **Tender Document Summarization (`TENDER_SUMMARY`, prompt `summary-v1`):** Extracts scope summary, key dates, mandatory highlight bullets, ambiguities, and grounded source citations (`stored_file_id`, `document_version`, `page_number`, `excerpt_text`).
2. **Eligibility Requirement Extraction (`ELIGIBILITY_EXTRACTION`, prompt `eligibility-v1`):** Extracts candidate requirements categorized into `LEGAL`, `FINANCIAL`, `TECHNICAL`, `CERTIFICATION`, or `EXPERIENCE`, tagged `MANDATORY | OPTIONAL | UNKNOWN` with uncertainty classification (`CLEAR | AMBIGUOUS | INCOMPLETE`) and verbatim excerpts.
3. **Confidential Proposal Comparison (`PROPOSAL_COMPARISON`, prompt `comparison-v1`):** Compares opened authorized proposals against published tender evaluation criteria without inventing numeric scores, never auto-disqualifying vendors, and explicitly excluding sealed Cover 2 financial data before technical qualification and Cover 2 opening.

## Architecture & Security Controls

- **PostgreSQL Claiming & Leases:** Claims `QUEUED` or expired `PROCESSING` jobs with `FOR UPDATE SKIP LOCKED`, sets 300s leases (`locked_until`), increments `attempts`, and retries transient failures with `(30, 120, 300)` second backoff up to `max_attempts`.
- **Supported Formats:** Validated `AVAILABLE` PDF (`pypdf`), DOCX (`python-docx` traversing paragraphs & tables in document-body order), CSV, and XLSX (`openpyxl`) stored in private MinIO/S3 clean keys (`clean/...`, version-pinned via `clean_object_version_id`), capped at 80,000 extracted characters per file. Encrypted/corrupted files emit extraction warnings and leave unavailable vendor comparison criteria flagged as `MISSING_EVIDENCE` rather than silently omitting bidders.
- **Untrusted Input Delimiters & Citation Grounding:** Input pages are wrapped in `<untrusted_document ...>` tags with tag escaping (`escape_untrusted_text`), PII redaction (`redact_pii`), and strict post-generation substring verification (`validate_*_citations`) ensuring cited file IDs, versions, pages, and verbatim excerpts exist in extracted pages.
- **BD-05 Production ZDR Gate:** Starting with `ENV=staging|production` and `AI_MODE=openai` fails fast unless `OPENAI_ZDR_VERIFIED=true`.
- **Mock vs OpenAI Modes:** Local dev and automated test suites default to `AI_MODE=mock` (no live API key required). Setting `AI_MODE=openai` invokes `client.responses.parse(...)` with Pydantic structured output schemas.

## Endpoints

- `GET /health/live` — Liveness status and active worker instance ID
- `GET /health/ready` — Verifies PostgreSQL `SELECT 1` connectivity and S3 `head_bucket`
- `GET /metrics` — Aggregate `ai_jobs` status counts (`jobsByStatus`) without private content

## Local Verification

```bash
cd services/ai-worker
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

.venv/bin/ruff check .
DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/tenderly?schema=public" \
TEST_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/tenderly_test?schema=public" \
.venv/bin/pytest -v
```
