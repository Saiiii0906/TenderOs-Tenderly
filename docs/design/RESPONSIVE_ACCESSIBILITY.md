# Tenderly — Responsive Design & WCAG 2.2 AA Accessibility

**Version:** 3.0 (Phase 3)  
**Date:** 2026-12-19  
**Reference Viewports:** Desktop `1440px` · Laptop `1024px` · Tablet `768px` · Mobile `390px`  

---

## 1. Responsive Breakpoint Matrix

| Viewport | Width | Sidebar Behavior | Tables & Matrices | Dialogs & Drawers | Multi-Step Wizard |
| :--- | :-: | :--- | :--- | :--- | :--- |
| **Desktop** | `1440px` | Persistent `256px` left navy rail | Full-width dense tables; sticky left column on Comparison Matrix | Centered dialogs (`560–720px`); `480px` right drawer | Left or horizontal 8-step stepper + 2-column form layout |
| **Laptop** | `1024px` | Collapsible rail (`224px` or icon-rail toggle) | Horizontal scroll container on wide tables (`overflow-x-auto`) with sticky Reference column | Centered dialogs (`90vw` max `680px`) | Compact horizontal stepper + stacked preview rail |
| **Tablet** | `768px` | Slide-over drawer triggered by Topbar hamburger | Compact key-column tables + expandable row detail drawer | `92vw` dialog; full-height side drawer | Compact `"Step 4 of 8"` progress header + single-column fields |
| **Mobile** | `390px` | Full-height slide-over drawer (`>=44px` close target) | **Card stack layout** (zero horizontal table overflow on Catalog/Dashboard/Proposals); Comparison Matrix uses vendor-switcher + horizontal scroll fallback | Full-screen mobile sheet with sticky footer actions | Vertical accordion / single-step view with sticky bottom `Back` / `Save` / `Next` |

### Required Mobile (`390px`) Adaptations
1. **Public Catalog (`0af2d3ebb7954d4389350efcbcfdee42`):** Sticky compact header, full-width search, horizontal scrollable filter chips, stacked tender cards with full-width `View Tender` (`>=44px`).
2. **Tender Detail & Notifications (`af6c7af8e1344911be04b33545834837`):** Stacked header + UTC countdown, Amendment v2 banner, scrollable tabs, bottom Notifications sheet, sticky bottom `Prepare Proposal` CTA.
3. **Buyer/Approver Dashboard & Award Approval Review (`59ee38463cb244b5ad37c2646ff30b60`):** Compact navy top bar, 2×2 KPI tiles, prominent Award Approval card with full-width `Approve Award` / `Reject` buttons (`>=44px`).
4. **Proposal Submission & Receipt (`2e59ca3c926d4783bdb3f15569cbf3a8`):** Stacked v2 acknowledgement, Cover 1 & Cover 2 summaries, Submission Receipt card with copyable SHA-256, sticky `Download Receipt` & `Withdraw Before Cutoff`.

---

## 2. WCAG 2.2 AA Accessibility Specification

### 2.1 Global Accessibility Rules
- **Color Contrast:** Minimum `4.5:1` for normal body/table/button text (`#0F172A` on `#FFFFFF`/`#F8FAFC`, `#FFFFFF` on `#0F172A` sidebar, and **`#0F766E`** (`5.3:1`) for all normal-size white button/badge labels). Under WCAG 2.2 AA, the lower `3:1` large-text threshold applies only at `>= 24px` regular or `>= 18.67px` (`14pt`) bold; `#0D9488` with white text must not be used below those thresholds.
- **Not Color Alone:** Every `Status badge`, `Inline alert`, `Upload state`, and `AI certainty` badge pairs color with explicit text **and** an icon.
- **Keyboard & Focus:** Every interactive element reaches focus in logical DOM order (`Tab`/`Shift+Tab`), with visible `2px` `#0D9488` focus ring (`outline-offset: 2px`) never obscured by sticky headers (`scroll-margin-top: 80px`).
- **Touch Targets:** All mobile controls and desktop checkboxes/icon buttons expose at least `44×44px` hit areas (`24×24px` minimum even on dense desktop table controls per WCAG 2.2 Target Size).
- **Reduced Motion:** Transitions collapse to `0ms` under `@media (prefers-reduced-motion: reduce)`; Skeleton placeholders stop pulsing.

### 2.2 Component-Level Accessibility Requirements

| Component Group | Mandatory ARIA & Keyboard Semantics |
| :--- | :--- |
| **Navigation Shell (`Sidebar`, `Topbar`, `Breadcrumbs`, `Tabs`)** | `<aside aria-label="Workspace navigation">`, `<nav aria-label="Breadcrumb">`, skip-to-content link (`#main-content`), `role="tablist"` with `ArrowLeft`/`ArrowRight` switching and `aria-selected`. |
| **Forms (`Input`, `Textarea`, `Select`, `DatePicker`, `Checkbox`, `Radio`, `Toggle`)** | Explicit `<label htmlFor>`, `aria-required="true"`, `aria-invalid="true"` + `aria-describedby` linking inline error message; `role="switch"` + `aria-checked` on toggles; `fieldset`/`legend` on radio groups. |
| **Tables & Comparison Matrix (`DataTable`, `Pagination`)** | `<th scope="col">` with `aria-sort`, `<th scope="row">` for sticky Criteria column, `aria-current="page"` on active pagination page, keyboard-focusable horizontal scroll region (`tabIndex={0}`). |
| **Overlays (`Dialog`, `ConfirmationDialog`, `Drawer`, `Dropdown`)** | `role="dialog"` + `aria-modal="true"` + `aria-labelledby`, focus moves inside on open, trapped inside overlay, `Esc` closes (unless blocking submit), focus returns to trigger on close. |
| **Async Feedback (`Toast`, `InlineAlert`, `FileUploader`, `AI Panel`)** | `role="status"` (`aria-live="polite"`) for scan/AI polling updates and draft saves; `role="alert"` (`aria-live="assertive"`) for `409 DEADLINE_PASSED`, `Quarantined`, or `403` errors; descriptive `aria-label` on AI citation links. |
