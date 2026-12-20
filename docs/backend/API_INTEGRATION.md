# Phase 5–7 Frontend-Backend HTTP Integration

Frontend adapter: [httpApiClient.ts](../../apps/web/src/services/api/httpApiClient.ts), [tenderlyApi.ts](../../apps/web/src/services/api/tenderlyApi.ts), [apiClient.ts](../../apps/web/src/services/apiClient.ts), [AuthContext.tsx](../../apps/web/src/app/AuthContext.tsx).

## Mode Selection & No-Fallback Rule

- `VITE_API_MODE=http` selects `createHttpApiClient(VITE_API_BASE_URL || '/api/v1')`.
- `VITE_API_MODE=mock` (or unset during standalone mock Vitest/Playwright runs) selects `mockApiClient`.
- **Zero Silent Mock Fallback:** Real HTTP errors (`400`–`500`), explicit `501 PHASE_NOT_IMPLEMENTED` Phase 8 AI boundary errors, and `TypeError` network failures are propagated as `ApiClientError` directly to TanStack Query and React views.

## Cookie Auth, CSRF & Session Restoration

1. **HttpOnly Cookies & CSRF:** `httpApiClient.ts` sends `credentials: 'include'` and attaches `X-CSRF-Token` from the `tenderly_csrf` cookie on state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`).
2. **Reload Restoration & Logout Guard:** `AuthProvider` calls `apiClient.getMe()` while `isRestoringSession` is true. `authEpochRef` guards async `switchOrganization`, `logout`, and initial `getMe` transitions against stale overwrites.
3. **Presigned S3 Uploads, Proposal Attachments & Downloads:** [TenderWizardPage.tsx](../../apps/web/src/features/buyer/TenderWizardPage.tsx), [VendorDashboardVaultPages.tsx](../../apps/web/src/features/vendor/VendorDashboardVaultPages.tsx), and [VendorProposalPage.tsx](../../apps/web/src/features/vendor/VendorProposalPage.tsx) execute direct browser `PUT` uploads against `presignedPutUrl` (using consistent MIME declarations) before calling `/documents/:fileId/confirm`, poll non-terminal scan states, and invoke `/documents/:fileId/download-url` with Cover 1 / Cover 2 & COI authorization checks.
4. **Idempotent Proposal Submission:** `submitProposal` transmits an explicit `Idempotency-Key` header alongside `acknowledgedTenderVersion`, recovers cleanly if a prior submit committed before HTTP response delivery, and refreshes `lockVersion` on failure.

## Endpoint Coverage Matrix

| Domain | Live HTTP Endpoints (`/api/v1`) | Deferred Boundary (`501 PHASE_NOT_IMPLEMENTED`) |
| --- | --- | --- |
| Auth & Sessions | `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/me`, `/auth/sessions`, `/auth/sessions/:id`, `/auth/mfa/*`, `/auth/password-reset/*` | — |
| Organizations | `/organizations`, `/organizations/directory/buyers`, `/organizations/:id`, `/organizations/:id/status`, `/organizations/:id/settings`, `/organizations/:id/memberships*` | — |
| Users & Vendors | `/users/me`, `/vendors/profile` | — |
| Documents | `/documents/upload-requests`, `/documents/:id/confirm`, `/documents/:id/retry-scan`, `/documents`, `/documents/:id/status`, `/documents/:id/download-url` | — |
| Tenders & Amendments | `/tenders`, `/tenders/:id`, `/tenders/:id/publish`, `/tenders/:id/amendments`, `/tenders/:id/close-submissions`, `/tenders/:id/cancel` | — |
| Clarifications Q&A | `/tenders/:id/clarifications`, `/tenders/:id/clarifications/:questionId/answer` | — |
| Proposals & Receipts | `/proposals/mine`, `/tenders/:id/proposals/mine`, `/tenders/:id/proposals`, `/tenders/:id/proposals/:pid`, `/tenders/:id/proposals/:pid/submit`, `/tenders/:id/proposals/:pid/withdraw`, `/tenders/:id/proposals/:pid/receipt` | — |
| Envelope Opening | `/tenders/:id/envelopes/open-combined`, `/tenders/:id/envelopes/open-technical`, `/tenders/:id/envelopes/qualify-technical`, `/tenders/:id/envelopes/open-financial` | — |
| Evaluations & COI | `/tenders/:id/evaluation`, `/tenders/:id/comparison`, `/tenders/:id/evaluators`, `/tenders/:id/coi-declaration`, `/tenders/:id/proposals/:pid/scores` | — |
| Awards & Public Notices | `/tenders/:id/award`, `/tenders/:id/awards`, `/tenders/:id/awards/:aid/approve`, `/tenders/:id/awards/:aid/publish`, `/tenders/:id/awards/:aid/revoke` | — |
| Audit, Notifs, Health, Telemetry | `/audit-events*`, `/notifications*`, `/admin/ai-telemetry`, `/health/live`, `/health/ready` | — |
| AI Intelligence (Phase 8) | — | AI tender summary, eligibility extraction, proposal comparison jobs/review |
