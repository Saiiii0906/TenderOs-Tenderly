# Tenderly Frontend Testing & Accessibility Verification

## 1. Test Pyramid Coverage

| Suite | Tooling | Location | Focus |
| --- | --- | --- | --- |
| Unit Tests | Vitest | `apps/web/tests/unit/core.test.ts` | Decimal currency formatters, UTC countdowns, weight sum checks (`100.00%`), 72h rule, upload limits (`25 MB`), SoD, motion tokens, mock Platform Admin blindness & scenario modes |
| Component Tests | Vitest + React Testing Library | `apps/web/tests/unit/components.test.tsx` | `Button`, `ConfirmationDialog`, `DataTable`, `FilterBar`, `StatusBadge`, `WorkflowStepper`, `FileUploader`, `DocumentList`, `AiEvidencePanel`, `ProtectedRoute`/`RoleRoute` |
| Integration Tests | Vitest + RTL | `apps/web/tests/integration/workflows.test.tsx` | Org switching cache clear, Tender wizard draft+publish, Vendor amendment acknowledgement & submission receipt, COI gate, Award SoD dual approval, Platform Admin blindness |
| End-to-End & A11y | Playwright + `@axe-core/playwright` | `apps/web/tests/e2e/procurement.spec.ts` | 7 specs covering all 10 user journeys, WCAG 2.2 AA axe scans, `prefers-reduced-motion: reduce`, zero horizontal overflow across `1440px`, `1024px`, `768px`, `390px` |

## 2. Accessibility Targets (WCAG 2.2 AA)

- **Landmarks & Skip Link:** `WorkspaceShell` and `PublicShell` render `<header>`, `<nav>`, `<main id="main-content">`, and skip links.
- **Dialogs & Drawers:** Focus moves into open dialogs, Escape closes reliably, and triggers regain focus on close.
- **Keyboard & Focus Rings:** Focus outlines (`--focus-ring` teal ring) remain visible across all controls; `SearchField` clear button enlarged to `28x28px` to satisfy WCAG 2.5.8 target size.
- **Color Contrast:** Zero serious/critical axe-core violations across Landing (`1440px`), Public Catalog (`1440px`), Buyer Dashboard (`1440px`), Evaluation Workspace (`1440px`), and Platform Admin Console (`1440px`).
- **Reduced Motion:** `MotionConfig reducedMotion="user"` and CSS media queries verified under Playwright `reducedMotion: 'reduce'`.
