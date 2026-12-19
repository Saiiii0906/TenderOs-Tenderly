# Tenderly — Core User Flows

**Version:** 3.0 (Phase 3)  
**Date:** 2026-12-19  
**Aligned With:** [PRD.md](../PRD.md) · [SYSTEM_ARCHITECTURE.md](../architecture/SYSTEM_ARCHITECTURE.md) · [SCREEN_INVENTORY.md](SCREEN_INVENTORY.md)  

---

## 1. Buyer Flow: Tender Draft → Publish → Clarify → Amend

```mermaid
flowchart TD
    B1["Buyer Dashboard (SCR-05)\n+ Create Tender"] --> B2["Create Tender Wizard (SCR-06)\nSteps 1–8 + Bidding Mode"]
    B2 --> B3["Upload Docs (staging -> clean)\nOptional AI Summary & Eligibility (SCR-19)"]
    B3 -->|"Accept/Edit DRAFT_AI items\nWeights = 100%"| B4["Confirm & Publish (v1)"]
    B4 --> B5["Published Catalog (SCR-02/03)"]
    B5 -->|"Vendor Query"| B6["Clarifications Queue (SCR-08)\nPublish Anonymized Q&A"]
    B5 -->|"Scope/Criteria/Deadline Change"| B7["Issue Amendment v2 (SCR-07)\nEnforce 72h Rule -> Notify Vendors"]
```

---

## 2. Vendor Flow: Vault → Two-Envelope Proposal → Submit / Withdraw / Resubmit

```mermaid
flowchart TD
    V1["Public Catalog / Detail (SCR-02/03)"] -->|"Sign In / Register (SCR-04)"| V2["Vendor Dashboard & Vault (SCR-09)"]
    V2 -->|"Upload Compliance Docs\nSCANNING -> AVAILABLE"| V3["Proposal Workspace (SCR-10)"]
    V3 -->|"Single: COMBINED\nTwo-Envelope: Cover 1 + Cover 2"| V4{"Tender Amended\n(v1 -> v2)?"}
    V4 -->|Yes| V5["Acknowledge v2 Banner"] --> V6["Pre-Submit Checklist (SCR-11)"]
    V4 -->|No| V6
    V6 -->|"Idempotency-Key + clock_timestamp < cutoff"| V7["Immutable Receipt (SCR-11)\nRCPT-... + SHA-256"]
    V7 -->|"Before Cutoff Only"| V8["Withdraw Submission -> Revise Draft -> Resubmit"]
    V7 -->|"At/After Cutoff"| V9["Deadline Passed (Locked)"]
```

---

## 3. Evaluator & Officer Flow: Opening → COI → Cover 1 → Qualify → Cover 2 → Award

```mermaid
flowchart TD
    E1["Tender Submission Closed\nOfficer Opens Bids (SCR-05)"] -->|"SINGLE"| E2S["Unlock COMBINED\n(OPENED_COMBINED)"]
    E1 -->|"TWO_ENVELOPE"| E2T["Unlock Cover 1 Only\n(OPENED_TECHNICAL; Cover 2 Sealed)"]
    E2S --> E3["Evaluator Queue & COI Gate (SCR-12)"]
    E2T --> E3
    E3 -->|"DECLARED_CONFLICT"| E4["Recused (403 Permanent Lock)"]
    E3 -->|"NO_CONFLICT"| E5["Scoring & AI Comparison (SCR-13 / SCR-20)\nPeer scores hidden until submit"]
    E5 --> E6["Technical Qualification Gate (SCR-14)\nTECH_QUALIFIED vs TECH_DISQUALIFIED"]
    E6 -->|"TWO_ENVELOPE"| E7["Unlock Cover 2 for Qualified Only\n(OPENED_FINANCIAL)"]
    E6 -->|"SINGLE"| E8["Comparison Matrix L1 / QCBS (SCR-15)"]
    E7 --> E8
    E8 --> E9["Award Decision (SCR-16)\nRecommended -> Approved (Single/Dual) -> Published"]
```

---

## 4. Governance & AI Human-in-the-Loop Flow

- **Organization Onboarding:** Applicant registers Buyer/Vendor org (`SCR-04`) → `PENDING_VERIFICATION` → `Platform Administrator` approves on Governance Console (`SCR-18`, strictly blind to private bids/drafts) → `Organization Administrator` configures `award_approval_mode` & invites team (`SCR-17`).
- **AI Lifecycle Recovery:** Any AI job (`SCR-19`, `SCR-20`) polls through `QUEUED` → `PROCESSING` → `NEEDS_REVIEW` → `COMPLETED` (after human Accept/Override). On `FAILED`, UI never blocks procurement—evaluators/officers proceed manually or trigger an authorized `Retry Job`.
- **Organization Switching & Session Expiry:** Switching orgs via Topbar (`SCR-00`) calls `/auth/refresh`, wipes client query cache, and routes to the active role's workspace; expired sessions trigger a clear re-authentication dialog without leaking cached tenant views.
