# Tenderly — React Frontend Architecture

**Version:** 2.0 (Phase 2 — Frontend Structure, State, Routing & Phase 3 Stitch Prep)  
**Date:** 2026-12-19  
**Source of Truth:** [PRD.md](../PRD.md) · [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) · [API_CONTRACT.md](API_CONTRACT.md)  

---

## 1. Directory & Module Structure (`apps/web/src/`)

```text
apps/web/src/
├── app/            # App bootstrap, providers (QueryClient, AuthProvider, Theme), global error boundary
├── routes/         # Route definitions, ProtectedRoute, RoleRoute, public vs workspace route trees
├── layouts/        # PublicShell, WorkspaceShell (deep navy sidebar/top bar), AuthLayout
├── components/     # Shared accessible UI primitives (Button, Badge, DataTable, Dialog, FileUploader, Toast)
├── features/       # Domain feature slices (UI, feature hooks, feature schemas)
│   ├── auth/       # Login, Register Org, MFA prompt, Session manager
│   ├── catalog/    # Public tender discovery, filters, tender detail, Q&A, public Award Notice
│   ├── buyer/      # Buyer dashboard, guided tender editor, amendments, clarifications, audit viewer
│   ├── vendor/     # Vendor profile, Compliance Vault, proposal Cover 1/2 workspace, submit/withdraw, receipts
│   ├── evaluation/ # Assigned queue, COI gate modal, Cover 1/2 scoring, comparative matrix, award flow
│   ├── admin/      # Platform Admin org verification queue & system/AI cost telemetry (no bid access)
│   └── ai/         # AI Tender Summary card, Eligibility Review checklist, Comparison evidence drawer
├── services/       # Typed REST API client (/api/v1), S3 direct presigned PUT upload helper, DTO mappers
├── hooks/          # Shared hooks (useAuth, usePermissions, useServerCountdown, useDebounce)
├── types/          # Shared TypeScript interfaces matching OpenAPI v1 contracts
├── styles/         # CSS custom properties (navy/teal design tokens), typography, focus-ring utilities
└── utilities/      # UTC/local timezone formatting, Decimal-safe display formatters, error-code mapping
```

---

## 2. Feature Modules & Routing Map

| Route Pattern | Feature Module | Access Guard | Key Capabilities |
| :--- | :--- | :--- | :--- |
| `/`, `/tenders`, `/tenders/:id` | `catalog` | Public (`@Public`) | Keyword/category/status search, tender details, public Q&A, AI summary (if published), Award Notice |
| `/login`, `/register` | `auth` | Public (redirects if authed) | Sign in, Buyer/Vendor org registration, TOTP MFA verification |
| `/buyer/dashboard`, `/buyer/tenders/new`, `/buyer/tenders/:id/edit` | `buyer` | `PROCUREMENT_OFFICER` / `ORG_ADMIN(BUYER)` | Draft editor, rubric 100% check, AI eligibility review, publish, amend (72h check), cancel, audit |
| `/vendor/profile`, `/vendor/proposals`, `/vendor/tenders/:id/proposal` | `vendor` | `VENDOR` / `ORG_ADMIN(VENDOR)` | Reusable vault, Cover 1 & Cover 2 upload progress, version acknowledgement, atomic submit/withdraw, receipt |
| `/evaluations`, `/evaluations/:tenderId` | `evaluation` | `EVALUATOR` / `PROCUREMENT_OFFICER` | COI declaration gate, Cover 1 eligibility & scoring, Cover 2 unlock view, side-by-side matrix, award flow |
| `/admin/organizations`, `/admin/telemetry`, `/org/members` | `admin` | `PLATFORM_ADMIN` / `ORG_ADMIN` | Org approval queue, member invites/roles, AI cost/queue telemetry (**zero bid/draft routes**) |
| `/notifications`, `/settings/sessions` | `auth` / shared | Authenticated | In-app notifications, active session revocation, org switcher |

---

## 3. Core Cross-Cutting Architecture

1. **Protected Routes & Permission-Aware Navigation (UX Only):**
   - `ProtectedRoute` checks authenticated user state; `RoleRoute` hides unauthorized routes and shows clear `403` permission states.
   - Sidebar navigation dynamically filters links by `activeOrg.orgType` and `activeRole`.
   - **Security Invariant:** Frontend role/state checks are strictly UX affordances—every authorization decision, sealed-bid boundary, and deadline check is enforced authoritatively by NestJS.

2. **Organization Switching:**
   - Users belonging to multiple organizations switch context via `POST /api/v1/auth/refresh { activeOrgId }`, which updates the active token claim, clears TanStack Query cache (`queryClient.clear()`), and redirects to the role-appropriate dashboard so zero stale tenant data remains in memory.

3. **Typed API Client & Server State:**
   - Centralized `apiClient` injects `Authorization: Bearer <token>`, `X-Request-Id` UUID per call, and handles automatic `401` single-flight refresh retry before redirecting to `/login`.
   - **TanStack Query** manages server state, pagination caching, upload/AI job status polling (`refetchInterval` across all nonterminal upload states `PENDING_UPLOAD`/`UPLOADED`/`SCANNING` until terminal `AVAILABLE`/`QUARANTINED`/`REJECTED`, and across all nonterminal AI job states `QUEUED`/`PROCESSING` until terminal `NEEDS_REVIEW`/`COMPLETED`/`FAILED`), and deterministic invalidation on mutations.

4. **Form Validation & Money Precision:**
   - **React Hook Form + Zod** mirrors backend DTO constraints (e.g., `100%` weight validation, `clarification < submission <= opening`, `reason.length >= 20`, 72h amendment extension enforcement).
   - Monetary values and scores are handled as **Decimal strings** (`"125000.50"`) in form state and DTOs—never converted to IEEE-754 floats for math.

5. **Deadlines, Error Boundaries, Loading & Empty States:**
   - `useServerCountdown` syncs periodic server `Date` headers / tender timestamps to render accurate remaining-time badges and disables submit/withdraw buttons smoothly at cutoff while still handling `409 DEADLINE_PASSED` gracefully.
   - Route-level React `ErrorBoundary` catches render failures; API error mapper renders actionable inline alerts for `403` (`COI_REQUIRED`, `ENVELOPE_LOCKED`), `409` (`TENDER_VERSION_CHANGED`), and `422` errors.
   - Every list, table, upload, and AI drawer defines explicit **Loading (skeleton)**, **Empty**, **Error**, **Permission Denied**, and **Deadline Passed** states.

6. **Design Tokens & Accessibility (WCAG 2.2 AA — Phase 3 Ready):**
   - CSS variables define the **deep navy navigation (`#0F172A` / `#1E293B`)**, **teal primary actions (`#0D9488` / `#0F766E`)**, **off-white surfaces (`#F8FAFC`)**, semantic status badges, and high-contrast focus rings (`:focus-visible`).
   - All dialogs trap focus, tables support keyboard navigation, form errors bind via `aria-describedby`, and live status updates (upload scan / AI job progress) announce via `aria-live="polite"`.
   - No UI screens are implemented in Phase 2; this architecture directly structures Phase 3 **Stitch MCP** screen design and `docs/ux.md` handoff.
