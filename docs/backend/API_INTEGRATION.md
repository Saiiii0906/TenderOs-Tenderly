# Phase 5 & 6 Frontend-Backend HTTP Integration

Frontend adapter: [httpApiClient.ts](../../apps/web/src/services/api/httpApiClient.ts), [tenderlyApi.ts](../../apps/web/src/services/api/tenderlyApi.ts), [apiClient.ts](../../apps/web/src/services/apiClient.ts), [AuthContext.tsx](../../apps/web/src/app/AuthContext.tsx).

## Mode Selection & No-Fallback Rule

- `VITE_API_MODE=http` selects `createHttpApiClient(VITE_API_BASE_URL || '/api/v1')`.
- `VITE_API_MODE=mock` (or unset during standalone mock Vitest/Playwright runs) selects `mockApiClient`.
- **Zero Silent Mock Fallback:** Real HTTP errors (`400`–`500`), explicit `501 PHASE_NOT_IMPLEMENTED` boundary errors, and `TypeError` network failures are propagated as `ApiClientError` directly to TanStack Query and React views.

## Cookie Auth, CSRF & Session Restoration

1. **HttpOnly Cookies & CSRF:** `httpApiClient.ts` sends `credentials: 'include'` and attaches `X-CSRF-Token` from the `tenderly_csrf` cookie on state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`).
2. **Reload Restoration & Logout Guard:** `AuthProvider` calls `apiClient.getMe()` while `isRestoringSession` is true (`ProtectedRoute` allows completed sign-ins immediately via `isRestoringSession && !user`). `authEpochRef` guards async `switchOrganization`, `logout`, and initial `getMe` transitions against stale overwrites.
3. **Presigned S3 Uploads & Downloads:** [TenderWizardPage.tsx](../../apps/web/src/features/buyer/TenderWizardPage.tsx) and [VendorDashboardVaultPages.tsx](../../apps/web/src/features/vendor/VendorDashboardVaultPages.tsx) execute direct browser `PUT` requests against `presignedPutUrl` before calling `/documents/:fileId/confirm`, poll non-terminal states (`PENDING_UPLOAD`/`UPLOADED`/`SCANNING`), invalidate caches on `retryDocumentScan`, and reserve browser download tabs synchronously prior to `/documents/:fileId/download-url` so slow responses never hit popup blockers.

## Endpoint Coverage Matrix

| Domain | Live HTTP Endpoints (`/api/v1`) | Deferred Boundary (`501 PHASE_NOT_IMPLEMENTED`) |
| --- | --- | --- |
| Auth & Sessions | `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/me`, `/auth/sessions`, `/auth/sessions/:id`, `/auth/mfa/*`, `/auth/password-reset/*` | — |
| Organizations | `/organizations`, `/organizations/directory/buyers`, `/organizations/:id`, `/organizations/:id/status`, `/organizations/:id/settings`, `/organizations/:id/memberships*` | — |
| Users & Vendors | `/users/me`, `/vendors/profile` | — |
| Documents | `/documents/upload-requests`, `/documents/:id/confirm`, `/documents/:id/retry-scan`, `/documents`, `/documents/:id/status`, `/documents/:id/download-url` | — |
| Tenders & Amendments | `/tenders`, `/tenders/:id`, `/tenders/:id/publish`, `/tenders/:id/amendments`, `/tenders/:id/close-submissions`, `/tenders/:id/cancel` | — |
| Clarifications Q&A | `/tenders/:id/clarifications`, `/tenders/:id/clarifications/:questionId/answer` | — |
| Audit, Notifs, Health, Telemetry | `/audit-events*`, `/notifications*`, `/admin/ai-telemetry`, `/health/live`, `/health/ready` | — |
| Proposals, Evaluations, Awards (Phase 7) | — | Proposal drafts/submit/withdraw/receipt, envelope openings, evaluator COI/scores, award workflow |
| AI Intelligence (Phase 8) | — | AI tender summary, eligibility extraction, proposal comparison jobs/review |
