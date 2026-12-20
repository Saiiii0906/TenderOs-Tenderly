# Phase 5 Frontend-Backend HTTP Integration

Frontend adapter: [httpApiClient.ts](../../apps/web/src/services/api/httpApiClient.ts), [tenderlyApi.ts](../../apps/web/src/services/api/tenderlyApi.ts), [apiClient.ts](../../apps/web/src/services/apiClient.ts), [AuthContext.tsx](../../apps/web/src/app/AuthContext.tsx).

## Mode Selection & No-Fallback Rule

- `VITE_API_MODE=http` selects `createHttpApiClient(VITE_API_BASE_URL || '/api/v1')`.
- `VITE_API_MODE=mock` (or unset during local standalone frontend unit/mock-E2E work) selects `mockApiClient`.
- **Zero Silent Mock Fallback:** Real HTTP errors (`401`, `403`, `404`, `409`, `422`, `429`, `500`), explicit `501 PHASE_NOT_IMPLEMENTED` boundary errors, and `TypeError` network failures are propagated as `ApiClientError` directly to TanStack Query and React views.

## Cookie Auth, CSRF & Session Restoration

1. **HttpOnly Cookies:** `httpApiClient.ts` sends `credentials: 'include'` on all API requests so `tenderly_access` and `tenderly_refresh` never touch `localStorage`.
2. **CSRF Header:** For `POST`, `PUT`, `PATCH`, and `DELETE`, `httpApiClient.ts` reads the non-HttpOnly `tenderly_csrf` cookie and attaches `X-CSRF-Token`.
3. **Reload Restoration:** On boot, `AuthProvider` (`AuthContext.tsx`) calls `apiClient.getMe()` while `isRestoringSession` is true; `ProtectedRoute` waits for restoration to complete before evaluating redirects to `/login`. An internal `authEpochRef` guards against stale async responses across fast logouts or org switches.
4. **Organization Switching:** `switchOrganization(membershipId)` calls `POST /api/v1/auth/refresh` with `{ organizationId }`, clears the entire TanStack Query cache (`queryClient.clear()`), and forces `<Outlet key={activeMembership?.id} />` remount in `WorkspaceShell.tsx`.
5. **Cross-Role Return URL Protection:** After sign-in (`AuthPages.tsx`), `?returnTo=...` is honored only when it matches the signed-in membership's role/org scope (preventing post-logout flashes into `/access-denied`).

## Endpoint Coverage Matrix

| Domain | Phase 5 Live Endpoints (`/api/v1`) | Phase 6–8 Explicit Boundary (`501 PHASE_NOT_IMPLEMENTED`) |
| --- | --- | --- |
| Auth & Sessions | `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/me`, `/auth/sessions`, `/auth/sessions/:id`, `/auth/mfa/*`, `/auth/password-reset/*` | — |
| Organizations | `/organizations`, `/organizations/:id`, `/organizations/:id/status`, `/organizations/:id/settings`, `/organizations/:id/memberships*` | — |
| Users & Vendors | `/users/me`, `/vendors/me` | — |
| Documents | `/documents/upload-requests`, `/documents/:id/confirm`, `/documents`, `/documents/:id/status`, `/documents/:id/download-url` | Phase 6 AV worker promotion to `AVAILABLE` |
| Audit, Notifs, Health, Telemetry | `/audit-events*`, `/notifications*`, `/admin/ai-telemetry`, `/health/live`, `/health/ready` | — |
| Tenders / Clarifications / Proposals / Eval / Awards / AI Content | — | Tender drafts/publish/amendments, clarifications, proposals, envelopes, COI/evaluations, awards, AI summary/extraction/comparison jobs |

In `http` mode, pages waiting on Phase 6–8 endpoints (such as `BuyerDashboardPage`) surface explicit `InlineAlert` notices rather than fabricated data.
