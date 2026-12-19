# Tenderly Frontend Setup, Architecture & Docker Guide

**Phase:** Phase 4 — Interactive React Frontend Development  
**Stack:** React 19, TypeScript 5.9, Vite 8, React Router 7, TanStack Query 5, React Hook Form + Zod 4, Motion (`motion/react`), Lucide React, Vitest, Playwright + `@axe-core/playwright`

---

## 1. Repository & Directory Structure

```text
apps/web/
├── src/
│   ├── app/                  # AuthContext (in-memory mock session + cache clear), ErrorBoundary
│   ├── components/
│   │   ├── ui/               # Primitives (Button, TextInput, StatusBadge, etc.)
│   │   ├── feedback/         # InlineAlert, Dialog, ConfirmationDialog, Drawer, ToastRegion, FileUploader
│   │   ├── data-display/     # DataTable, FilterBar, Pagination, DocumentList, Timeline, AiEvidencePanel, WorkflowStepper
│   │   ├── navigation/       # Sidebar, Topbar, OrgSwitcher, UserMenu, Tabs, Breadcrumbs
│   │   └── motion/           # MotionTokens & TenderlyMotionProvider, PageTransition, Stagger, AiProcessingIndicator, HeroWorkflowGraphic
│   ├── features/             # Domain routes (catalog, auth, buyer, vendor, evaluation, awards, admin, ai, notifications)
│   ├── layouts/              # PublicShell & WorkspaceShell (with dev scenario selector)
│   ├── routes/               # ProtectedRoute & RoleRoute guards
│   ├── services/             # TenderlyApiClient interface + httpApiClient + mockApiClient + mockFixtures
│   ├── styles/               # tokens.css & global.css + components.css
│   ├── types/                # domain.ts aligned with Phase 2 DATABASE_DESIGN.md & API_CONTRACT.md
│   └── utilities/            # formatters.ts (Decimal currency/UTC/countdown) & permissions.ts
├── tests/
│   ├── unit/                 # core.test.ts, components.test.tsx
│   ├── integration/          # workflows.test.tsx
│   └── e2e/                  # procurement.spec.ts (Playwright + @axe-core/playwright)
├── Dockerfile                # Multi-stage node:24-alpine build + nginx:1.27-alpine runtime
├── nginx.conf                # SPA try_files + /healthz + private no-store headers on /api/
└── .env.example              # VITE_API_MODE=mock, VITE_API_BASE_URL=/api/v1
```

## 2. Environment Variables

Copy `apps/web/.env.example` to `.env` only when customizing local options (no secrets belong in browser env vars):

| Variable | Default | Description |
| --- | --- | --- |
| `VITE_API_MODE` | `mock` | `'mock'` uses `mockApiClient`; `'http'` routes requests via `httpApiClient` |
| `VITE_API_BASE_URL` | `/api/v1` | Target API base URL when running in `http` mode (Phase 5+) |

## 3. Route Inventory & Guards

All feature workspaces are lazy-loaded via `React.lazy` and `Suspense` in `src/App.tsx`:

- **Public (`PublicShell`):** `/`, `/tenders`, `/tenders/:tenderId`, `/login`, `/register`, `/access-denied`
- **Authenticated Shared (`ProtectedRoute` + `WorkspaceShell`):** `/notifications`, `/settings/sessions`
- **Buyer (`OrgTypeRoute(['BUYER'])` + `RoleRoute`):** `/buyer/dashboard`, `/buyer/tenders`, `/buyer/audit`, `/buyer/awards`, `/buyer/tenders/:id/award`; Officer-only: `/buyer/tenders/new`, `/buyer/tenders/:id/edit`, `/buyer/tenders/:id/amend`, `/buyer/clarifications`, `/buyer/tenders/:id/clarifications`
- **Vendor (`OrgTypeRoute(['VENDOR'])`):** `/vendor/dashboard`, `/vendor/vault`, `/vendor/profile`, `/vendor/proposals`, `/vendor/tenders/:tenderId/proposal`
- **Evaluation (`EVALUATOR` or `PROCUREMENT_OFFICER` inside `BUYER`):** `/evaluations`, `/evaluations/:tenderId`
- **Organization Governance (`ORG_ADMIN`):** `/org/members`
- **Platform Admin [Blind] (`PLATFORM_ADMIN`):** `/admin`, `/admin/organizations`, `/admin/telemetry`, `/admin/audit`

> **Tenant Cache Isolation:** Switching organizations via `OrgSwitcher` triggers `queryClient.clear()` in `AuthContext` before navigating to the target role home route, eliminating cross-tenant stale reads.

## 4. Development Mock Personas

Available on `/login` via one-click quick-fill buttons:

1. **Procurement Officer (Elena Vance)** — `officer@northstar.dev` (MFA `123456`). Dual-org member of *Northstar Public Transit Authority* (`PROCUREMENT_OFFICER`) and *Metro Water & Power Utility* (`ORG_ADMIN`) to verify live org switching.
2. **Org Admin Buyer (Clara Sterling)** — `org.admin@northstar.dev` (MFA `123456`). Second approver under Northstar's `DUAL_APPROVAL` mode.
3. **Evaluator (Dr. Marcus Chen)** — `evaluator@northstar.dev` (no MFA). Assigned to `TND-2026-098` with pending COI gate.
4. **Vendor — Apex CleanGrid (Priya Nair)** — `vendor@apexcleangrid.dev` (no MFA). Active v1 draft on amended `TND-2026-104` v2, closed receipt on `TND-2026-055`, awarded `SELECTED` on `TND-2026-074`.
5. **Platform Admin [Blind] (Jordan Hayes)** — `platform.admin@tenderly.dev` (MFA `123456`). Strictly isolated from private drafts, bids, S3 documents, and AI result payloads.

## 5. Docker Usage

Root `docker-compose.yml` defines only the Phase 4 `web` service on port `8080` (`nginx.conf` serves `dist/`, returns `200 ok` on `/healthz`, sets `Cache-Control: no-store` on SPA routes, and rejects unimplemented `/api/` calls with `503` + `Cache-Control: no-store, no-cache, must-revalidate, private`).

```bash
# Local production bundle
cd apps/web && npm run build

# Standalone Docker image build & run (requires running Docker daemon)
docker build -t tenderly-web:phase4 ./apps/web
docker run --rm -p 8080:80 tenderly-web:phase4

# Docker Compose
docker compose up --build web
```
