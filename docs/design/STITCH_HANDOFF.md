# Tenderly — Stitch MCP Design Handoff

**Version:** 3.0 (Phase 3)  
**Date:** 2026-12-19  
**Target Stack:** React 18+ · TypeScript · Vite · React Router · TanStack Query · React Hook Form + Zod  

---

## 1. Stitch MCP Connection & Project Summary

- **Connection Status:** **Connected & Active** (`StitchMCP` MCP server).
- **Project Title:** `Tenderly — Tender & Procurement Management Platform`
- **Project Resource:** `projects/9413360732855173637`
- **Design System Asset:** `assets/2145528468340565853` (*Tenderly Enterprise Procurement System* — Light mode, `IBM_PLEX_SANS` + `INTER`, `ROUND_EIGHT`, `#0D9488` primary, `#0F172A` secondary navy, `#F8FAFC` neutral background).
- **Screens Generated:** **25 screens** across all 7 batches (21 Desktop `1440px` + 4 Mobile `390px`), tracked in [stitch-manifest.json](../../design/assets/stitch-manifest.json).
- **Confidentiality:** Synthetic data only (*Northstar Public Transit Authority*, *Metro Water & Power Utility*, *Apex CleanGrid Systems*, *TND-2026-104*); zero real vendor, procurement, or credential data sent to Stitch.

---

## 2. Batch Generation Log (Batches 1–7)

| Batch | Focus | Generated Stitch Screen IDs |
| :-: | :--- | :--- |
| **1** | Design System, Shell & Shared Components | `0d7906884a4545a994c53fdd06397e86` |
| **2** | Public Landing, Catalog, Tender Detail, Auth + Mobile Catalog & Detail | `e056f0b0bb8647fc9925b08416fa3f43`, `6524a7dbc9bf4662837cb9496893099a`, `4badca25e4254cc78c6ce4baaff94be4`, `00a606d5f81a408fbcbc614492d52c7d`, `0af2d3ebb7954d4389350efcbcfdee42` (M), `af6c7af8e1344911be04b33545834837` (M) |
| **3** | Buyer Dashboard, Create Tender Wizard, Amendment (72h), Clarifications & Audit | `4fa2bd68e38742c88f3dafbbb44e1895`, `8e61c08b72664481b9a8dc101af5d17c`, `5b11af56f93a4cdc9bcc1de420bcb2b1`, `162b4642a09940348917ce6c00df7717` |
| **4** | Vendor Dashboard & Vault, Two-Envelope Proposal, Submission Receipt & Mobile | `7d557a07171a453e8d38e8868e46b82a`, `cfbd9899cf1747b1ae31280c478f200f`, `618a49f3613348fda54cd463d6cfd615`, `2e59ca3c926d4783bdb3f15569cbf3a8` (M) |
| **5** | Evaluator Queue & COI Gate, Cover 1 Scoring, Tech Qual & Cover 2, Comparison Matrix | `dea89c0e416d41a68c086efb27aa9fb3`, `f5d210780ef14b6a880d67d98cde28ce`, `f256e27739f74162aa97c1d803186b3a`, `91937219a00a46a8af79d3ffc23d75ea` |
| **6** | Award Workflow (`DUAL_APPROVAL`), Org Admin, Platform Admin & Mobile Approval | `211ecc09a53946778a1730e77f744d5a`, `a7b50bd7d7a946ad8f24c3f0c9bc983b`, `e56df6d475f44d38b097d0853b2f4ba6`, `59ee38463cb244b5ad37c2646ff30b60` (M) |
| **7** | AI Summary, Eligibility Extraction, AI Proposal Comparison & Job States | `b71b10b9b7884663bdb0c88f1a56d32b`, `3921a31fffd84310ab373c6a8cf45181` |

---

## 3. Exported Design Assets (`design/assets/`)

- [tokens.css](../../design/assets/tokens.css) — CSS custom properties for colors, typography, spacing, borders, focus rings, and reduced motion.
- [stitch-manifest.json](../../design/assets/stitch-manifest.json) — Machine-readable catalog of all 25 Stitch screen IDs and resource URIs.
- [design-system-shell.reference.html](../../design/assets/design-system-shell.reference.html) — Reference HTML/CSS layout for the workspace shell and component specimen (treat as visual reference only; build modular React + TypeScript components in Phase 4).
- Representative Visual Snapshots: [01-design-system-shell.png](../../design/assets/01-design-system-shell.png), [06-buyer-dashboard.png](../../design/assets/06-buyer-dashboard.png), [19-platform-admin-console.png](../../design/assets/19-platform-admin-console.png).

---

## 4. Visual Inspection Deltas & Phase 4 Implementation Rules

During direct visual inspection of the exported Stitch renders, the following adjustments were identified for Phase 4 React implementation:
1. **Buyer Dashboard Table Width (`06-buyer-dashboard.png`):** In the side-by-side render, the rightmost columns (`SUBMITTED`, `STATUS`, `ACTIONS`) clipped slightly at `1440px`. **Phase 4 Rule:** Place the Buyer Tender Management table full-width above the 2-column `Upcoming Deadlines (<72h)` + `Recent Audit Activity` cards.
2. **Primary Button WCAG AA Contrast:** Stitch used `#0D9488` on primary buttons (`3.7:1` with white text, which fails AA for normal-size text including `16px` bold). **Phase 4 Rule:** Use `#0F766E` (`--color-primary-hover`, `5.3:1` contrast with `#FFFFFF`) for all normal-size (`< 18.67px` bold / `< 24px` regular) white button labels; allow `#0D9488` with white text only on large bold text (`>= 18.67px` / `14pt` bold or `>= 24px` regular), while reserving `#0D9488` for borders, focus rings, and large accents.
3. **Sidebar Navy Consistency (`01-design-system-shell.png`):** Ensure the React `WorkspaceShell` sidebar consistently renders `#0F172A` (`--color-nav-bg`, matching `19-platform-admin-console.png`) across all workspaces.
4. **Contract-Aligned Labels:** Use `25 MB` / `pdf, docx, xlsx, csv` in the File Uploader (matching `API_CONTRACT.md`), `TENDER_SUMMARY` / `ELIGIBILITY_EXTRACTION` / `PROPOSAL_COMPARISON` + OpenAI model names (`gpt-4o-*`) in Platform Admin AI Telemetry (`SCR-18`), and raw `EvaluationResult.technicalScore` (`90.00`) in the Comparison Matrix (`SCR-15`) per `SYSTEM_ARCHITECTURE.md` §8.1.

---

## 5. Phase 4 React + TypeScript + Vite Implementation Priorities

1. **Priority 1 — Foundation (`src/styles/`, `src/components/`, `src/layouts/`, `src/routes/`):** Load `tokens.css`, build accessible `WorkspaceShell`, `PublicShell`, `Button`, `StatusBadge`, `DataTable`, `Dialog`, `ConfirmationDialog`, `FileUploader`, `InlineAlert`, and `ProtectedRoute`/`RoleRoute`.
2. **Priority 2 — Public & Auth (`features/catalog/`, `features/auth/`):** Landing, searchable/paginated Catalog, Tender Detail (Tabs, Amendments, Q&A, Award Notice), Login/MFA/Org Registration.
3. **Priority 3 — Buyer & Vendor Workspaces (`features/buyer/`, `features/vendor/`):** Buyer Dashboard, 8-step Create Tender Wizard, 72h Amendment diff, Clarifications, Vendor Vault (`SCANNING`/`AVAILABLE`/`QUARANTINED`), Two-Envelope Proposal Workspace, Receipt & Withdraw.
4. **Priority 4 — Evaluation, Awards, Admin & AI (`features/evaluation/`, `features/admin/`, `features/ai/`):** COI Gate, Cover 1/2 scoring, Tech Qualification, L1/QCBS Matrix, Single/Dual Award Approval, Org & Platform Admin (Blindness enforced), AI Summary/Eligibility/Comparison panels.
