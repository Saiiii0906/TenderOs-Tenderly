# Tenderly — Product Roadmap & Prioritized Backlog

**Product Name:** Tenderly — Tender & Procurement Management Platform  
**Version:** 1.0 (Phase 1 — Product Planning)  
**Date:** 2026-12-19  
**Companion Document:** [PRD.md](PRD.md)  

---

## 1. Prioritized Development Backlog

Backlog items are prioritized using **P0 (MVP Blocker — required for end-to-end cycle)**, **P1 (MVP Core — required for launch quality, AI intelligence & security)**, and **P2 (Post-MVP Future Enhancements)**.

### 1.1 Epic Overview

| Epic ID | Epic Name | Priority | Target Delivery | Story IDs |
| :- | :--- | :-: | :--- | :--- |
| **EP-01** | Platform Foundation, Auth & Multi-Tenant RBAC | P0 | Phase 2–5 | US-01, US-02, US-03 |
| **EP-02** | UI Design System & Core Workspace Shell | P0 | Phase 3–4 | US-04, US-09, US-11 |
| **EP-03** | Private Document Pipeline & Malware Quarantine | P0 | Phase 6 | US-04, US-10, US-12 |
| **EP-04** | Tender Authoring, Publishing, Q&A & Amendments | P0 | Phase 6 | US-04, US-05, US-06, US-07, US-08 |
| **EP-05** | Public Tender Discovery & Deadline Tracking | P0 | Phase 6–7 | US-09, US-15 |
| **EP-06** | Vendor Workspace, Two-Envelope Proposals & Atomic Cutoff | P0 | Phase 7 | US-10, US-11, US-12, US-13, US-14 |
| **EP-07** | Bid Opening, COI Gate, Evaluation & Award | P0 | Phase 7 | US-16, US-17, US-18, US-19, US-23 |
| **EP-08** | Notifications & Immutable Audit Trail | P1 | Phase 6–7 | US-24, US-25 |
| **EP-09** | Python AI Worker & Three Core AI Capabilities | P1 | Phase 8 | US-20, US-21, US-22 |
| **EP-10** | Security Hardening, E2E Verification & Production Ops | P1 | Phase 9–10 | All MVP E2E Gate |
| **EP-11** | Enterprise Identity, Payments & PKI/DSC Signing | P2 | v1.1 – v1.2 | Post-MVP |
| **EP-12** | Post-Award Contract Execution & ERP Integrations | P2 | v2.0 | Post-MVP |

---

### 1.2 Detailed Prioritized Backlog Items

#### P0 — MVP Critical Path (Must Have to Complete a Procurement Cycle)

| Backlog ID | Epic | Deliverable / Feature | Dependencies | Size | Phase |
| :- | :- | :--- | :--- | :---: | :-: |
| **BL-001** | EP-01 | PostgreSQL + Prisma multi-tenant schema, migrations & Docker Compose local stack | Phase 2 design | M | 5 |
| **BL-002** | EP-01 | AuthN (JWT/session, password hashing, refresh revocation) & org membership guard | BL-001 | M | 5 |
| **BL-003** | EP-01 | 5-role RBAC enforcement + Platform Admin sealed-bid blindness tests | BL-002 | M | 5 |
| **BL-004** | EP-01 | Organization registration, Platform Admin approval/suspension, Org Admin member invites | BL-003 | M | 5 |
| **BL-005** | EP-02 | Navy & teal design tokens, accessible shared UI kit (WCAG 2.2 AA), navigation shell | Phase 3 Stitch | L | 4 |
| **BL-006** | EP-02 | Interactive React routes (catalog, tender editor, vendor workspace, evaluation) | BL-005 | L | 4 |
| **BL-007** | EP-03 | Private S3 presigned upload/download service, SHA-256 checksums, MIME/size checks | BL-001, BL-003 | M | 6 |
| **BL-008** | EP-03 | Async malware scan quarantine gate (`PENDING_SCAN` → `CLEAN`/`QUARANTINED`) | BL-007 | M | 6 |
| **BL-009** | EP-04 | Tender `Draft` CRUD, eligibility criteria & rubric weight validation (`100%`) | BL-004, BL-007 | L | 6 |
| **BL-010** | EP-04 | Tender `Publish` validation (`TenderVersion v1`), public search & pagination | BL-009 | M | 6 |
| **BL-011** | EP-04 | Pre-bid clarifications (anonymized vendor query → public Q&A) | BL-010 | S | 6 |
| **BL-012** | EP-04 | Versioned Amendments (`v2+`), 72h auto-extension rule, Tender `Cancel` | BL-010 | M | 6 |
| **BL-013** | EP-05 | Server-authoritative UTC deadline closure worker (`Published` → `Submission Closed`) | BL-010 | S | 6–7 |
| **BL-014** | EP-06 | Vendor profile & reusable Compliance Document Vault | BL-004, BL-007 | M | 7 |
| **BL-015** | EP-06 | Two-Envelope (`Cover 1` & `Cover 2`) proposal drafts & blind pre-opening isolation | BL-010, BL-014 | L | 7 |
| **BL-016** | EP-06 | Atomic transactional `Submit` (receipt + immutable snapshot) & pre-cutoff `Withdraw`/resubmit | BL-013, BL-015 | M | 7 |
| **BL-017** | EP-07 | Authorized Bid Opening (`Evaluation`), Evaluator assignment & mandatory COI gate | BL-016 | M | 7 |
| **BL-018** | EP-07 | Cover 1 Eligibility Pass/Fail, Technical scoring & Cover 2 unlock for qualified bids | BL-017 | L | 7 |
| **BL-019** | EP-07 | L1 / QCBS Comparative Statement, Award recommendation/override rationale & public Award Notice | BL-018 | M | 7 |

#### P1 — MVP Launch Core (AI Intelligence, Observability, Hardening & Ops)

| Backlog ID | Epic | Deliverable / Feature | Dependencies | Size | Phase |
| :- | :- | :--- | :--- | :---: | :-: |
| **BL-020** | EP-08 | Append-only `AuditEvent` logger across all state/access actions + CSV/JSON export | BL-001 | M | 6–7 |
| **BL-021** | EP-08 | In-app Notification Center + email dispatch (amendments, 48h/24h deadlines, COI, awards) | BL-012, BL-017 | M | 6–7 |
| **BL-022** | EP-09 | Python FastAPI AI worker, durable job queue, idempotency keys, retries & cost tracking | BL-008 | M | 8 |
| **BL-023** | EP-09 | **AI Capability 1:** Tender Summarization with doc/version/page citations & missing-info flags | BL-022, BL-010 | M | 8 |
| **BL-024** | EP-09 | **AI Capability 2:** Eligibility Requirement Extraction with `DRAFT_AI` → human confirmation | BL-022, BL-009 | M | 8 |
| **BL-025** | EP-09 | **AI Capability 3:** Post-opening Proposal Comparison matrix + `[MISSING EVIDENCE]` & COI/envelope guard | BL-022, BL-018 | L | 8 |
| **BL-026** | EP-09 | Prompt-injection defense harness, PII minimization & synthetic AI evaluation suite | BL-023..BL-025 | M | 8 |
| **BL-027** | EP-10 | Threat-model security tests (cross-tenant, sealed bids, late races, XSS upload, a11y, E2E) | BL-001..BL-026 | L | 9 |
| **BL-028** | EP-10 | Staging IaC, private S3 IAM, Cloudflare frontend/DNS config, monitoring, backups & runbook | BL-027 | M | 10 |

#### P2 — Post-MVP Future Enhancements

| Backlog ID | Epic | Deliverable / Feature | Target Release |
| :- | :- | :--- | :---: |
| **BL-029** | EP-11 | Payment gateway integration for Tender Fees & EMD escrow/refund automation | v1.1 |
| **BL-030** | EP-11 | Enterprise SSO (SAML 2.0 / OIDC) & SCIM user provisioning | v1.1 |
| **BL-031** | EP-11 | Blind Technical Evaluation mode (anonymized vendor aliases during Cover 1) | v1.1 |
| **BL-032** | EP-11 | Client-side PKI / Hardware DSC (Class-III) signing & split-key bid opening ceremony | v1.2 |
| **BL-033** | EP-11 | Automated BOQ `.xlsx` formula/outlier check & multi-language document OCR/translation | v1.2 |
| **BL-034** | EP-12 | Post-award Contract authoring, PO issuance, milestone deliverables & invoicing | v2.0 |
| **BL-035** | EP-12 | Reverse auction module & ERP/SAP/NetSuite webhooks and public REST API | v2.0 |

---

## 2. Product Roadmap & Release Milestones

```mermaid
flowchart LR
    M1["Milestone 1: Plan, Arch & UX<br/>(Phases 1–3)"] --> M2["Milestone 2: UI Shell & Core API<br/>(Phases 4–5)"]
    M2 --> M3["Milestone 3: Tenders & Private S3<br/>(Phase 6)"]
    M3 --> M4["Milestone 4: Proposals, Eval & Award<br/>(Phase 7)"]
    M4 --> M5["Milestone 5: Python AI Intelligence<br/>(Phase 8)"]
    M5 --> M6["Milestone 6: QA, Security & Launch<br/>(Phases 9–10 / MVP 1.0)"]
    M6 --> Post["Post-MVP: v1.1 SSO/Payments<br/>v1.2 PKI/DSC · v2.0 Contracts/ERP"]
```

### 2.1 Release Milestones (MVP v1.0 Execution)

| Milestone | Phases | Exit Gate / Acceptance Criteria |
| :--- | :---: | :--- |
| **M1 — Blueprint & Design** | Phases 1–3 | Approved `docs/PRD.md`, `docs/ROADMAP.md`, Phase 2 Architecture/Prisma/OpenAPI specs & threat model, and Phase 3 Stitch design system + `docs/ux.md`. |
| **M2 — App Shell & Auth Foundation** | Phases 4–5 | Responsive React/TypeScript UI with mock data; Node.js/PostgreSQL/Prisma backend with Docker Compose, auth, tenant isolation, and 401/403 negative tests passing. |
| **M3 — Tender Publishing & Files** | Phase 6 | End-to-end tender drafts, private S3 quarantine/scan, public search, Q&A clarifications, versioned amendments with 72h rule, and audit events wired to React UI. |
| **M4 — Full Procurement Cycle (Non-AI)** | Phase 7 | Complete buyer-to-vendor-to-award flow operational: vendor vault, Two-Envelope submissions, atomic deadline cutoff, COI gate, Cover 1 → Cover 2 unlock, scoring & public Award. |
| **M5 — AI Document Intelligence** | Phase 8 | Python worker delivering Tender Summary, Eligibility Extraction, and post-opening Proposal Comparison with citations, `[MISSING EVIDENCE]` flags, and prompt-injection tests passing. |
| **M6 — MVP Release Candidate (v1.0)** | Phases 9–10 | Security threat-model verification, WCAG 2.2 AA & browser E2E suite green, staging deployed with private S3, Cloudflare delivery (private docs excluded from cache), backups verified, and incident runbook ready. |

### 2.2 Post-MVP Roadmap (`v1.1` → `v2.0`)
- **Release v1.1 (Enterprise & Financial Controls):** SSO/SAML, blind technical evaluation mode, tender fee / EMD payment gateway integration, customizable buyer tender templates.
- **Release v1.2 (High-Assurance Public Sector):** Class-III DSC / PKI browser signing & multi-officer key-ceremony decryption (full GePNIC cryptographic parity), BOQ Excel anomaly detection, multi-language support.
- **Release v2.0 (Procure-to-Pay Expansion):** Contract lifecycle & milestone tracking, purchase order/invoicing sync, reverse auctions, and ERP connectors.

---

## 3. Product Success Metrics (MVP Launch KPIs)

| Category | Metric | Target (First 90 Days Post-Launch) |
| :--- | :--- | :--- |
| **Cycle Efficiency** | Time from Tender Draft creation to Publication | < 45 minutes (with AI Eligibility Extraction) |
| **Vendor Experience** | Proposal submission failure rate prior to cutoff (excluding late requests) | < 0.5% |
| **Evaluation Velocity** | Evaluator time to complete Cover 1 compliance review | >= 40% faster vs manual PDF review |
| **AI Trust & Quality** | Percentage of AI-extracted requirements / comparison claims with valid source page citation | >= 95% on benchmark pack |
| **Security & Integrity** | Premature bid disclosures or cross-tenant data leaks | **0** (hard invariant) |
| **Reliability** | Deadline cutoff accuracy & API availability | 100% atomic cutoff accuracy; >= 99.9% uptime |

---

## 4. Phase 2 Readiness Checklist

Phase 2 (**Architecture & Data Design**) is unblocked once the following Phase 1 artifacts are verified:
- [x] Product vision, personas, and 5 core roles defined (`docs/PRD.md`).
- [x] Detailed RBAC & lifecycle-gated permissions matrix verified (`docs/PRD.md` §4).
- [x] Tender, Proposal, and Award state machines documented (`docs/PRD.md` §5).
- [x] Business rules for UTC deadlines, 72h amendments, sealed-bid visibility, COI, and awards specified (`docs/PRD.md` §6).
- [x] All 15 capabilities and 3 AI capabilities specified with evidence & human-review guardrails (`docs/PRD.md` §7).
- [x] MVP vs Future boundary and 25 user stories + E2E acceptance gate defined (`docs/PRD.md` §8–9).
- [x] Risks, assumptions, and open business decisions (`BD-01` through `BD-06`) recorded for Phase 2 confirmation (`docs/PRD.md` §10).
- [x] Prioritized backlog (`BL-001`–`BL-035`) and phased roadmap documented (`docs/ROADMAP.md`).
