# Phase 9B — Performance, Concurrency & Quality Review

## 1. End-to-End & Accessibility Verification

- **Live Docker Stack (`AI_MODE=mock`):** Rebuilt `ai-worker`, `api`, and `web` containers cleanly; verified `/api/v1/health/ready` (`{"db":"up","s3":"up","outboxLagSec":0,"activeOrgs":5}`) and AI worker `/health/ready` (`{"db":"up","s3":"up"}`).
- **Playwright Live + Mock E2E (`11 / 11` passed in `1.0m`):**
  - `tests/e2e/live-backend.spec.ts` (`4 / 4`): HttpOnly reload & CSRF org switch, Phase 6 full buyer-to-amendment flow, Phase 7 Two-Envelope + OutboxWorker closure + COI + Cover 2 unlock + `DUAL_APPROVAL` SoD + public award notice, and Phase 8 live Python AI worker extraction + summary approval + Platform Admin metadata-only telemetry.
  - `tests/e2e/procurement.spec.ts` (`7 / 7`): WCAG 2.2 AA (`@axe-core/playwright`), responsive viewports (`1024px`, `768px`, `390px`), `prefers-reduced-motion`, Platform Admin blindness, and role navigation flows.

## 2. Concurrency, Deadlines, Worker Recovery & Load Results

- **Concurrency & Race Integration Suite ([phase9b-concurrency-performance.integration.spec.ts](../../apps/api/test/integration/phase9b-concurrency-performance.integration.spec.ts)):**
  - Verified 5 parallel `submit()` calls with an identical `Idempotency-Key` yield 1 `SubmissionReceipt` and identical responses (`0` duplicates).
  - Verified 3 parallel `submit()` calls with distinct keys on an already-submitted proposal reject cleanly (`409`).
  - Verified row-lock-across-deadline protection (`FOR UPDATE` held past `submission_deadline_utc` -> post-lock `clock_timestamp()` rejects late submission with `DEADLINE_PASSED`).
  - Verified 2 parallel `DUAL_APPROVAL` `approve()` calls allow exactly 1 approval (`1` `AwardApproval` row) and reject the concurrent race cleanly.
- **Worker Retry, Lease Recovery & Container Restart:**
  - Python DB integration ([test_worker_db_integration.py](../../services/ai-worker/tests/test_worker_db_integration.py)): verified expired `PROCESSING` lease recovery, `(30, 120, 300)` exponential retry scheduling (`next_retry_at > db_now` prevents premature claim), stale `claim_token` rejection, and S3 extraction -> `NEEDS_REVIEW`.
  - Docker restart (`docker compose restart ai-worker api`): both services recovered to healthy `/health/ready` within seconds and drained queued jobs cleanly.
- **Synthetic HTTP Load Benchmark ([phase9b-load-bench.mjs](../../apps/api/scripts/phase9b-load-bench.mjs), `AI_MODE=mock`):**

| Workload | Requests / Concurrency | Throughput | p50 (ms) | p95 (ms) | p99 (ms) | Errors |
| --- | --- | --- | --- | --- | --- | --- |
| Catalog Search (`GET /tenders`) | 100 / 20 | 99.22 req/s | 163.24 | 442.53 | 471.02 | 0 |
| Proposal Draft + Update + Submit | 10 / 10 | 41.42 flows/s | 239.24 | 240.65 | 240.65 | 0 |
| AI Job Enqueue (`POST /ai/jobs`) | 10 / 10 | 169.18 req/s | 50.88 | 57.86 | 57.86 | 0 |
| AI Worker Drain (`tenderly-ai-worker`) | 10 queued jobs | — | — | — | 4,467.8 total | 0 failed |

- **Rate-Limit Note:** An initial 200-request catalog burst hit the global `ThrottlerModule` `120 req/min` IP cap (`80` expected `429` responses after 120 requests). Running within the `120 req/min` limit yielded `0` errors.
- **PostgreSQL `EXPLAIN (ANALYZE, BUFFERS)`:**
  - Public catalog query (`status <> 'DRAFT'`, ordered by `submission_deadline_utc`): `0.049 ms` execution time.
  - AI worker claim query (`ai_jobs` partial/status index): `0.047 ms` execution time via Bitmap Index Scan.
  - Org-scoped audit query (`audit_events_organization_id_timestamp_utc_idx`): `0.098 ms` execution time via Index Scan Backward.

## 3. PostgreSQL Backup & Restore Verification

- Ran `pg_dump -U postgres -Fc tenderly` (`237.9 KB` archive) inside `tenderly-postgres` and `pg_restore --no-owner --no-acl` into an isolated `tenderly_restore_test` database.
- Confirmed 1:1 row parity across `users` (`6`), `organizations` (`6`), `tenders` (`28`), `proposals` (`11`), `ai_jobs` (`8`), and `audit_events` (`649`), and verified `trg_audit_events_immutable` (`prevent_audit_mutation()`) still blocks `DELETE` on `audit_events` in the restored DB before dropping `tenderly_restore_test`.

## 4. Skipped Checks & Remaining Risks

- **ClamAV Live Daemon (`clamav` Compose profile):** Skipped (`NO_LOCAL_CLAMAV_IMAGE` locally; `clamav/clamav:stable` requires downloading ~400 MB `.cvd` signature databases on boot). File magic-byte, OOXML ZIP Central Directory (`<= 10,000` entries), EICAR signature, PDF script/launch, and VBA macro detection ran under `SCANNER_MODE=dev_signature`.
- **Live OpenAI Inference (`AI_MODE=openai`):** Skipped in Phase 9B automated load/E2E runs (`AI_MODE=mock` used as instructed). Live OpenAI execution awaits account billing credits and staging BD-05 `OPENAI_ZDR_VERIFIED=true`.
- **Remaining Risks:** Single-instance in-memory NestJS throttler (`120 req/min`) should move to Redis-backed throttling before horizontal multi-replica API scaling in production.

## 5. Verification Summary

- `apps/api`: `npm run format:check && npm run typecheck && npm run lint && npm run prisma:validate && npm run test:all && npm run build` — **11 suites, 35 tests passed**.
- `services/ai-worker`: `.venv/bin/ruff check . && .venv/bin/pytest -v` — **9 passed, 0 failed**.
- `apps/web`: `npm run format:check && npm run lint && npm run typecheck && npm run test && npm run build` — **4 Vitest files, 27 tests passed**; Playwright **11 / 11 passed**.
- **CodeRabbit CLI Review:** Reviewed Phase 9B additions (`apps/api/scripts/phase9b-load-bench.mjs` and `apps/api/test/integration/phase9b-concurrency-performance.integration.spec.ts`), returning 3 minor findings (10-way worker concurrency alignment, `AbortSignal.timeout` bounds on AI status polling, and deterministic lock-acquisition barrier across the deadline), all resolved and re-verified cleanly.
