# Tenderly — Architecture Decision Records (ADRs)

**Version:** 2.0 (Phase 2)  
**Date:** 2026-12-19  
**Source of Truth:** [PRD.md](../PRD.md) · [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md)  

---

## ADR-001: Modular Monolith Architecture
- **Status:** Accepted
- **Context:** Tenderly requires strict ACID consistency across tender state transitions, deadline checks, immutable proposal snapshots, envelope locks, and audit events.
- **Decision:** Build the core Node.js/TypeScript backend as a 17-module **NestJS Modular Monolith** with strict module boundaries and a single separate **Python AI Worker**.
- **Alternatives Considered:** (1) Microservices per domain (Tenders, Proposals, Evaluations, Audit); (2) Single unmodularized Express app.
- **Consequences:** Eliminates distributed-transaction sagas and network latency between tightly coupled procurement invariants while preserving clean boundaries to extract modules later if load demands.

## ADR-002: PostgreSQL and Prisma ORM
- **Status:** Accepted
- **Context:** Procurement data is deeply relational (tenants, versioned tenders, two-envelope proposals, weighted scores, awards) and needs `Decimal` precision, UTC `TIMESTAMPTZ`, partial unique indexes, and explicit row locking.
- **Decision:** Use **PostgreSQL 16+** as the sole operational database and **Prisma ORM** for type-safe queries and migrations, supplemented by raw SQL inside `TransactionService` for `SELECT ... FOR UPDATE`, `SKIP LOCKED`, `clock_timestamp()`, partial unique indexes, and audit immutability triggers.
- **Alternatives Considered:** MongoDB (weak relational/decimal guarantees), TypeORM/Drizzle (Prisma offers stronger schema-first migration discipline and matches project stack).
- **Consequences:** Requires explicit raw SQL migrations for triggers/partial indexes alongside Prisma schema definitions; delivers rock-solid transactional integrity.

## ADR-003: Authentication and Session Strategy
- **Status:** Accepted
- **Context:** Users may hold memberships across multiple organizations and require strong session revocation, MFA readiness, and XSS/CSRF protection.
- **Decision:** Issue short-lived **JWT access tokens (15m)** carrying `userId`, `activeOrgId`, and `activeRole`, paired with **opaque refresh tokens stored as hashes in `sessions`** delivered via `HttpOnly; Secure; SameSite=Lax` cookies with rotation and reuse detection. Optional TOTP MFA is supported for buyer officers/evaluators.
- **Alternatives Considered:** Long-lived stateless JWTs (cannot revoke compromised/deactivated members promptly); server-side sticky sessions only.
- **Consequences:** Immediate session revocation on member deactivation or logout; org switching refreshes token context cleanly without stale tenant state.

## ADR-004: Multi-Tenant Authorization & Platform Admin Blindness
- **Status:** Accepted
- **Context:** Buyer and Vendor tenants share infrastructure, and Platform Administrators must operate the SaaS without peeking into confidential bids or drafts.
- **Decision:** Enforce fail-closed NestJS guard pipelines (`JwtAuthGuard -> TenantScopeGuard -> RolesGuard -> PlatformAdminBlindnessGuard`) plus explicit tenant-scoped queries, with `SET LOCAL app.current_org_id` enabling targeted **PostgreSQL RLS** defense-in-depth on high-sensitivity tables.
- **Alternatives Considered:** Database-per-tenant (high operational overhead for SaaS onboarding); application checks only without blindness guard.
- **Consequences:** Strong guarantee against accidental cross-tenant exposure and operator snooping; requires every transaction helper to propagate tenant context cleanly.

## ADR-005: AWS S3 Private Document Storage
- **Status:** Accepted
- **Context:** Tender packs and proposal files (PDF/DOCX/XLSX/CSV) must remain private, malware-free, and tamper-evident.
- **Decision:** Store all documents in **private AWS S3 buckets** (MinIO locally) using server-generated UUID keys, direct client presigned `PUT` uploads (300s), async malware-scan quarantine (`PENDING_UPLOAD -> UPLOADED -> SCANNING -> AVAILABLE / QUARANTINED`), SHA-256 verification, and short-lived presigned `GET` downloads (`60–120s`, `Content-Disposition: attachment`).
- **Alternatives Considered:** Streaming file uploads through NestJS API (memory/bandwidth bottleneck); storing BLOBs in PostgreSQL (bloats DB backups).
- **Consequences:** High scalability and zero public exposure; requires `HeadObject` confirmation and strict authorization checks before signing download URLs.

## ADR-006: Separate Python AI Worker
- **Status:** Accepted
- **Context:** PDF/DOCX/XLSX text extraction, PII sanitization, and structured OpenAI calls are heavy I/O/CPU workloads best suited to Python libraries.
- **Decision:** Deploy a dedicated **Python 3.12+ AI Worker** (with internal FastAPI `/health` & `/metrics`) consuming `ai_jobs` from PostgreSQL and calling OpenAI Structured Outputs via Pydantic models.
- **Alternatives Considered:** Running LLM orchestration inside NestJS Node threads (weaker PDF/document ecosystem and risks blocking API event loop).
- **Consequences:** Clean language-appropriate tooling and independent horizontal scaling; worker must re-verify PostgreSQL authorization/COI/Cover 2 gates before processing.

## ADR-007: PostgreSQL Transactional Outbox & Job Queue
- **Status:** Accepted
- **Context:** Domain mutations (amendments, submissions, notifications, AI requests) must trigger background work reliably without dual-write inconsistencies.
- **Decision:** Use a **PostgreSQL Transactional Outbox (`outbox_events`) and Job Queue (`ai_jobs`)** claimed via `FOR UPDATE SKIP LOCKED` with lease timeouts, exponential backoff, and `DEAD_LETTER` states—avoiding Redis/RabbitMQ/SQS in MVP.
- **Alternatives Considered:** Redis + BullMQ or AWS SQS (adds extra stateful/cloud infrastructure and requires outbox pattern anyway to avoid dual-write gaps).
- **Consequences:** Zero extra queue infrastructure in MVP and 100% atomic consistency between DB state and queued side effects; can migrate high-volume topics to SQS later behind the same outbox interface.

## ADR-008: Logical Bid Sealing (MVP) with Cryptographic Extension Hooks
- **Status:** Accepted (Pending `BD-03` final confirmation for v1.2 roadmap)
- **Context:** GePNIC uses browser Class-III DSC / PKI encryption, whereas modern SaaS procurement platforms prioritize frictionless cross-browser submission in MVP while preserving strict pre-opening secrecy.
- **Decision:** Implement **Logical Sealing** in MVP (`ProposalEnvelope.seal_state`, pre-opening aggregate-count-only APIs, COI gates, Cover 2 lock, private S3 SSE-KMS) while reserving `encryption_scheme` and `cipher_key_envelope` columns for future client-side PKI/DSC support.
- **Alternatives Considered:** Mandatory hardware DSC/PKI in MVP (high UX/browser-extension friction that delays MVP validation).
- **Consequences:** Frictionless MVP user experience with strong access-control guarantees; residual trust on privileged cloud/DB operators documented transparently in [SECURITY_ARCHITECTURE.md](SECURITY_ARCHITECTURE.md).

## ADR-009: Append-Only Audit Event Integrity
- **Status:** Accepted
- **Context:** Procurement disputes and compliance audits require verifiable chronological history of every state change, opening, score, and award.
- **Decision:** Emit `AuditEvent` records inside the exact domain transaction, forbid update/delete methods in `AuditService`, revoke `UPDATE, DELETE` from the app DB role, attach a PostgreSQL `BEFORE UPDATE OR DELETE` trigger, and plan immutable S3 log shipping in Production.
- **Alternatives Considered:** Best-effort async audit logging (risks lost audit events if process crashes after DB commit); external log service only (harder to query per tender).
- **Consequences:** Guaranteed atomic audit completeness; honest acknowledgment that superuser DBA protection relies on IAM isolation and off-box S3 Object Lock shipping.

## ADR-010: OpenAI Data Handling & Zero Data Retention Verification
- **Status:** Accepted (Gated by `BD-05`)
- **Context:** Vendor proposals and unpublished tender drafts contain sensitive commercial data that must not train external models or leak via LLM retention.
- **Decision:** Enforce strict pre-LLM filtering (Cover 2 excluded until `OPENED_FINANCIAL`, contact/bank PII redacted, untrusted-data XML delimiters), use Structured Outputs, and mandate a **pre-deployment OpenAI Zero Data Retention (ZDR) / DPA verification gate** before non-synthetic data is processed.
- **Alternatives Considered:** Self-hosted open-weights LLM (high GPU ops cost in MVP); sending unredacted PDFs directly to standard API endpoints without ZDR verification.
- **Consequences:** High extraction/comparison accuracy with minimal operational burden; Staging/Prod go-live requires verified ZDR org credentials (`BD-05`).
