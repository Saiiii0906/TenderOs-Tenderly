# Phase 9A — Security Audit & Remediation Report

## Confirmed Defects Fixed

1. **MFA Disablement Lockout ([auth.service.ts](../../apps/api/src/modules/auth/auth.service.ts)):**
   - Inverted broken guard in `disableMfa()` (`if (!user.mfaEnabled)` instead of `if (user.mfaEnabled)`), restoring authenticated TOTP/recovery-code MFA disablement while preserving `enrollMfa()` re-enrollment blocking (`409 MFA_ALREADY_ENABLED`).
2. **Evaluator Audit Scope & CSV Formula Injection ([audit.service.ts](../../apps/api/src/modules/audit/audit.service.ts), [audit.controller.ts](../../apps/api/src/modules/audit/audit.controller.ts)):**
   - Scoped `EVALUATOR` queries on `/api/v1/audit-events` strictly to tenders where the evaluator holds `COI_CLEARED` status (`resourceId` or `metadataJson.tenderId` match), preventing visibility into unassigned or recused buyer tenders; extended `tenderId` filtering for Buyer Officers/Admins to include child resource audit rows (`AiJob`, `Award`, `Evaluation`).
   - Added OWASP spreadsheet formula neutralization in `csvCell` (prefixing leading `=`, `+`, `-`, `@`, `\t`, `\r` with `'`).
   - Expanded `REDACTED_KEYS` (`presignedPutUrl`, `downloadUrl`, `financialBidAmount`, `mfaSecretEnc`, `resetToken`, `recoveryCode`, `recoveryCodes`, `apiKey`, `openAiApiKey`, `clientSecret`, `rawBytes`, `extractedText`).
3. **Unassigned Evaluator Private Draft File Exposure & Presigned Download Cache Header ([documents.controller.ts](../../apps/api/src/modules/documents/documents.controller.ts)):**
   - Removed blanket Buyer org ownership bypass for `EVALUATOR` in `listOwnDocuments`, `getStatus`, and `createDownloadUrl`; Evaluators now access only published public documents, tender documents linked to their non-`RECUSED` assigned tenders (`isAssignedTenderDocument`), or post-opening COI-cleared proposal envelopes (`authorizeBuyerProposalDocument`).
   - Added `@Header('Cache-Control', 'no-store, private')` on `POST /documents/:fileId/download-url`.
4. **S3 Staging Version Pinning & ZIP Central Directory Bound ([s3-storage.service.ts](../../apps/api/src/infrastructure/storage/s3-storage.service.ts), [document-scan.service.ts](../../apps/api/src/modules/documents/document-scan.service.ts), [malware-scanner.service.ts](../../apps/api/src/modules/documents/malware-scanner.service.ts)):**
   - Pinned `file.s3VersionId` in `S3StorageService.getObjectWithVersion(key, versionId)` during malware scanning so confirmed staging object versions match scanned & `clean/`-copied versions.
   - Bounded OOXML ZIP Central Directory `totalEntries <= 10_000` in `MalwareScannerService.parseZipEntryNames`.
5. **AI Overridden Summary Public Leakage, Draft Evaluator Gate & Error Scrubbing ([ai-jobs.service.ts](../../apps/api/src/modules/ai-jobs/ai-jobs.service.ts), [TenderDetailPage.tsx](../../apps/web/src/features/catalog/TenderDetailPage.tsx), [openai_client.py](../../services/ai-worker/app/openai_client.py)):**
   - Restricted public/vendor `TENDER_SUMMARY` visibility strictly to `result.reviewStatus === 'APPROVED'` (blocking `OVERRIDDEN` or unreviewed summaries); enforced non-`RECUSED` `EvaluatorAssignment` checks on `DRAFT` tender AI jobs.
   - Scrubbed `sk-[A-Za-z0-9_-]{12,}` token patterns from upstream OpenAI SDK exceptions prior to database error persistence.
6. **Structured Log Redaction ([app.module.ts](../../apps/api/src/app.module.ts)):**
   - Added `req.headers["x-csrf-token"]`, `req.headers["x-api-key"]`, `req.body.refreshToken`, `req.body.mfaSecret`, `req.body.secret`, and `req.body.financialTotal` to Pino `redact.paths`.

## Secret & Git Hygiene Verification

- `.gitignore` and app-level `.gitignore` rules verified via `git check-ignore -v` across `.env`, `.env.local`, `apps/api/.env`, `apps/web/.env`, and `services/ai-worker/.env`.
- Tracked `.env.example` templates verified to contain placeholders / dev-only non-production strings only.
- Git commit history checked (`sk-proj-`, `AKIA`, `BEGIN RSA PRIVATE KEY`) with zero committed credentials.

## Verification & CodeRabbit Summary (Post-Fix)

- `services/ai-worker`: `.venv/bin/ruff check .` (`0` errors) and `.venv/bin/pytest -v` (**9 passed, 0 failed**, including upstream API key scrubbing assertion).
- `apps/api`: `npm run format:check && npm run typecheck && npm run lint && npm run prisma:validate && npm run test:all && npm run build` (**10 Jest suites, 32 tests passed**, including [phase9a-security-audit.e2e.spec.ts](../../apps/api/test/e2e/phase9a-security-audit.e2e.spec.ts) and 10,001-entry ZIP rejection unit test).
- `apps/web`: `npm run format:check && npm run lint && npm run typecheck && npm run test && npm run build` (**4 Vitest files, 27 tests passed**).
- **CodeRabbit CLI:** Reviewed `apps/api`, `services/ai-worker`, and `apps/web` (`0` critical/major findings; addressed minor test-strength findings in `phase6-scanner.unit.spec.ts` and `test_ai_worker.py` plus aligned `DocumentsController` filtered/unfiltered Evaluator queries and `TenderDetailPage` active summary selection).
