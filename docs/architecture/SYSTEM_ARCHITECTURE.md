# Tenderly — System Architecture

**Version:** 2.0 (Phase 2 — System, Backend, Workflow, Storage & Infrastructure Architecture)  
**Date:** 2026-12-19  
**Source of Truth:** [PRD.md](../PRD.md) · [ROADMAP.md](../ROADMAP.md)  
**Baseline Commit:** `f88ff6c8030ed3d90f8be306d620fba4560ea5c5`  

---

## 1. Phase 1 Alignment & Resolved Design Nuances

This architecture preserves all Phase 1 business rules from [PRD.md](../PRD.md) without silently altering approved requirements:
- **Five Roles & Separation of Duties:** `Platform Administrator`, `Organization Administrator`, `Procurement Officer`, `Evaluator`, `Vendor`, including strict **Platform Admin Blindness** to private tender drafts and proposal contents.
- **Multi-Tenant Organization Model:** Strict `organization_id` isolation across Buyer and Vendor tenants, with explicit membership and role scoping.
- **Lifecycles:** Tender (`Draft` → `Published` → `Submission Closed` → `Evaluation` → `Awarded` / `Cancelled`), Proposal (`Draft` → `Submitted` → `Withdrawn` / `Under Evaluation` → `Selected` | `Unsuccessful`), and Award (`Recommended` → `Approved` → `Published` / `Revoked`).
- **Bidding & Evaluation Modes:** Single-Envelope and Two-Envelope (`Cover 1` Technical, `Cover 2` Financial), mandatory Evaluator COI declarations, L1 and QCBS scoring, 72-hour amendment extension rule, PostgreSQL authoritative UTC deadlines, AI confidentiality boundaries, and append-only audit logging.

### Key Architectural Clarifications Identified During Phase 2 Review
1. **PostgreSQL `NOW()` vs `clock_timestamp()` Under Lock Contention:** In PostgreSQL, `NOW()` returns the *start time of the current transaction*. If a submission request starts at `11:59:59.900`, blocks waiting on a `SELECT ... FOR UPDATE` lock on the `Tender` row, and acquires the lock at `12:00:00.200`, `NOW()` would still report `11:59:59.900`. All deadline cutoffs inside locked transactions MUST evaluate `clock_timestamp()` after acquiring the row lock.
2. **Document Lifecycle Naming Alignment (`S3` vs `PRD`):** [PRD.md](../PRD.md) refers to `PENDING_SCAN`, `CLEAN`, and `QUARANTINED` states conceptually. Section 10 formalizes the full 6-state `StoredFile` state machine (`PENDING_UPLOAD`, `UPLOADED`, `SCANNING`, `AVAILABLE`, `QUARANTINED`, `REJECTED`), where `AVAILABLE` corresponds to `CLEAN`, and `UPLOADED`/`SCANNING`/`QUARANTINED` cover the pre-availability scan lifecycle.
3. **72-Hour Amendment Rule (`BD-04`) Precision:** Proposed formula computes `new_deadline >= GREATEST(old_deadline, amendment_time + 72h)` when substantive amendments occur within 72 hours of closing, flagged in [PHASE_2_REVIEW.md](PHASE_2_REVIEW.md) for explicit confirmation.
4. **Single vs Dual Award Approval (`BD-06`):** Modeled cleanly via an organization-level policy (`SINGLE_OFFICER` default in MVP vs `DUAL_APPROVAL`) backed by `Award` and `AwardApproval` tables so switching modes requires zero schema or workflow redesign.

---

## 2. High-Level System Architecture

Tenderly uses a **Modular Monolith** for the core Node.js/NestJS API paired with a **separate Python AI Worker** service, sharing a **PostgreSQL** database (with transactional outbox & job queue) and **AWS S3** private object storage.

### 2.1 Architectural Style & Rationale
- **Why Modular Monolith (NestJS) over Microservices:** Procurement workflows require strict ACID transactions across tender state, deadline checks, immutable proposal snapshots, envelope locks, and audit events. A modular monolith guarantees transactional consistency and strict module boundaries without distributed-saga complexity, while remaining cleanly separable later if needed.
- **Why Separate Python AI Worker:** Document parsing (PDF/DOCX/XLSX extraction), prompt-injection sandboxing, structured OpenAI API calls, and long-running LLM comparisons are CPU/I/O-bound and naturally suited to Python's ecosystem (`FastAPI` for internal health/metrics, `pypdf`/`pdfplumber`, `pydantic`, official `openai` SDK) isolated from API request threads.

### 2.2 Component Responsibilities

| Component | Technology | Core Responsibilities |
| :--- | :--- | :--- |
| **React Frontend** | React, TypeScript, Vite, React Router | Responsive Buyer, Vendor, Evaluator, and Admin UI; token/session handling; direct-to-S3 presigned uploads; UX-level permission gating (advisory only). |
| **NestJS Backend API** | Node.js, TypeScript, NestJS | Authoritative RBAC, tenant isolation, tender/proposal/evaluation/award state machines, `clock_timestamp()` deadline enforcement, S3 presigning, transactional outbox & audit emission. |
| **PostgreSQL Database** | PostgreSQL 16+ | Single source of truth for multi-tenant relational data, UTC timestamps, `Decimal` financials, row locks, `OutboxEvent` / `AiJob` queues, and append-only `AuditEvent` records. |
| **Prisma ORM** | Prisma | Type-safe data access, schema migrations, explicit `$transaction` scopes, and raw SQL helpers for `FOR UPDATE SKIP LOCKED` and `clock_timestamp()`. |
| **AWS S3** | AWS S3 (MinIO locally) | Private encrypted storage for tender packs, vendor compliance vault docs, and sealed Cover 1 / Cover 2 bid files via short-lived presigned URLs. |
| **Python AI Worker** | Python 3.12+, FastAPI (health/ops), Pydantic | Polls `AiJob` queue, re-verifies authorization & envelope eligibility, downloads `AVAILABLE` S3 objects, strips PII/wraps untrusted text, calls OpenAI Structured Outputs, persists `AiResult` + `AiEvidence`. |
| **OpenAI API** | OpenAI Responses / Chat Completions (Structured Outputs) | Executes schema-constrained Tender Summarization, Eligibility Extraction, and Proposal Comparison (zero decision authority). |
| **Background Job Processor** | PostgreSQL Outbox + Node/Python Workers | Executes deadline auto-closure sweeps, malware scan orchestration, email/in-app notifications, and AI jobs with retries and DLQ. |
| **Notification Processor** | NestJS Worker + Email Adapter (SMTP/SES) | Consumes `OutboxEvent` notifications, enforces deduplication keys, persists in-app `Notification` rows, and sends transactional emails. |
| **Audit Logger** | NestJS `AuditModule` (same DB transaction) | Writes immutable `AuditEvent` records atomically alongside domain mutations so no state change can succeed without an audit trail. |

### 2.3 Service Communication & Data Flows

- **Synchronous API Requests:** `React SPA -> HTTPS/TLS -> NestJS API -> Prisma -> PostgreSQL`. All mutations emit `AuditEvent` and `OutboxEvent` inside the *same* database transaction.
- **Asynchronous Jobs:** `NestJS API` inserts rows into `OutboxEvent` / `AiJob` atomically; Node background workers and the Python AI worker claim jobs using PostgreSQL `SELECT ... FOR UPDATE SKIP LOCKED`.
- **Document Upload Flow:** Client requests upload intent (`POST /api/v1/documents/upload-requests`) -> NestJS creates `StoredFile` (`PENDING_UPLOAD`) with server-generated S3 key and returns short-lived presigned `PUT` URL -> Client uploads bytes directly to private S3 -> Client confirms upload (`POST /api/v1/documents/:id/confirm`) -> `StoredFile` moves to `UPLOADED` -> Outbox triggers malware scan job (`SCANNING` -> `AVAILABLE` or `QUARANTINED`).
- **Document Download Flow:** Client requests download (`POST /api/v1/documents/:id/download-url`) -> NestJS verifies auth, tenant membership, role, COI status, envelope lock (`Cover 1`/`Cover 2`), and `StoredFile.status == AVAILABLE` -> Audits download intent -> Returns 60s–120s presigned `GET` URL (`Content-Disposition: attachment`).
- **AI Processing Flow:** Authorized user triggers AI job -> NestJS validates state/COI/envelope gates -> Creates `AiJob` (`QUEUED`) -> Python worker claims job, re-checks tender/envelope/COI eligibility in PostgreSQL, downloads `AVAILABLE` files from S3, sanitizes text as untrusted input, calls OpenAI Structured Outputs, validates JSON via Pydantic, saves `AiResult` + `AiEvidence`, marks `NEEDS_REVIEW` or `COMPLETED`.
- **Notification Delivery Flow:** Domain mutation writes `OutboxEvent` with deterministic `dedupe_key` -> Notification worker claims outbox item, resolves recipient user IDs per RBAC/subscription, inserts `Notification` rows, dispatches email via SES/SMTP, marks outbox event processed.

### 2.4 Architecture Mermaid Diagrams

#### System Context Diagram
```mermaid
flowchart LR
    Buyer["Buyer Org\n(Org Admin, Officer, Evaluator)"] -->|HTTPS| Tenderly["Tenderly Platform\n(React + NestJS + Python AI)"]
    Vendor["Vendor Org\n(Org Admin, Vendor)"] -->|HTTPS| Tenderly
    PlatAdmin["Platform Administrator\n(Governance Only)"] -->|HTTPS| Tenderly
    Tenderly -->|"TLS + IAM"| S3["AWS S3\n(Private Document Buckets)"]
    Tenderly -->|"HTTPS (Zero Data Retention)"| OpenAI["OpenAI API\n(Structured Outputs)"]
    Tenderly -->|"TLS / SMTP"| Email["Email Provider\n(SES / SMTP)"]
    Tenderly -.->|"DNS & Static Edge"| CF["Cloudflare\n(DNS, WAF, Static Assets Only)"]
```

#### Container Architecture Diagram
```mermaid
flowchart TB
    subgraph Client["Browser"]
        Web["React + TypeScript SPA\n(Vite + React Router)"]
    end
    subgraph AppTier["Application Tier (Docker / ECS)"]
        API["NestJS Modular Monolith API\n(Auth, RBAC, State Machines, Outbox)"]
        NodeWorker["Node Background Worker\n(Deadlines, Scans, Notifications)"]
        PyWorker["Python AI Worker\n(FastAPI Health + OpenAI Pipeline)"]
    end
    subgraph DataTier["Data & Storage Tier"]
        PG[("PostgreSQL 16\n(Domain Data, Outbox, Audit, Locks)")]
        S3[("AWS S3 / Local MinIO\n(Private Encrypted Storage)")]
    end
    ExtOpenAI["OpenAI API"]
    ExtSMTP["SES / Mailpit"]

    Web -->|"REST /api/v1 (HTTPS)"| API
    Web -->|"Presigned PUT/GET (TLS)"| S3
    API -->|"Prisma (SQL + Tx)"| PG
    API -->|"Presign & HeadObject"| S3
    NodeWorker -->|"SKIP LOCKED Polling"| PG
    NodeWorker -->|"Scan & Cleanup"| S3
    NodeWorker -->|"Send Email"| ExtSMTP
    PyWorker -->|"SKIP LOCKED + Auth Re-check"| PG
    PyWorker -->|"Read AVAILABLE Docs"| S3
    PyWorker -->|"Structured Outputs"| ExtOpenAI
```

#### Backend Modules Diagram
```mermaid
flowchart TD
    Auth["AuthModule"] --> Users["UsersModule"]
    Auth --> Memberships["MembershipsModule"]
    Orgs["OrganizationsModule"] --> Memberships
    Vendors["VendorsModule"] --> Orgs
    Vendors --> Docs["DocumentsModule"]
    Tenders["TendersModule"] --> TenderVer["TenderVersionsModule"]
    Tenders --> Docs
    Clarif["ClarificationsModule"] --> Tenders
    Proposals["ProposalsModule"] --> Tenders
    Proposals --> Vendors
    Proposals --> Docs
    Opening["EnvelopeOpeningModule"] --> Tenders
    Opening --> Proposals
    Evals["EvaluationsModule"] --> Opening
    Evals --> Memberships
    Awards["AwardsModule"] --> Evals
    Awards --> Proposals
    AiJobs["AiJobsModule"] --> Tenders
    AiJobs --> Proposals
    AiJobs --> Evals
    AiJobs --> Docs

    %% Cross-cutting leaf modules (no outward domain dependencies)
    Tenders --> Audit["AuditModule"]
    Tenders --> Outbox["NotificationsModule (Outbox)"]
    Proposals --> Audit
    Proposals --> Outbox
    Opening --> Audit
    Evals --> Audit
    Awards --> Audit
    Awards --> Outbox
```

#### Frontend Architecture Diagram
```mermaid
flowchart TB
    Router["React Router v6+\n(Public & Protected Route Guards)"] --> Layout["Shell Layouts\n(PublicLayout, WorkspaceLayout)"]
    Layout --> Features["Feature Modules\n(Catalog, Buyer, Vendor, Eval, Admin, AI)"]
    Features --> Query["TanStack Query / Server State\n(Caching, Polling, Optimistic Guards)"]
    Features --> Forms["React Hook Form + Zod\n(Client Validation)"]
    Query --> ApiClient["Typed Fetch API Client\n(Credentials, CSRF/JWT, Request IDs)"]
    Features --> UI["Design System & Tokens\n(Navy/Teal Tokens, WCAG 2.2 AA Primitives)"]
```

#### Document Processing Diagram
```mermaid
sequenceDiagram
    autonumber
    participant C as Client (React)
    participant API as NestJS DocumentsModule
    participant PG as PostgreSQL
    participant S3 as Private S3 Bucket
    participant Scan as Scan Worker

    C->>API: POST /api/v1/documents/upload-requests
    API->>API: Validate MIME allowlist, size cap, RBAC
    API->>PG: Insert StoredFile (PENDING_UPLOAD) + server key
    API-->>C: 201 { fileId, presignedPutUrl (300s) }
    C->>S3: PUT bytes directly (TLS + SSE)
    C->>API: POST /api/v1/documents/:id/confirm
    API->>S3: HeadObject (verify existence, byte size, ETag)
    API->>PG: Update StoredFile -> UPLOADED + enqueue Outbox scan job
    Scan->>PG: Claim scan job -> SCANNING
    Scan->>S3: Stream object & inspect magic bytes / AV scan
    alt Clean File
        Scan->>PG: Update StoredFile -> AVAILABLE + SHA-256
    else Infected / Invalid Magic Bytes
        Scan->>S3: Move/tag under quarantine prefix
        Scan->>PG: Update StoredFile -> QUARANTINED + AuditEvent
    end
```

#### AI Job Processing Diagram
```mermaid
sequenceDiagram
    autonumber
    participant U as Authorized User
    participant API as NestJS AiJobsModule
    participant PG as PostgreSQL
    participant PY as Python AI Worker
    participant S3 as Private S3
    participant OAI as OpenAI API

    U->>API: POST /api/v1/ai/jobs (type, tenderId, versionId)
    API->>API: Verify RBAC, Tender State, COI, Cover 2 Lock
    API->>PG: Insert AiJob (QUEUED, idempotency_key)
    API-->>U: 202 Accepted { jobId }
    PY->>PG: Claim AiJob (FOR UPDATE SKIP LOCKED) -> PROCESSING
    PY->>PG: Re-verify tender state, COI, & allowed file scopes
    PY->>S3: Fetch ONLY allowed AVAILABLE documents
    PY->>PY: Extract text by page, strip contact PII, wrap untrusted tags
    PY->>OAI: Call Structured Outputs (strict JSON schema)
    OAI-->>PY: Validated JSON + token usage
    PY->>PG: Save AiResult + AiEvidence -> NEEDS_REVIEW + cost telemetry
    U->>API: PATCH /api/v1/ai/jobs/:id/review (APPROVED / OVERRIDDEN)
    API->>PG: Update review status + AuditEvent
```

#### Deployment Architecture Diagram
```mermaid
flowchart TB
    Users["Users (Buyers, Vendors, Admins)"] -->|HTTPS| CF["Cloudflare DNS / WAF\n(Static SPA Cache ONLY; Bypass /api/*)"]
    CF -->|"HTTPS (SPA Assets)"| CFPages["Static Frontend / CDN"]
    CF -->|"HTTPS (API)"| ALB["AWS ALB (TLS Termination)"]
    subgraph VPC["AWS Private VPC"]
        subgraph PrivateApp["Private App Subnets"]
            NestAPI["NestJS API Containers (ECS/EKS)"]
            NodeW["Node Outbox/Scan Workers"]
            PyW["Python AI Workers"]
        end
        subgraph PrivateData["Private Data Subnets"]
            RDS[("Amazon RDS PostgreSQL\n(Multi-AZ, Encrypted, Automated Backups)")]
        end
    end
    NestAPI -->|IAM Role| S3Prod[("AWS S3 Private Buckets\n(SSE-KMS, Block Public Access, Object Lock)")]
    NodeW -->|IAM Role| S3Prod
    PyW -->|IAM Role| S3Prod
    PyW -->|"NAT + TLS (ZDR Verified)"| OpenAIAPI["OpenAI API"]
    NodeW -->|IAM| SES["Amazon SES"]
```

---

## 3. Backend Module Design (NestJS Modular Monolith)

All 17 modules live inside `apps/api/src/modules/<module-name>/` with strict public service interfaces—no module directly queries another module's internal Prisma tables if a domain boundary rule applies (shared read queries use read-only repository ports or service facades).

### 3.1 Shared Infrastructure (`apps/api/src/common/`)
- **Configuration (`ConfigModule`):** Typed env loading via `@nestjs/config` + Zod validation at boot (fail-fast if `DATABASE_URL`, `JWT_SECRET`, `S3_BUCKET`, or `APP_TIMEZONE` missing).
- **Request Context (`RequestContextMiddleware`):** Uses Node `AsyncLocalStorage` to propagate `requestId` (`X-Request-Id` UUID), `actorUserId`, `activeOrgId`, `actorRole`, and client IP hash into services and Prisma audit hooks.
- **Authentication Guard (`JwtAuthGuard`):** Validates short-lived JWT access tokens (or HTTP-only secure cookies), checks `Session.revoked_at IS NULL` and `User.status = ACTIVE`. Public routes require explicit `@Public()` decorator (default-deny).
- **Authorization Guards:**
  - `RolesGuard` (`@Roles(...)`): Enforces role within active organization membership.
  - `PlatformAdminBlindnessGuard`: Explicitly blocks `PLATFORM_ADMIN` from any tender-draft, proposal, envelope, or evaluation endpoint.
  - `TenantScopeGuard`: Verifies `organization_id` membership (`ACTIVE` org + `ACTIVE` membership).
  - `CoiGuard` & `EnvelopeAccessGuard`: Enforces tender assignment, `NO_CONFLICT` COI declaration, and Cover 1/Cover 2 unlock state.
- **Validation (`GlobalValidationPipe`):** Global DTO validation (`whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`).
- **Error Handling (`GlobalExceptionFilter`):** Maps domain errors and Prisma constraint errors (`P2002`, `P2003`) to deterministic RFC 7807-style JSON errors `{ statusCode, errorCode, message, requestId, timestamp, details? }` without leaking stack traces or SQL details.
- **Logging (`PinoLogger`):** Structured JSON logging with automatic redaction of `authorization`, `cookie`, `password`, `presignedUrl`, and `financialAmount` fields.
- **Transaction Management (`TransactionService`):** Wraps Prisma `$transaction` with helper methods for `withLockedTender(tenderId, fn)` (`SELECT ... FOR UPDATE`) and `clock_timestamp()` checks.
- **API Pagination (`PaginationDto`):** Standardized `?page=1&limit=20&sortBy=...&sortOrder=desc` (capped `limit <= 100`) returning `{ data, meta: { page, limit, total, totalPages } }`.

### 3.2 Module Specifications (Modules 1–17)

| # | Module | Responsibility | Controllers | Core Services | Prisma Data Access | Dependencies | Authorization Rules | Main Events | Key Error Conditions |
| :- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | **AuthModule** | Sign in, token refresh, logout, session revocation, TOTP MFA verification | `AuthController` | `AuthService`, `TokenService`, `MfaService` | `User`, `Session`, `Membership` | `UsersModule`, `AuditModule` | Public login/refresh; authenticated logout/sessions | `USER_LOGIN`, `USER_LOGOUT`, `SESSION_REVOKED`, `LOGIN_FAILED` | `401 INVALID_CREDENTIALS`, `403 USER_SUSPENDED`, `429 RATE_LIMITED` |
| 2 | **UsersModule** | User profile read/update, password changes, user lookup for invites | `UsersController` | `UsersService` | `User` | `AuditModule` | Self-profile only; Platform Admin reads metadata | `USER_PROFILE_UPDATED`, `PASSWORD_CHANGED` | `404 USER_NOT_FOUND`, `409 EMAIL_EXISTS` |
| 3 | **OrganizationsModule** | Org registration, Platform Admin approval/suspension, org settings (e.g., `award_approval_mode`) | `OrganizationsController` | `OrganizationsService` | `Organization` | `MembershipsModule`, `AuditModule`, `NotificationsModule` | Self-register; `PLATFORM_ADMIN` approves/suspends; `ORG_ADMIN` updates own org | `ORG_REGISTERED`, `ORG_APPROVED`, `ORG_SUSPENDED`, `ORG_UPDATED` | `403 ORG_NOT_ACTIVE`, `409 TAX_ID_EXISTS` |
| 4 | **MembershipsModule** | Team invitations, role assignments, member deactivation | `MembershipsController` | `MembershipsService` | `Membership`, `RoleAssignment`, `Session` | `UsersModule`, `AuditModule`, `NotificationsModule` | `ORG_ADMIN` scoped to own `organization_id`; Buyer/Vendor role compatibility enforced | `MEMBER_INVITED`, `ROLE_ASSIGNED`, `MEMBER_DEACTIVATED` | `403 ROLE_TYPE_MISMATCH`, `409 LAST_ADMIN_REMOVAL` |
| 5 | **VendorsModule** | Vendor company profile, categories, reusable compliance Document Vault | `VendorsController` | `VendorsService` | `VendorProfile`, `StoredFile` | `OrganizationsModule`, `DocumentsModule`, `AuditModule` | `ORG_ADMIN(VENDOR)` & `VENDOR` own org; Buyer Officer/Evaluator post-opening only | `VENDOR_PROFILE_UPDATED`, `VAULT_DOC_ADDED` | `403 NOT_VENDOR_ORG`, `422 INVALID_CATEGORY` |
| 6 | **TendersModule** | Tender Draft CRUD, criteria/rubric validation, Publish, Search, Close, Cancel | `TendersController` | `TendersService`, `TenderSearchService` | `Tender`, `TenderRequirement`, `EvaluationCriteria` | `TenderVersionsModule`, `DocumentsModule`, `AuditModule`, `NotificationsModule` | Public catalog (`Published`+); `PROCUREMENT_OFFICER` owns org tenders; Platform Admin blind to `Draft` | `TENDER_CREATED`, `TENDER_PUBLISHED`, `TENDER_CLOSED`, `TENDER_CANCELLED` | `422 WEIGHTS_NOT_100`, `422 INVALID_DEADLINE_ORDER`, `409 INVALID_STATE_TRANSITION` |
| 7 | **TenderVersionsModule** | Immutable `TenderVersion` snapshots & versioned `TenderAmendment` + 72h rule | `TenderVersionsController` | `TenderVersionsService` | `TenderVersion`, `TenderAmendment`, `TenderDocument` | `AuditModule`, `NotificationsModule` | Read public for `Published` versions; amend by owning `PROCUREMENT_OFFICER` | `TENDER_AMENDED`, `DEADLINE_EXTENDED` | `422 EXTENSION_REQUIRED_72H`, `409 STALE_TENDER_VERSION` |
| 8 | **ClarificationsModule** | Pre-bid vendor questions (`< clarification_deadline_utc`) & public Q&A replies | `ClarificationsController` | `ClarificationsService` | `ClarificationQuestion`, `ClarificationAnswer` | `TendersModule`, `AuditModule`, `NotificationsModule` | `VENDOR` asks on `Published` tender; owning `PROCUREMENT_OFFICER` publishes anonymized Q&A | `CLARIFICATION_SUBMITTED`, `CLARIFICATION_PUBLISHED` | `409 CLARIFICATION_DEADLINE_PASSED`, `403 CANNOT_ASK_OWN_TENDER` |
| 9 | **DocumentsModule** | S3 presigned upload/download, `StoredFile` state machine, scan orchestration | `DocumentsController` | `DocumentsService`, `S3PresignService`, `MalwareScanService` | `StoredFile` | `AuditModule`, `NotificationsModule` | Enforces resource-level access (public tender vs private draft vs sealed Cover 1/2) | `UPLOAD_REQUESTED`, `UPLOAD_CONFIRMED`, `FILE_AVAILABLE`, `FILE_QUARANTINED`, `DOWNLOAD_URL_ISSUED` | `422 DISALLOWED_MIME_OR_SIZE`, `403 FILE_NOT_AVAILABLE`, `403 ENVELOPE_LOCKED` |
| 10 | **ProposalsModule** | Proposal drafts, Cover 1/2 attachments, atomic Submit, Withdraw, Resubmit, Receipts | `ProposalsController` | `ProposalsService`, `SubmissionIdempotencyService` | `Proposal`, `ProposalVersion`, `ProposalEnvelope`, `ProposalDocument`, `SubmissionReceipt` | `TendersModule`, `VendorsModule`, `DocumentsModule`, `AuditModule`, `NotificationsModule` | `VENDOR` owns org proposals; Buyer/Platform Admin strictly blind pre-opening; aggregate count only | `PROPOSAL_DRAFT_CREATED`, `PROPOSAL_SUBMITTED`, `PROPOSAL_WITHDRAWN` | `409 DEADLINE_PASSED`, `409 TENDER_VERSION_CHANGED`, `409 DUPLICATE_ACTIVE_PROPOSAL` |
| 11 | **EnvelopeOpeningModule** | Authorized Cover 1 Bid Opening, Tech Qualification lock, Cover 2 Financial Unlock | `EnvelopeOpeningController` | `EnvelopeOpeningService` | `EnvelopeOpeningEvent`, `ProposalEnvelope`, `Tender` | `TendersModule`, `ProposalsModule`, `AuditModule`, `NotificationsModule` | Owning `PROCUREMENT_OFFICER` only, post-cutoff & post-`opening_scheduled_utc` | `TECHNICAL_ENVELOPE_OPENED`, `TECH_QUALIFICATION_LOCKED`, `FINANCIAL_ENVELOPE_OPENED` | `409 BEFORE_OPENING_TIME`, `422 UNSCORED_TECH_PROPOSALS` |
| 12 | **EvaluationsModule** | Evaluator assignments, COI declarations, scoring, L1/QCBS calculation, comparison | `EvaluationsController` | `EvaluationsService`, `ScoringCalculationService` | `EvaluatorAssignment`, `ConflictOfInterestDeclaration`, `EvaluationScore`, `EvaluationComment`, `EvaluationResult` | `EnvelopeOpeningModule`, `MembershipsModule`, `AuditModule`, `NotificationsModule` | Assigned `EVALUATOR` post-COI; `PROCUREMENT_OFFICER` assigns & views consolidated matrix | `EVALUATOR_ASSIGNED`, `COI_DECLARED`, `SCORE_SUBMITTED`, `EVALUATION_FINALIZED` | `403 COI_REQUIRED`, `403 COI_CONFLICT_LOCKED`, `422 INCOMPLETE_SCORES` |
| 13 | **AwardsModule** | Award recommendation, override rationale, single/dual approval, public notice, revocation | `AwardsController` | `AwardsService` | `Award`, `AwardApproval`, `AwardPublication` | `EvaluationsModule`, `ProposalsModule`, `TendersModule`, `AuditModule`, `NotificationsModule` | `PROCUREMENT_OFFICER` recommends/publishes; `ORG_ADMIN` (if dual approval) approves; public reads Award Notice | `AWARD_RECOMMENDED`, `AWARD_APPROVED`, `AWARD_PUBLISHED`, `AWARD_REVOKED` | `422 OVERRIDE_JUSTIFICATION_REQUIRED`, `403 DUAL_APPROVAL_REQUIRED` |
| 14 | **NotificationsModule** | Outbox event producer/consumer, in-app notification center, email dispatch & dedupe | `NotificationsController` | `NotificationsService`, `OutboxProcessorService`, `EmailDispatcher` | `Notification`, `OutboxEvent` | None (leaf infrastructure module) | Authenticated users read/mark-read own notifications only | `NOTIFICATION_DISPATCHED`, `NOTIFICATION_FAILED` | `404 NOTIFICATION_NOT_FOUND` |
| 15 | **AuditModule** | Atomic append-only audit persistence, authorized tender/org audit queries, CSV/JSON export | `AuditController` | `AuditService` | `AuditEvent` | None (leaf infrastructure module) | `PROCUREMENT_OFFICER`/`ORG_ADMIN` own org; `PLATFORM_ADMIN` platform/tenant events only (no private content) | None (writes `AuditEvent`) | `403 AUDIT_SCOPE_DENIED` |
| 16 | **AiJobsModule** | Queue AI jobs (`SUMMARY`, `ELIGIBILITY`, `COMPARISON`), status polling, human review sign-off | `AiJobsController` | `AiJobsService` | `AiJob`, `AiResult`, `AiEvidence` | `TendersModule`, `ProposalsModule`, `EvaluationsModule`, `DocumentsModule`, `AuditModule` | Enforces tender state, COI, Cover 2 lock, and `PLATFORM_ADMIN` content blindness (telemetry only) | `AI_JOB_QUEUED`, `AI_RESULT_REVIEWED`, `AI_RESULT_OVERRIDDEN` | `403 AI_CONFIDENTIALITY_BLOCKED`, `409 JOB_ALREADY_RUNNING` |
| 17 | **HealthModule** | Liveness, readiness (PostgreSQL + S3 + queue depth), non-sensitive metrics | `HealthController` | `HealthService` | Raw `SELECT 1` | None | Public `/health/live`; internal/admin `/health/ready` | None | `503 DEPENDENCY_UNHEALTHY` |

---

## 6. Tender Lifecycle Architecture

### 6.1 State Transition Table

| Source State | Target State | Authorized Actor | Preconditions | DB Transaction & Locks | Audit Event | Notifications | Failure Behavior |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `NONE` | `Draft` | `PROCUREMENT_OFFICER` (Active Buyer Org) | Valid title, org active | Insert `Tender` (`Draft`) + initial `TenderVersion` (`v0`) | `TENDER_CREATED` | None | `403` if org pending/suspended; `422` invalid payload |
| `Draft` | `Published` | Owning `PROCUREMENT_OFFICER` | `>=1` `AVAILABLE` doc; `clock_timestamp() < clarification < submission <= opening`; criteria weights = 100% (if weighted); no unconfirmed `DRAFT_AI` requirements | Lock `Tender` row; snapshot immutable `TenderVersion v1`; set `status=PUBLISHED`, `current_version=1` | `TENDER_PUBLISHED` | Subscribers / category alerts (`OutboxEvent`) | Rollback; `422` with field-level list |
| `Published` | `Published` (Amend) | Owning `PROCUREMENT_OFFICER` | `expected_version == current_version`; non-empty summary & reason; if substantive & within 72h of closing, new deadline satisfies extension rule | Lock `Tender` row; increment `current_version`; snapshot `TenderVersion vN`; insert `TenderAmendment` | `TENDER_AMENDED`, optional `DEADLINE_EXTENDED` | All active/draft/bookmarked vendors | `409 STALE_TENDER_VERSION` on concurrent edit; `422` if extension insufficient |
| `Published` | `Submission Closed` | System Scheduler (or Officer after cutoff) | `clock_timestamp() >= submission_deadline_utc` | Lock `Tender` row; update `status=SUBMISSION_CLOSED`; finalize active draft flags | `TENDER_SUBMISSION_CLOSED` | Owning Officer | No-op if already closed |
| `Submission Closed` | `Evaluation` | Owning `PROCUREMENT_OFFICER` | `clock_timestamp() >= opening_scheduled_utc` | Lock `Tender`; transition `SUBMITTED` proposals -> `UNDER_EVALUATION`; for `TWO_ENVELOPE` unlock `COVER_1_TECHNICAL` (`OPENED_TECHNICAL`) and create `EnvelopeOpeningEvent(COVER_1_TECHNICAL)`; for `SINGLE` unlock `COMBINED` (`OPENED_COMBINED`) and create `EnvelopeOpeningEvent(COMBINED)` | `BID_OPENING_TRIGGERED` | Assigned Evaluators + participating Vendors ("Bids Opened") | `409 BEFORE_OPENING_TIME` |
| `Evaluation` | `Awarded` | Owning `PROCUREMENT_OFFICER` (or `ORG_ADMIN` dual-approval) | `Award` exists in `APPROVED` state; selected proposal `UNDER_EVALUATION` & `EvaluationResult.techStatus == TECH_QUALIFIED` (recorded via eligibility/technical qualification for both `TWO_ENVELOPE` and `SINGLE` modes) | Lock `Tender` + `Award` + `Proposals`; set `Award=PUBLISHED`, `Tender=AWARDED`, winner=`SELECTED`, others=`UNSUCCESSFUL`; create `AwardPublication` | `AWARD_PUBLISHED`, `TENDER_AWARDED` | Winner (`Selected`), Non-winners (`Unsuccessful`) | `422` if rationale missing or approval incomplete |
| `Draft`/`Published`/`Submission Closed`/`Evaluation` | `Cancelled` | Owning `PROCUREMENT_OFFICER` (or `ORG_ADMIN` escalation) | Mandatory `cancellation_reason` (min 20 chars) | Lock `Tender` + open `Proposals`; set `Tender=CANCELLED`; set `UNDER_EVALUATION`/`SUBMITTED` proposals -> `UNSUCCESSFUL` | `TENDER_CANCELLED` | All participating/interested vendors | `409` if already `AWARDED` or `CANCELLED` |

### 6.2 Tender Versioning & The 72-Hour Amendment Rule (`BD-04`)
- Every published state is frozen in `TenderVersion` (`version_number = 1, 2, ...`) referencing its exact set of `TenderDocument`, `TenderRequirement`, and `EvaluationCriteria` rows so historical proposals and AI outputs always point to the exact specification they responded to.
- **Substantive vs Editorial Amendments:** Substantive amendments (`DOCUMENT_CHANGE`, `CRITERIA_CHANGE`, `SCOPE_CHANGE`) trigger the 72-hour protection rule; `DEADLINE_EXTENSION`-only amendments do not recursively force another extension.
- **Exact Calculation (`BD-04` Proposed Interpretation):**  
  Let `W = org.amendment_extension_hours` (default `72` hours) and `T_now = clock_timestamp()`.  
  If `tender.submission_deadline_utc - T_now <= interval '72 hours'` on a substantive amendment:
  $$\text{min\_new\_deadline} = \max(\text{old\_submission\_deadline\_utc},\ T_{\text{now}} + W)$$
  The Officer's submitted `new_submission_deadline_utc` MUST be `>= min_new_deadline`, and `new_opening_scheduled_utc >= new_submission_deadline_utc`. Both `old_submission_deadline_utc` and `new_submission_deadline_utc` are persisted on `TenderAmendment`. *(Marked `CONFIRMATION_RECOMMENDED` in [PHASE_2_REVIEW.md](PHASE_2_REVIEW.md) in case the buyer expects `old_deadline + 72h` instead of `T_now + 72h`.)*

### 6.3 Simultaneous Amendments & Proposal Submissions
1. `AmendTender` acquires `SELECT ... FOR UPDATE` on the `Tender` row first.
2. `SubmitProposal` also acquires `SELECT ... FOR UPDATE` on the `Tender` row and validates `proposal.acknowledged_tender_version == tender.current_version`.
3. If `AmendTender` commits while a vendor's submission request is waiting on the lock, `tender.current_version` increases (`v1 -> v2`); the unblocked `SubmitProposal` detects the mismatch and returns `409 TENDER_VERSION_CHANGED` (`latestVersion: 2`), forcing the vendor to inspect and acknowledge `v2` before submitting.

---

## 7. Proposal & Sealed Bid Design

### 7.1 Envelope Modes & Logical Sealing
Tenderly supports `SINGLE_ENVELOPE` (one combined envelope) and `TWO_ENVELOPE` (`COVER_1` Technical/Eligibility + `COVER_2` Financial/BOQ). Logical sealing is enforced end-to-end across **6 layers**:
1. **API Projection Guards:** While `Tender.status` is `PUBLISHED` or `SUBMISSION_CLOSED`, buyer endpoints return **only** `{ submittedCount }`—zero vendor identities, files, or financial amounts.
2. **Envelope State (`ProposalEnvelope.seal_state`):**
   - `SEALED`: Invisible to all Buyer roles and AI workers.
   - `OPENED_COMBINED`: Used in `SINGLE` envelope mode; grants `PROCUREMENT_OFFICER` and COI-cleared `EVALUATOR` read and AI comparison access to the complete bid (technical + financial) after Bid Opening.
   - `OPENED_TECHNICAL`: Used in `TWO_ENVELOPE` mode; `COVER_1_TECHNICAL` readable by `PROCUREMENT_OFFICER` and COI-cleared `EVALUATOR`. `COVER_2_FINANCIAL` remains `SEALED`.
   - `LOCKED_DISQUALIFIED`: Permanently sealed if `COVER_1_TECHNICAL` receives `TECH_DISQUALIFIED`.
   - `OPENED_FINANCIAL`: Unlocked strictly after Technical Qualification is finalized and `COVER_2_FINANCIAL` opening event is recorded.
3. **Private S3 Presign Gate:** `DocumentsModule` refuses presigned `GET` URLs for any `ProposalDocument` unless `envelope.seal_state` permits access for the caller's role + COI status.
4. **Search & Export Isolation:** Public and internal search indexes exclude proposal rows and financial values; audit exports never serialize bid amounts or private filenames.
5. **Log Redaction:** Pino serializers redact `financialAmount`, `presignedUrl`, and proposal payloads.
6. **AI Prompt & Job Isolation:** Python worker re-queries PostgreSQL envelope `seal_state` before downloading any file; `COVER_2` files are physically omitted from AI payloads until `OPENED_FINANCIAL`.

### 7.2 Deadline Concurrency, `NOW()` Pitfall & Idempotency
- **Transaction Start vs Lock Acquisition:** Because PostgreSQL `NOW()` freezes at transaction start, any submission/withdrawal transaction that waits on a row lock could falsely pass a deadline check if it used `NOW()`. Therefore, Tenderly executes:
  ```sql
  -- 1) Lock the tender row first
  SELECT id, status, submission_deadline_utc, current_version
  FROM tenders WHERE id = $1 FOR UPDATE;

  -- 2) Evaluate authoritative wall-clock time AFTER lock acquisition using bound deadline ($1)
  SELECT (clock_timestamp() < $1::timestamptz) AS within_deadline;
  ```
- **Lock-Wait Bound:** Transactions set `SET LOCAL lock_timeout = '3000ms'` so stalled connections fail fast with `503`/`409` rather than piling up past deadlines.
- **Idempotency Keys:** `POST /api/v1/tenders/:id/proposals/:proposalId/submit` requires an `Idempotency-Key` header stored against `(vendor_org_id, proposal_id, idempotency_key)`. Network retries replay the exact `200/201` `SubmissionReceipt` without duplicating `ProposalVersion` rows.
- **Concurrent Submissions / Withdrawals:** Enforced by a unique partial index `UNIQUE (tender_id, vendor_org_id) WHERE status IN ('DRAFT', 'SUBMITTED', 'UNDER_EVALUATION')` plus optimistic `Proposal.version` lock. Withdrawal transitions `SUBMITTED -> WITHDRAWN` (immutable snapshot kept); permitted resubmission before deadline creates a new `Draft` row (`attempt_number + 1`).

### 7.3 Future Cryptographic Sealing Extension (`BD-03`)
`ProposalEnvelope` reserves `encryption_scheme` (`LOGICAL_MVP` default; future `PKI_HYBRID_RSA_AES`), `cipher_key_envelope`, and `bidder_signature_cert` columns so client-side Class-III DSC signing and split-key decryption can be added in `v1.2` without altering the relational hierarchy.

---

## 8. Evaluation & Award Design

### 8.1 Workflow & Scoring Rules
1. **Evaluator Assignment & COI:** `PROCUREMENT_OFFICER` assigns `Evaluator` memberships to a tender (`EvaluatorAssignment`). An Evaluator cannot read proposals until recording `ConflictOfInterestDeclaration(decision = NO_CONFLICT)`. Recording `DECLARED_CONFLICT` sets `assignment.status = RECUSED` and blocks access permanently.
2. **Technical Evaluation (`COVER_1`):**
   - Evaluators score each `EvaluationCriteria` (`category = TECHNICAL`) and record `PASS`/`FAIL` on each `TenderRequirement`.
   - **Evaluator Independence:** Evaluators cannot view peer evaluators' scores or comments while their own `EvaluationScore` set is `IN_PROGRESS`; peer scores unlock for consensus/officer comparison only after submission (`SUBMITTED`).
   - **Missing Scores:** `FinalizeTechnicalQualification` requires every active (non-recused) assigned evaluator to have submitted scores for 100% of technical criteria on every `UNDER_EVALUATION` proposal.
3. **Formulas, Precision & Rounding:**
   - All weights, scores, and financial quotes use `NUMERIC(18,4)` / `Decimal` (zero IEEE-754 floating-point math).
   - **Technical Score ($S_T$) Normalization (`0–100` scale):** Technical `EvaluationCriteria.weight` values sum to `100.0000` (representing 100% of the technical score, independent of the QCBS split `w_T`/`w_F`), normalizing $S_T$ onto a `0–100` scale before applying `w_T`:
     $$S_T = \frac{1}{E} \sum_{e=1}^{E} \sum_{c \in C_T} \left( \frac{\text{raw\_score}_{e,c}}{\text{max\_score}_c} \times \text{weight}_c \right), \quad \sum_{c \in C_T} \text{weight}_c = 100.0000$$
   - **Financial Score ($S_F$) for QCBS (`0–100` scale):** Against lowest compliant financial quote $F_{\min}$:
     $$S_F = 100 \times \frac{F_{\min}}{F_{\text{bid}}}$$
   - **Combined QCBS Score ($S_{\text{total}}$):** Uses `TenderVersion.technicalWeight` ($w_T$) and `TenderVersion.financialWeight` ($w_F$) normalized as fractions ($w_T + w_F = 1.0000$), avoiding double-weighting technical criteria:
     $$S_{\text{total}} = (S_T \times w_T) + (S_F \times w_F), \quad w_T + w_F = 1.0000$$
   - **L1 Selection:** Lowest compliant `financial_total` (`RANK() OVER (ORDER BY financial_total ASC)`).
   - **Rounding:** Intermediate calculations retain 4 decimal places; final composite scores round using `ROUND_HALF_UP` to **2 decimal places**.
   - **Tie Handling:** Deterministic tie-breakers in order: (1) Higher technical score $S_T$, (2) Lower financial quote $F_{\text{bid}}$, (3) Earlier authoritative `SubmissionReceipt.submitted_at_utc`, or explicit Officer tie-resolution justification logged in `Award`.

### 8.2 Award States & Configurable Single vs Dual Approval (`BD-06`)
- Organization policy `Organization.award_approval_mode` defaults to `SINGLE_OFFICER` in MVP and supports `DUAL_APPROVAL` with zero schema changes:
  - In `SINGLE_OFFICER` mode: Officer calls `POST /awards` (`RECOMMENDED`) -> Officer calls `POST /awards/:id/approve` (writes `AwardApproval`, transitions to `APPROVED`) -> `POST /awards/:id/publish` (`PUBLISHED`). (UI may offer a streamlined 2-click confirm flow while keeping state transitions audited.)
  - In `DUAL_APPROVAL` mode: Recommending Officer (`Actor A`) cannot approve their own `Award`; a distinct `ORG_ADMIN` or second authorized `PROCUREMENT_OFFICER` (`Actor B != Actor A`) must record `AwardApproval(DECISION = APPROVED)`.
- Selecting a non-rank-1 vendor or a sole bidder requires `override_justification` (`>= 30` chars).
- **AI Boundary:** AI services have zero write permissions on `Award`, `AwardApproval`, or `EvaluationResult`.

---

## 10. AWS S3 Storage Architecture

### 10.1 Storage Security & Bucket Layout
- **Private Buckets Only:** `S3 Block Public Access` enabled globally; no public bucket policies; no CloudFront caching of S3 document objects.
- **Encryption & Transport:** `SSE-KMS` (production) / `SSE-S3` (staging); bucket policy enforces `aws:SecureTransport = true` (TLS 1.2+ only).
- **Server-Generated Object Keys & Immutable Clean Copy:** User-supplied filenames are stored strictly as sanitized display metadata (`original_filename`), never in S3 keys. Bucket versioning is enabled, and presigned `PUT` URLs write **only** to an isolated staging prefix:
  - Staging upload key: `staging/tenants/{organizationId}/{scope}/{entityId}/{fileUuid}`
  - Immutable clean key (worker-copied on `AVAILABLE`): `clean/tenants/{organizationId}/{scope}/{entityId}/{fileUuid}`
  - At `confirm`, `HeadObject` verifies the uploaded staging object exists and matches size. When the scan worker claims the job, it performs `GetObject(Key = staging/...)` capturing the exact **scanned `VersionId`** (`stagingVersionId`) from that read response. When malware scan passes on those exact bytes, the worker calls `CopyObject` with explicit version-pinned source `CopySource: "{bucket}/staging/tenants/{organizationId}/{scope}/{entityId}/{fileUuid}?versionId={stagingVersionId}"` into `clean/...`, updates `StoredFile.s3_key` to the `clean/...` key, records the **destination** `StoredFile.s3_version_id` and `sha256_checksum`, deletes the staging object, and marks the file `AVAILABLE`. Because clients never receive presigned `PUT` permissions for `clean/...` and downloads resolve strictly `(clean key, destination s3_version_id)`, a reused staging upload URL can never overwrite or alter scanned/served files.
- **Configurable Upload Policies:** Stored per environment/org (MVP defaults: allowlist `pdf, docx, xlsx, csv`, max file size `25 MB`, magic-byte verification matching declared extension).

### 10.2 Six-State Document Lifecycle (`StoredFile`)

```mermaid
stateDiagram-v2
    [*] --> PENDING_UPLOAD: Upload intent created (presigned PUT issued)
    PENDING_UPLOAD --> UPLOADED: Client confirms upload + HeadObject verified
    PENDING_UPLOAD --> REJECTED: Presigned URL expired without upload
    UPLOADED --> SCANNING: Malware scan worker claims job
    SCANNING --> AVAILABLE: Clean scan + magic bytes + SHA-256 verified
    SCANNING --> QUARANTINED: Malware detected or file signature mismatch
    UPLOADED --> REJECTED: Oversized or corrupted stream
```

### 10.3 Download Authorization & Presigned URL Risk Mitigation
- **Authorization Matrix per File Class:**
  - *Public Tender Docs:* Any caller when `Tender.status >= PUBLISHED` and `StoredFile.status == AVAILABLE`.
  - *Private Tender Drafts:* Owning Buyer `PROCUREMENT_OFFICER` / assigned `EVALUATOR` / Buyer `ORG_ADMIN` only.
  - *Vendor Vault Docs:* Owning `VENDOR` / `ORG_ADMIN(VENDOR)` only (copied by reference/snapshot into proposals upon submission).
  - *Proposal Combined (`SINGLE` mode):* Owning `VENDOR` anytime; Buyer Officer & COI-cleared `EVALUATOR` **only** when `ProposalEnvelope.seal_state == 'OPENED_COMBINED'`.
  - *Proposal Cover 1 (`TWO_ENVELOPE`):* Owning `VENDOR` anytime; Buyer Officer & COI-cleared `EVALUATOR` **only** when `ProposalEnvelope.seal_state IN ('OPENED_TECHNICAL', 'OPENED_FINANCIAL')`.
  - *Proposal Cover 2 (`TWO_ENVELOPE`):* Owning `VENDOR` anytime; Buyer Officer & COI-cleared `EVALUATOR` **only** when `ProposalEnvelope.seal_state == 'OPENED_FINANCIAL'`.
  - *Immutable Binding:* Every presigned `GET` URL resolves the exact `clean/...` key and pinned `StoredFile.s3_version_id` (and `ProposalDocument.s3_version_id_snapshot` for submitted bids).
- **Presigned URL Risk Mitigations:**
  - Ultra-short TTL: `60–120 seconds` for `GET` downloads; `300 seconds` for `PUT` uploads.
  - Force `ResponseContentDisposition: attachment; filename="..."` and `ResponseContentType: application/octet-stream` (or strict safe type) to prevent stored XSS in browser.
  - Never log presigned query strings (`X-Amz-Signature`).
- **Local vs Production:** Local Docker Compose uses **MinIO** (S3-compatible API) + optional **ClamAV** container (with deterministic mock scanner adapter flag for fast dev/CI); AWS Production uses private S3 + AWS KMS + GuardDuty S3 Malware Protection / containerized ClamAV + S3 Object Lock (Governance/Compliance mode for 7-year retention).

---

## 12. Background Jobs & Notifications

### 12.1 PostgreSQL Transactional Outbox + Job Queue
To avoid introducing Redis/RabbitMQ operational complexity in MVP while maintaining strict consistency, Tenderly uses a **PostgreSQL Transactional Outbox (`OutboxEvent`) and Job Queue (`BackgroundJob` / `AiJob`)**:
- **Atomic Creation:** Every domain state change inserts its `OutboxEvent` inside the same ACID transaction as the entity update.
- **Claiming & Concurrency:** Workers execute:
  ```sql
  UPDATE outbox_events
  SET status = 'PROCESSING', locked_by = $workerId, locked_until = clock_timestamp() + interval '60 seconds', attempts = attempts + 1
  WHERE id = (
    SELECT id FROM outbox_events
    WHERE status = 'PENDING' AND run_at <= clock_timestamp()
    ORDER BY created_at ASC
    FOR UPDATE SKIP LOCKED
    LIMIT 1
  )
  RETURNING *;
  ```
- **Retry, Backoff & Dead-Letter:** Exponential backoff ($2^{\text{attempts}} \times 15\text{s}$ + random jitter), max 5 attempts (`OutboxEvent`) / 3 attempts (`AiJob`), transitioning to `DEAD_LETTER` (`FAILED`) with alert metrics.
- **Worker Recovery:** A sweeper resets jobs where `status = 'PROCESSING' AND locked_until < clock_timestamp()` back to `PENDING` (up to `max_attempts`), preventing stuck jobs after container crashes.
- **Tenant Isolation:** Every job row carries `organization_id` and `tender_id`; workers establish explicit scoping and re-verify permissions before processing.

### 12.2 Notification Events & Deduplication
Every notification carries a deterministic `dedupe_key` (e.g., `TENDER_AMENDED:{tenderId}:v{version}:{recipientUserId}` or `DEADLINE_24H:{tenderId}:{recipientUserId}`) enforced by a unique index on `Notification.dedupe_key`:
1. `TENDER_PUBLISHED` → Subscribed category vendors (optional/MVP follower list) + Buyer Officer confirmation.
2. `TENDER_AMENDED` → All vendors with `Draft` or `Submitted` proposals + tender watchers.
3. `DEADLINE_EXTENDED` → Same as `TENDER_AMENDED` (consolidated or explicit badge if coupled with amendment).
4. `CLARIFICATION_ANSWERED` → Asking vendor + all active/draft vendors on the tender.
5. `PROPOSAL_SUBMITTED` → Submitting vendor receipt email + anonymized submission count ping to Officer (no bidder identity!).
6. `EVALUATION_ASSIGNED` → Assigned Evaluator (prompting COI sign-off).
7. `AWARD_PUBLISHED` → Winning vendor (`Selected`), non-winning vendors (`Unsuccessful`), and Buyer Org Admin.

---

## 15. Docker & Local Development Architecture

### 15.1 Local Docker Compose Services
| Service | Image / Build | Port (Local) | Purpose | Healthcheck |
| :--- | :--- | :---: | :--- | :--- |
| `postgres` | `postgres:16-alpine` | `5432` | Primary relational DB, outbox & locks | `pg_isready -U tenderly` |
| `minio` | `minio/minio:latest` | `9000` / `9001` | Local S3-compatible private bucket emulator | `curl -f http://localhost:9000/minio/health/live` |
| `minio-init` | `minio/mc` | — | Creates private `tenderly-dev` bucket (runs once) | Exits `0` |
| `mailpit` | `axllent/mailpit` | `1025` / `8025` | Local SMTP capture & web inbox for notifications | `wget --spider http://localhost:8025` |
| `clamav` (optional profile) | `clamav/clamav:stable` | `3310` | Local AV scanning (`SCANNER_MODE=mock\|clamav`) | `clamdcheck` |
| `api` | `apps/api` (Node 20 + NestJS) | `3000` | Modular monolith API + Node outbox worker | `GET /api/v1/health/live` |
| `ai-worker` | `apps/ai-worker` (Python 3.12) | `8000` | AI job worker + FastAPI internal ops/health | `GET /health` |
| `web` | `apps/web` (Vite + React) | `5173` | Frontend dev server with proxy to `/api/v1` | `GET /` |

### 15.2 Startup, Migration & Seed Sequence
1. `docker compose up -d postgres minio mailpit` -> wait for healthy status -> `minio-init` provisions private bucket.
2. `api` entrypoint runs `npx prisma migrate deploy` (dev: `migrate dev`), then executes idempotent synthetic seed (`Platform Admin`, sample Buyer Org, 2 Vendor Orgs, sample Published Tender — **never** run synthetic seeds in Staging/Production).
3. `ai-worker` starts polling `AiJob` table once PostgreSQL + MinIO are healthy.
4. `web` starts Vite dev server forwarding `/api/*` to `http://api:3000`.

### 15.3 Environments & Cloudflare / AWS Boundaries
| Environment | DB & Storage | AI / Email | Caching & Edge Rules |
| :--- | :--- | :--- | :--- |
| **Development** | Docker Postgres + MinIO | Mock/Test OpenAI key + Mailpit | Direct localhost; no CDN |
| **Testing (CI)** | Ephemeral Postgres + MinIO | Deterministic OpenAI fixtures + mock AV | Ephemeral containers |
| **Staging** | AWS RDS Postgres + Private S3 (`SSE-S3/KMS`) | OpenAI Staging key (ZDR verified) + SES Sandbox | Cloudflare DNS/WAF (`Bypass` cache on `/api/*` and S3 URLs) |
| **Production** | Multi-AZ RDS Postgres + Private S3 (`SSE-KMS`, Object Lock) | OpenAI ZDR Enterprise + AWS SES | Cloudflare DNS/WAF + static SPA cache ONLY; **strictly `Cache-Control: no-store` on all `/api/*` & presigned URLs** |
