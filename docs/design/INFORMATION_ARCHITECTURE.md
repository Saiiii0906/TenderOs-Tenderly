# Tenderly — Information Architecture & Navigation

**Version:** 3.0 (Phase 3)  
**Date:** 2026-12-19  
**Aligned With:** [FRONTEND_ARCHITECTURE.md](../architecture/FRONTEND_ARCHITECTURE.md) · [API_CONTRACT.md](../architecture/API_CONTRACT.md) · [SECURITY_ARCHITECTURE.md](../architecture/SECURITY_ARCHITECTURE.md)  

---

## 1. Navigation Architecture by Surface & Role

### 1.1 Public Navigation (Unauthenticated & Pre-Workspace)
- **Top Header (`#FFFFFF`):** Tenderly Logo (`/`), **Browse Tenders** (`/tenders`), **How It Works** (`/#workflow`), **For Buyers** (`/#buyers`), **For Vendors** (`/#vendors`), **Sign In** (`/login`), **Register Organization** (`/register`).
- **Rule:** Never renders workspace sidebars, draft tenders, or internal organization metrics.

### 1.2 Authenticated Shared Workspace Shell
- **Persistent Left Sidebar (`256px`, `#0F172A`):** Tenderly wordmark + active workspace subtitle, role-filtered navigation items, and compliance footer badge (*ISO-27001 Sealed Vault* or *Blindness Enforced* for Platform Admin).
- **Sticky Top Bar (`64px`, `#FFFFFF`):**
  - **Organization Switcher:** Displays active org name & role; switching triggers `POST /api/v1/auth/refresh { activeOrgId }`, wipes TanStack Query cache, and navigates to the new role's home route.
  - **Breadcrumbs & Page Title:** Dynamic hierarchy (`Tenders / TND-2026-104 / Issue Amendment`).
  - **Contextual Actions:** Role-gated primary CTA (e.g., `+ Create Tender` for Procurement Officer).
  - **Notifications Bell:** Unread count badge opening Notifications drawer/page (`/notifications`).
  - **User Menu:** Profile, Active Sessions (`/settings/sessions`), Sign Out.

### 1.3 Role-Specific Sidebar Navigation (5 Core Roles)

| Role | Visible Sidebar Items | Explicitly Excluded / Hidden |
| :--- | :--- | :--- |
| **Platform Administrator** | `Platform Overview` (`/admin`), `Org Verification` (`/admin/organizations`), `System Health` (`/admin/health`), `AI Telemetry` (`/admin/telemetry`), `Security Audit` (`/admin/audit`), `Notifications` | **Zero** links to Tenders, Tender Drafts, Proposals, Evaluations, Awards, or File/AI Contents (**Platform Admin Blindness**) |
| **Organization Administrator (Buyer)** | `Dashboard` (`/buyer/dashboard`), `Tenders` (`/buyer/tenders`), `Awards` (`/buyer/awards`), `Members & Policy` (`/org/members`), `Audit Trail` (`/buyer/audit`), `Notifications` | Cannot access un-opened vendor bids or evaluator score forms unless also assigned `Procurement Officer` |
| **Organization Administrator (Vendor)** | `Dashboard` (`/vendor/dashboard`), `Browse Tenders` (`/tenders`), `My Proposals` (`/vendor/proposals`), `Compliance Vault` (`/vendor/vault`), `Vendor Profile` (`/vendor/profile`), `Members` (`/org/members`), `Notifications` | Buyer workspace, Evaluations, Platform Admin |
| **Procurement Officer (Buyer)** | `Dashboard` (`/buyer/dashboard`), `Tenders` (`/buyer/tenders`), `Clarifications` (`/buyer/clarifications`), `Evaluations` (`/evaluations`), `Awards` (`/buyer/awards`), `Audit Trail` (`/buyer/audit`), `Notifications` | Platform Admin, Vendor Proposal authoring |
| **Evaluator (Buyer)** | `Evaluation Queue` (`/evaluations`), `Notifications` (`/notifications`) | Tender creation/amendment, Org Admin member management, Platform Admin, unassigned tenders |
| **Vendor (Supplier)** | `Dashboard` (`/vendor/dashboard`), `Browse Tenders` (`/tenders`), `My Proposals` (`/vendor/proposals`), `Compliance Vault` (`/vendor/vault`), `Vendor Profile` (`/vendor/profile`), `Notifications` | Buyer workspace, Evaluation scoring, competing bids, Platform Admin |

> **Server-Side Security Rule:** Navigation filtering is strictly UX convenience. Unauthorized routes return `403` / `404` from NestJS and never ship restricted payloads to the browser.

---

## 2. Complete Route Inventory (Aligned with `FRONTEND_ARCHITECTURE.md`)

| Route Path | Page Name | Allowed Roles | Required Permissions / Gates | Parent Nav | Main Actions | Required API Endpoints | Loading / Error States |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `/` | Public Landing Page | Public | None (`@Public`) | Public Header | Browse tenders, Sign in, Register org | `GET /tenders?limit=5` | Skeleton table; retry banner |
| `/tenders` | Public Tender Catalog | Public, All | None (`@Public`) | Browse Tenders | Search, filter, sort, paginate | `GET /tenders` | Table skeleton; empty filter state |
| `/tenders/:tenderId` | Public Tender Detail | Public, All | `PUBLISHED`+ (`DRAFT` for owning Buyer only) | Browse Tenders | View scope/docs/Q&A/amendments, AI summary, Apply | `GET /tenders/:id`, `GET /tenders/:id/clarifications`, `POST /documents/:id/download-url`, `GET /ai/jobs/:id` | 404 anti-enum for drafts; AI fallback banner |
| `/login`, `/register`, `/forgot-password` | Authentication & Org Onboarding | Public (unauthed) | None (`@Public`) | Public Header | Sign in, TOTP MFA, register Buyer/Vendor org | `POST /auth/login`, `POST /organizations`, `POST /auth/refresh` | Inline `401`/`403`/`429` alerts; Session Expired state |
| `/access-denied` | Forbidden / Access Denied | Authenticated | — | — | Switch org, return home | — | Explicit `403` explanation |
| `/notifications` | Notification Center | All Authenticated | Own notifications | Notifications | Filter unread, mark read, follow deep link | `GET /notifications`, `PATCH /notifications/:id/read` | Empty inbox; retry |
| `/settings/sessions` | Active Sessions & MFA | All Authenticated | Own sessions | User Menu | Revoke session, view active orgs | `GET /auth/me`, `GET /auth/sessions`, `DELETE /auth/sessions/:id` | Loading list; revoke confirm |
| `/buyer/dashboard` | Buyer Dashboard | `PROCUREMENT_OFFICER`, `ORG_ADMIN(BUYER)` | Active Buyer Org | Dashboard | View KPIs, deadlines `<72h`, create tender | `GET /tenders?scope=org`, `GET /audit-events` | Skeleton cards; empty draft state |
| `/buyer/tenders` | Buyer Tender List | `PROCUREMENT_OFFICER`, `ORG_ADMIN(BUYER)` | Active Buyer Org | Tenders | Filter by status, open draft/amend/cancel | `GET /tenders?scope=org` | Table skeleton; empty search |
| `/buyer/tenders/new`, `/buyer/tenders/:id/edit` | Create / Edit Tender Wizard | `PROCUREMENT_OFFICER` | Owning Buyer Org + `DRAFT` | Tenders | 8-step wizard, AI eligibility extract, save draft, publish | `POST /tenders`, `PATCH /tenders/:id`, `POST /documents/upload-requests`, `POST /tenders/:id/publish`, `POST /ai/jobs` | Unsaved changes guard; 100% weight error; scan wait |
| `/buyer/tenders/:id/amend` | Issue Amendment (v2+) | `PROCUREMENT_OFFICER` | Owning Buyer Org + `PUBLISHED` | Tenders | Create substantive/deadline amendment (72h check) | `GET /tenders/:id`, `POST /tenders/:id/amendments` | `409 STALE_TENDER_VERSION`; `422 EXTENSION_REQUIRED_72H` |
| `/buyer/clarifications` | Clarifications Overview Queue | `PROCUREMENT_OFFICER` | Owning Buyer Org | Clarifications | View pending queries across org tenders, jump to tender Q&A | `GET /tenders?scope=org&status=PUBLISHED` | Empty pending queue |
| `/buyer/tenders/:id/clarifications` | Tender Clarifications Q&A | `PROCUREMENT_OFFICER` | Owning Buyer Org | Clarifications | Review vendor queries, draft & publish public Q&A | `GET /tenders/:id/clarifications`, `POST /tenders/:id/clarifications/:qid/answer` | Cutoff locked state |
| `/buyer/audit` | Buyer Audit Timeline | `PROCUREMENT_OFFICER`, `ORG_ADMIN(BUYER)` | Own Buyer Org | Audit Trail | Filter events, export JSON/CSV | `GET /audit-events` | Skeleton timeline; `403` cross-tenant |
| `/vendor/dashboard` | Vendor Dashboard | `VENDOR`, `ORG_ADMIN(VENDOR)` | Active Vendor Org | Dashboard | Track drafts/submitted, deadlines, vault status | `GET /tenders`, `GET /tenders/:id/proposals/mine`, `GET /vendors/profile` | Empty state CTA |
| `/vendor/profile`, `/vendor/vault` | Vendor Profile & Compliance Vault | `VENDOR`, `ORG_ADMIN(VENDOR)` | Own Vendor Org | Profile / Vault | Edit categories, upload & scan compliance docs | `GET/PUT /vendors/profile`, `POST /documents/upload-requests`, `POST /documents/:id/confirm`, `GET /documents/:id/status` | `SCANNING`/`QUARANTINED`/`REJECTED` states |
| `/vendor/proposals`, `/vendor/tenders/:id/proposal` | Proposal Workspace & Receipt | `VENDOR`, `ORG_ADMIN(VENDOR)` | Own Vendor Org (editing/submit/withdraw require `PUBLISHED` & `clock_timestamp() < deadline`; receipt & own read-only proposal require ownership only across `EVALUATION`/`AWARDED`/`CANCELLED`) | My Proposals | Edit Cover 1/2, ack v2, submit (`Idempotency-Key`), view own proposal & receipt, withdraw | `POST/PUT /tenders/:id/proposals*`, `POST .../submit`, `POST .../withdraw`, `GET .../receipt` | `409 DEADLINE_PASSED`, `409 TENDER_VERSION_CHANGED`, locked closed banner |
| `/evaluations` | Evaluation Queue | `EVALUATOR`, `PROCUREMENT_OFFICER` | Active Buyer Org + Assignment | Evaluation Queue | View assigned tenders, COI status, resume scoring | `GET /tenders?scope=org` (assigned) | Empty queue; `COI_REQUIRED` badge |
| `/evaluations/:tenderId` | COI Gate, Scoring, Tech Qual & Comparison | `EVALUATOR`, `PROCUREMENT_OFFICER` | Assignment required to enter COI Gate (`COI_REQUIRED`); `COI_CLEARED` + `EVALUATION` required for protected proposal, scoring & comparison views | Evaluation Queue | Declare COI, score Cover 1, qualify tech, unlock Cover 2, L1/QCBS matrix, AI comparison | `POST .../coi-declaration`, `POST .../envelopes/open-*`, `POST .../qualify-technical`, `PUT .../scores`, `GET .../comparison`, `POST /ai/jobs` | `403 COI_REQUIRED`, `403 COI_CONFLICT_LOCKED`, `403 ENVELOPE_LOCKED`, AI `FAILED` fallback |
| `/buyer/tenders/:id/award`, `/buyer/awards` | Award Management & Approval | `PROCUREMENT_OFFICER`, `ORG_ADMIN(BUYER)` | Own Buyer Org + `EVALUATION`/`AWARDED` | Awards | Recommend, justify override, approve (`SINGLE`/`DUAL`), publish, revoke | `POST .../awards`, `POST .../approve`, `POST .../publish`, `POST .../revoke` | `403 SELF_APPROVAL_FORBIDDEN`, `422 OVERRIDE_JUSTIFICATION_REQUIRED` |
| `/org/members` | Org Governance & Members | `ORG_ADMIN` | Own Org (`BUYER`/`VENDOR`) | Org Settings | Set `awardApprovalMode`, `amendmentExtensionHours`, invite/role/revoke | `PATCH /organizations/:id/settings`, `POST/PATCH/DELETE /organizations/:id/memberships*` | `409 LAST_ADMIN_REMOVAL`, `403 ROLE_TYPE_MISMATCH` |
| `/admin`, `/admin/organizations`, `/admin/telemetry`, `/admin/health`, `/admin/audit` | Platform Admin Governance Console | `PLATFORM_ADMIN` | Global Platform Admin (**Blindness enforced**) | Platform Overview | Approve/suspend orgs, view health & AI cost telemetry, platform audit | `GET /organizations`, `PATCH /organizations/:id/status`, `GET /admin/ai-telemetry`, `GET /audit-events`, `GET /health/ready` | Zero bid/draft endpoints; explicit Blindness banner |
