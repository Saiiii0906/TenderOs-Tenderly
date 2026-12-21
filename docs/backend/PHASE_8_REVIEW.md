# Phase 8 Review — AI Document Intelligence

## Scope Delivered

1. **Isolated Python AI Worker (`services/ai-worker`):**
   - FastAPI internal service exposing `/health/live`, `/health/ready`, and aggregate `/metrics` alongside an async PostgreSQL polling worker (`FOR UPDATE SKIP LOCKED`, 300s renewable leases with unique `claim_token`, exponential retry backoff `30s -> 120s -> 300s`, stale-attempt write rejection).
   - Validated document extractors (`pypdf`, `python-docx` preserving paragraph/table body order, `csv`, `openpyxl`) capped at `80,000` characters per file (`AVAILABLE` version-pinned `clean/` S3 objects).
   - Versioned prompts (`summary-v1`, `eligibility-v1`, `comparison-v1`) using OpenAI Responses API Structured Outputs (`responses.parse` with strict Pydantic schemas having zero non-null defaults) plus deterministic `AI_MODE=mock` for offline/CI runs.
   - Untrusted document boundary delimiters (`<untrusted_document ...>` with tag escaping), PII redaction, strict normalized-substring citation grounding, Cover 2 SQL exclusion before formal opening, BD-05 `OPENAI_ZDR_VERIFIED=true` startup gate for `staging`/`production`, and human-in-the-loop `NEEDS_REVIEW` enforcement.
2. **NestJS `AiJobsModule` (`apps/api/src/modules/ai-jobs/`):**
   - Endpoints under `/api/v1`: `GET /tenders/:tenderId/ai-jobs`, `POST /ai/jobs` (`202`), `GET /ai/jobs/:jobId`, `PATCH /ai/jobs/:jobId/review`.
   - Enforces Platform Admin Blindness (`403`), tenant scoping (`404`), Evaluator `COI_CLEARED` gates, `EVALUATION` + opening-event prerequisites for `PROPOSAL_COMPARISON`, Cover 2 redaction until `COVER_2_FINANCIAL` opening, organization-locked `AI_DAILY_ORG_LIMIT` quotas applied after idempotency validation, and `ai.job.completed` outbox notifications.
   - Schema migration `20261221000004_phase8_ai_job_retry_columns` (`error_message`, `next_retry_at`, partial claim index `idx_ai_jobs_claimable`).
3. **Frontend & Docker Integration (`apps/web`, `docker-compose.yml`):**
   - Replaced Phase 8 `501` stubs in [httpApiClient.ts](../../apps/web/src/services/api/httpApiClient.ts); enhanced [AiJobPanel.tsx](../../apps/web/src/features/ai/AiJobPanel.tsx) (prompt version, token/cost display, retry job tracking, `['tender-ai-public']` invalidation); wired Buyer officer summary request/review on [TenderDetailPage.tsx](../../apps/web/src/features/catalog/TenderDetailPage.tsx).
   - Added `ai-worker` service in [docker-compose.yml](../../docker-compose.yml) and root [.env.example](../../.env.example).

## Verification Results (Post-Fix)

| Suite | Command | Result |
| --- | --- | --- |
| Python Linter & Schema | `.venv/bin/ruff check .` + OpenAI strict schema default check | Passed (`0` errors, zero defaults) |
| Python Worker Suite | `.venv/bin/pytest -v` (`test_ai_worker.py` + `test_worker_db_integration.py`) | Passed (`8 / 8`) |
| Backend Format/Lint/Types/Build | `npm run format:check && npm run typecheck && npm run lint && npm run prisma:validate && npm run build` | Passed (`0` errors) |
| Backend Jest All Suites | `npm run test:all` | Passed (`9` suites, `29` tests) |
| Frontend Format/Lint/Types/Build | `npm run format:check && npm run lint && npm run typecheck && npm run build` | Passed (`0` errors) |
| Frontend Vitest | `npm run test` | Passed (`4` files, `27` tests) |
| Live Docker + Mock Playwright | `PLAYWRIGHT_LIVE_URL=http://127.0.0.1:8081 npx playwright test tests/e2e/live-backend.spec.ts tests/e2e/procurement.spec.ts` | Passed (`11 / 11` — `4` live Docker E2E + `7` mock/a11y/responsive) |

> **Environment Note:** Automated suites executed with `AI_MODE=mock` (no live OpenAI network calls) and `SCANNER_MODE=dev_signature`. OpenAI `responses.parse` schema generation and transient error handling were unit-tested with mocked OpenAI SDK clients.

## CodeRabbit CLI Findings & Resolutions

1. **Dockerfile `PORT` expansion (`services/ai-worker/Dockerfile`, minor):** Updated `CMD` to expand `${PORT:-8001}` via `exec uvicorn`.
2. **Negation-omission fabrication loophole (`services/ai-worker/app/security.py`, major):** Removed token-overlap fallback in `verify_citation_against_manifest`; now requires exact normalized substring grounding.
3. **Worker lease ownership & renewal (`services/ai-worker/app/worker.py`, major):** Added per-claim `claim_token`, periodic lease-renewal heartbeat thread, and strict `status = 'PROCESSING' AND locked_by = claim_token` fencing in `_persist_success` and `_handle_failure`.
4. **DOCX traversal order (`services/ai-worker/app/extractor.py`, minor):** Switched from separate `paragraphs`/`tables` passes to `doc.element.body.iterchildren()` body order + early character-cap termination across extractors.
5. **Missing-page bidder visibility & status normalization (`services/ai-worker/app/openai_client.py`, `security.py`, minor):** Combined `tender_meta["vendor_refs"]` with extracted page refs and normalized any citation-free row (`PARTIAL`/`CONFLICT`/`FOUND`) to `MISSING_EVIDENCE`.
6. **Retry backoff assertion (`services/ai-worker/tests/test_worker_db_integration.py`, minor):** Added explicit `next_retry_at > db_now` and `process_next_batch() == 0` assertions before shifting retry time.
7. **OpenAI strict schema `"default"` keyword (`services/ai-worker/app/schemas.py`, unverified):** Removed static `= "PENDING_REVIEW"` default so `to_strict_json_schema` emits zero `"default"` keys.
8. **Comparison latest-version & draft null-deadline (`services/ai-worker/app/worker.py`, unverified):** Restricted comparison queries to the latest immutable `ProposalVersion` per proposal and added null-safe handling for `DRAFT` deadlines.
9. **Quota order, org row lock & outside-tx `P2002` retry (`apps/api/src/modules/ai-jobs/ai-jobs.service.ts`, minor + unverified):** Moved daily quota check after authorization and idempotency reuse lookup, added `FOR UPDATE` org lock before counting, and moved unique-constraint race retry outside `withTenantTransaction`.
10. **Summary retry override & approval predicate (`apps/web/src/features/catalog/TenderDetailPage.tsx`, unverified):** Tracked `summaryJobIdOverride` on queue/retry actions, required `APPROVED`/`OVERRIDDEN` review status for public display, and invalidated `['tender-ai-public']` on review.
