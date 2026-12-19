# Tenderly — Complete Screen Inventory & Security States

**Version:** 3.0 (Phase 3)  
**Date:** 2026-12-19  
**Stitch Project:** `projects/9413360732855173637` · [stitch-manifest.json](../../design/assets/stitch-manifest.json)  

---

## 1. Screen Inventory by Workspace

### 1.1 Public & Authentication Screens (Batches 1–2)

| Screen ID | Screen Name | Device | Stitch ID | Role Access | API Dependencies | Required States (Loading / Empty / Error / Permission) |
| :- | :--- | :-: | :--- | :--- | :--- | :--- |
| **SCR-00** | Design System & Workspace Shell | Desktop | `0d7906884a4545a994c53fdd06397e86` | Reference | — | Component states: Default, Hover, Focus, Disabled, Loading, Error |
| **SCR-01** | Public Landing Page | Desktop | `e056f0b0bb8647fc9925b08416fa3f43` | Public | `GET /tenders?limit=5` | Skeleton opportunity rows; empty open-tenders state; retry alert |
| **SCR-02** | Public Tender Catalog | Desktop / Mobile | `6524a7dbc9bf4662837cb9496893099a` / `0af2d3ebb7954d4389350efcbcfdee42` | Public, All | `GET /tenders` | Table/card skeleton; zero-match empty state with "Clear Filters"; `400` date filter error |
| **SCR-03** | Public Tender Detail | Desktop / Mobile | `4badca25e4254cc78c6ce4baaff94be4` / `af6c7af8e1344911be04b33545834837` | Public (`PUBLISHED`+) | `GET /tenders/:id`, `GET .../clarifications`, `POST /documents/:id/download-url`, `GET /ai/jobs/:id` | Draft `404` anti-enum; Amendment v2 banner; Public Award Notice tab; AI unavailable fallback |
| **SCR-04** | Authentication, Onboarding, MFA & Error States | Desktop | `00a606d5f81a408fbcbc614492d52c7d` | Public (unauthed) | `POST /auth/login`, `POST /organizations`, `POST /auth/refresh` | `401` invalid credentials; MFA 6-digit challenge; `429` throttle; Session Expired; `403` Access Denied; Pending Org Verification |

### 1.2 Buyer Workspace (Batch 3 + Mobile)

| Screen ID | Screen Name | Device | Stitch ID | Role Access | API Dependencies | Required States & Security Invariants |
| :- | :--- | :-: | :--- | :--- | :--- | :--- |
| **SCR-05** | Buyer Dashboard & Tender Management | Desktop / Mobile | `4fa2bd68e38742c88f3dafbbb44e1895` / `59ee38463cb244b5ad37c2646ff30b60` | `PROCUREMENT_OFFICER`, `ORG_ADMIN(BUYER)` | `GET /tenders?scope=org`, `GET /audit-events` | Shows **aggregate bid count only** (`4 bids sealed`) pre-opening—zero vendor names/values; full-width table container at `1440px` (*Phase 4 layout note*) |
| **SCR-06** | Create Tender Guided Wizard (8 Steps) | Desktop | `8e61c08b72664481b9a8dc101af5d17c` | `PROCUREMENT_OFFICER` | `POST /tenders`, `PATCH /tenders/:id`, `POST /documents/upload-requests`, `POST /tenders/:id/publish`, `POST /ai/jobs` | Unsaved changes guard; `SINGLE`/`TWO_ENVELOPE` selector; `100%` weight error; `DRAFT_AI` confirmation gate; `SCANNING` file blocks publish |
| **SCR-07** | Amendment (Corrigendum) Workflow | Desktop | `5b11af56f93a4cdc9bcc1de420bcb2b1` | `PROCUREMENT_OFFICER` | `GET /tenders/:id`, `POST /tenders/:id/amendments` | Side-by-side `v1 -> v2` diff; **72-hour rule** banner labeled `[BD-04 Assumption]`; `409 STALE_TENDER_VERSION`; `422 EXTENSION_REQUIRED_72H` |
| **SCR-08** | Clarifications Q&A & Audit Timeline | Desktop | `162b4642a09940348917ce6c00df7717` | `PROCUREMENT_OFFICER`, `ORG_ADMIN(BUYER)` | `GET/POST .../clarifications*`, `GET /audit-events` | Anonymized `Vendor Query #N`; public visibility warning; clarification cutoff locked state; CSV/JSON export; zero private bid content |

### 1.3 Vendor Workspace (Batch 4)

| Screen ID | Screen Name | Device | Stitch ID | Role Access | API Dependencies | Required States & Security Invariants |
| :- | :--- | :-: | :--- | :--- | :--- | :--- |
| **SCR-09** | Vendor Dashboard & Compliance Document Vault | Desktop | `7d557a07171a453e8d38e8868e46b82a` | `VENDOR`, `ORG_ADMIN(VENDOR)` | `GET /tenders`, `GET .../proposals/mine`, `GET /vendors/profile`, `POST /documents/*` | Vault explicitly renders `PENDING_UPLOAD`, `UPLOADED`, `SCANNING`, `AVAILABLE`, `QUARANTINED`, `REJECTED` + Retry; `25 MB` max (`pdf,docx,xlsx,csv`); blocks un-available files |
| **SCR-10** | Vendor Proposal Workspace (Two-Envelope) & Profile | Desktop | `cfbd9899cf1747b1ae31280c478f200f` | `VENDOR`, `ORG_ADMIN(VENDOR)` | `GET/PUT /vendors/profile`, `POST/PUT /tenders/:id/proposals*`, `POST /documents/*` | Cover 1 (`Technical`) & Cover 2 (`Financial`) visually separated (`COMBINED` for `SINGLE`); Tender `v2` acknowledgement checkbox; upload progress; `409 DEADLINE_PASSED` |
| **SCR-11** | Submission Confirmation, Receipt & Withdrawal | Desktop / Mobile | `618a49f3613348fda54cd463d6cfd615` / `2e59ca3c926d4783bdb3f15569cbf3a8` | `VENDOR`, `ORG_ADMIN(VENDOR)` | `POST .../submit`, `POST .../withdraw`, `GET .../receipt` | `Idempotency-Key` submit lock; `SubmissionReceipt` (`receiptCode`, UTC, SHA-256); own-proposal read before opening; pre-cutoff Withdraw & Resubmit vs `Deadline Passed` lock |

### 1.4 Evaluator, Awards & Administration Workspaces (Batches 5–6)

| Screen ID | Screen Name | Device | Stitch ID | Role Access | API Dependencies | Required States & Security Invariants |
| :- | :--- | :-: | :--- | :--- | :--- | :--- |
| **SCR-12** | Evaluation Queue & COI Gate | Desktop | `dea89c0e416d41a68c086efb27aa9fb3` | `EVALUATOR`, `PROCUREMENT_OFFICER` | `GET /tenders?scope=org`, `POST .../coi-declaration` | States: `COI_REQUIRED`, `COI_CLEARED`, `RECUSED` (`403` permanent lock); blocks proposals until `NO_CONFLICT` submitted |
| **SCR-13** | Technical Scoring (Cover 1 / Combined) | Desktop | `f5d210780ef14b6a880d67d98cde28ce` | `EVALUATOR` (`COI_CLEARED`) | `PUT .../proposals/:pid/scores`, `POST /documents/:id/download-url` | Cover 2 locked banner in `TWO_ENVELOPE`; peer scores hidden until own evaluation submitted; `OPENED_COMBINED` view for `SINGLE` mode |
| **SCR-14** | Technical Qualification & Cover 2 Financial Eval | Desktop | `f256e27739f74162aa97c1d803186b3a` | `PROCUREMENT_OFFICER`, `EVALUATOR` (`COI_CLEARED`) | `POST .../envelopes/open-combined`, `POST .../open-technical`, `POST .../qualify-technical`, `POST .../open-financial` | Excludes `RECUSED` evaluators from score completeness; Cover 2 unlocked ONLY for `TECH_QUALIFIED`; disqualified bids remain sealed |
| **SCR-15** | Side-by-Side Proposal Comparison Matrix | Desktop | `91937219a00a46a8af79d3ffc23d75ea` | `PROCUREMENT_OFFICER`, `EVALUATOR` (`COI_CLEARED`) | `GET /tenders/:id/comparison` | Supports `L1` & `QCBS` (`S_T`, `S_F` exact `Decimal`, no invented scores); AI evidence chips + `[MISSING EVIDENCE]`; Cover 2 hidden until `OPENED_FINANCIAL` |
| **SCR-16** | Award Management & Approval Workflow | Desktop / Mobile | `211ecc09a53946778a1730e77f744d5a` / `59ee38463cb244b5ad37c2646ff30b60` | `PROCUREMENT_OFFICER`, `ORG_ADMIN(BUYER)` | `POST .../awards`, `POST .../approve`, `POST .../publish`, `POST .../revoke` | Supports `SINGLE_OFFICER` & `DUAL_APPROVAL` (`403 SELF_APPROVAL_FORBIDDEN`); mandatory override rationale (`>=30` chars); AI cannot approve/publish; Public Award Notice preview |
| **SCR-17** | Organization Administrator Workspace | Desktop | `a7b50bd7d7a946ad8f24c3f0c9bc983b` | `ORG_ADMIN` | `PATCH /organizations/:id/settings`, `POST/PATCH/DELETE .../memberships*`, `GET /audit-events` | `awardApprovalMode` toggle, `amendmentExtensionHours`, member invite/role/session revoke, `409 LAST_ADMIN_REMOVAL`, org audit history |
| **SCR-18** | Platform Administrator Governance Console | Desktop | `e56df6d475f44d38b097d0853b2f4ba6` | `PLATFORM_ADMIN` | `GET /organizations`, `PATCH /organizations/:id/status`, `GET /admin/ai-telemetry`, `GET /health/ready`, `GET /audit-events` | **Platform Admin Blindness:** Zero links/APIs for tender drafts, proposals, private files, or AI content; metadata-only telemetry |

### 1.5 AI Document Intelligence Screens (Batch 7)

| Screen ID | Screen Name | Device | Stitch ID | Role Access | API Dependencies | Required States & Security Invariants |
| :- | :--- | :-: | :--- | :--- | :--- | :--- |
| **SCR-19** | AI Tender Summarization & Eligibility Extraction | Desktop | `b71b10b9b7884663bdb0c88f1a56d32b` | Officer/Evaluator/Vendor (Summary `PUBLISHED`+); Officer (Eligibility) | `POST /ai/jobs`, `GET /ai/jobs/:id`, `PATCH /ai/jobs/:id/review` | Timestamp, model (`gpt-4o-*`), page/version/section evidence chips, ambiguity flags, `DRAFT_AI` Accept/Edit/Dismiss review gate |
| **SCR-20** | AI Proposal Comparison & Job Lifecycle States | Desktop | `3921a31fffd84310ab373c6a8cf45181` | `PROCUREMENT_OFFICER`, `EVALUATOR` (`COI_CLEARED`) | `POST /ai/jobs`, `GET /ai/jobs/:id`, `PATCH /ai/jobs/:id/review` | Strict gate (`EVALUATION` + Bid Opening + COI + Cover 2 excluded pre-unlock); 5 job states (`QUEUED`, `PROCESSING`, `NEEDS_REVIEW`, `COMPLETED`, `FAILED` + authorized Retry); `[MISSING EVIDENCE]` & human review |

---

## 2. Security & Permission UI States (14 Mandatory States)

> **Server-Side Filtering Invariant:** Restricted data is **never** sent in API payloads or hidden via CSS (`display: none`). Backend APIs omit or reject unauthorized fields (`403`/`404`), and the UI renders explicit state cards/banners from deterministic error codes or state enums.

| # | UI State | Trigger / API Signal | UI Presentation & User Recovery |
| :- | :--- | :--- | :--- |
| 1 | **Unauthorized access (`401`)** | Unauthenticated visit to protected route | Redirect to `/login?returnTo=...` with informative inline banner |
| 2 | **Forbidden action (`403`)** | Role mismatch, cross-tenant, or `PLATFORM_ADMIN_BLINDNESS` | Full-page or inline `403 Access Denied` card explaining required role/scope + "Switch Organization" / "Go Home" |
| 3 | **Session expiry** | Refresh token expired/revoked (`401 SESSION_REVOKED`) | Modal/banner warning *"Your session has expired. Sign in again to continue."* preserving unsaved draft hint where safe |
| 4 | **Organization switch** | User selects org in Topbar Switcher | Clears TanStack Query cache (`queryClient.clear()`), displays brief switching skeleton, navigates to target role home |
| 5 | **Locked envelope (`Cover 2`)** | `seal_state == SEALED` or `403 ENVELOPE_LOCKED` | Explicit Lock banner *"Cover 2 Financial Envelope Locked until Technical Qualification"* (no hidden price inputs in DOM) |
| 6 | **Technical qualification pending** | `EvaluationResult.techStatus == PENDING` | Action `"Open Cover 2"` disabled with helper *"Requires all active non-recused evaluators' scores and Qualification Lock"* |
| 7 | **Financial opening pending** | `TECH_QUALIFIED` recorded, `open-financial` not yet executed | Buyer banner *"Technical qualification complete — Confirm Financial Envelope Opening to view Cover 2"* |
| 8 | **COI declaration required** | `EvaluatorAssignment.status == ASSIGNED` or `403 COI_REQUIRED` | Blocks proposal view; renders mandatory COI Declaration Gate form (`NO_CONFLICT` vs `DECLARED_CONFLICT`) |
| 9 | **Document scanning pending** | `StoredFile.status IN ('PENDING_UPLOAD','UPLOADED','SCANNING')` | Determinate progress/spinner badge; disables Tender Publish and Proposal Submit until `AVAILABLE` |
| 10 | **Document rejected / quarantined** | `StoredFile.status IN ('QUARANTINED','REJECTED')` | Red badge + reason (*Malware detected / Disallowed MIME / >25 MB*); blocks attachment; offers Retry for `REJECTED` |
| 11 | **Deadline passed** | `clock_timestamp() >= submissionDeadline` or `409 DEADLINE_PASSED` | Countdown shows `00:00:00 Closed`; Submit/Withdraw buttons disabled; late API error displays UTC cutoff timestamp |
| 12 | **Tender cancelled** | `Tender.status == CANCELLED` | Red/neutral banner displaying Officer's `cancellationReason`; proposals locked read-only as `Unsuccessful` |
| 13 | **Tender amended** | `Tender.currentVersion > 1` | Amber notice showing version diff summary & any 72-hour deadline extension |
| 14 | **Proposal version outdated** | `acknowledgedTenderVersion < tender.currentVersion` (`409 TENDER_VERSION_CHANGED`) | Blocking amber banner inside Proposal Workspace requiring vendor review & explicit v2 re-acknowledgement before submit |
