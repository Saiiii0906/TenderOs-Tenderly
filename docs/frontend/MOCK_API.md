# Typed Mock API Adapter & Phase 5 Cutover Architecture

## 1. Service Contract (`src/services/api/tenderlyApi.ts`)

All frontend components call `apiClient` exported by `src/services/apiClient.ts`, programmed strictly against the `TenderlyApiClient` TypeScript interface aligned with `docs/architecture/API_CONTRACT.md` (`/api/v1` endpoints).

```ts
export const apiClient: TenderlyApiClient = API_MODE === 'http' ? httpApiClient : mockApiClient;
```

## 2. Development Mock Adapter (`src/services/mock/mockApiClient.ts`)

- Backed by deterministic synthetic fixtures (`mockFixtures.ts`) seeded cleanly on load and resettable via `resetMockStore()` for isolated Vitest/Playwright runs.
- Enforces simulated server invariants before returning responses:
  - **Platform Admin Blindness:** Rejects private tender/proposal/file/AI-content calls from `PLATFORM_ADMIN` with `403 PLATFORM_ADMIN_BLINDNESS`.
  - **Sealed Envelopes:** Masks `COVER_2_FINANCIAL` amounts & file IDs unless `sealState === 'OPENED_FINANCIAL'` (or requesting user is the owning vendor).
  - **COI Gate:** Blocks evaluator proposal comparison/scoring until `NO_CONFLICT` declaration is recorded.
  - **Idempotency Keys:** Deduplicates `submitProposal` and `requestAiJob` requests on repeated clicks.
  - **72-Hour Amendment Check & Server Clocks:** Validates submission cutoffs and substantive amendment extensions against simulated authoritative UTC timestamps.
  - **Malware Scan State Machine:** Advances uploaded files `PENDING_UPLOAD -> UPLOADED -> SCANNING -> AVAILABLE` (or `QUARANTINED`/`REJECTED` on test trigger filenames).

## 3. Development Scenario Testing Controls

The top development bar exposes a live **API Scenario** selector (`SUCCESS`, `SLOW_RESPONSE`, `VALIDATION_ERROR`, `UNAUTHORIZED`, `FORBIDDEN`, `CONFLICT`, `RATE_LIMITED`, `SERVER_ERROR`, `NETWORK_ERROR`) so every error alert, retry flow, and session-expiry banner can be inspected interactively.

## 4. Switching to Phase 5 Real Backend (`httpApiClient.ts`)

When the NestJS `/api/v1` API is available:
1. Configure `VITE_API_MODE=http` and `VITE_API_BASE_URL=/api/v1` (with Vite dev proxy or nginx reverse proxy to NestJS).
2. `httpApiClient.ts` already issues typed `fetch` requests with `credentials: 'include'`, JSON `Content-Type`, and normalized `ApiClientError` parsing (`statusCode`, `errorCode`, `requestId`, `details`).
3. Ensure backend endpoints match `API_CONTRACT.md` paths (e.g., `/tenders`, `/tenders/:id/proposals`, `/tenders/:id/evaluation`, `/tenders/:id/awards`, `/ai/jobs`, `/audit-events`).
