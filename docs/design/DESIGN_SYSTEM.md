# Tenderly — Design System Specification

**Version:** 3.0 (Phase 3 — Visual Direction, Tokens & Component Specifications)  
**Date:** 2026-12-19  
**Stitch Design System:** `assets/2145528468340565853` (*Tenderly Enterprise Procurement System*)  
**CSS Reference:** [tokens.css](../../design/assets/tokens.css)  
**Reference Specimen:** [01-design-system-shell.png](../../design/assets/01-design-system-shell.png) · [design-system-shell.reference.html](../../design/assets/design-system-shell.reference.html)  

---

## 1. Visual Direction & Brand Principles

Tenderly is a calm, high-precision enterprise procurement workspace built on the principle **"AI assists, humans decide."**
- **Aesthetic Rules:** Deep navy navigation (`#0F172A`), crisp teal primary actions (`#0D9488`), off-white page canvas (`#F8FAFC`), pure white content cards (`#FFFFFF`), 1px neutral borders (`#E2E8F0`), restrained elevation, tabular numeric typography, and dense but scannable tables.
- **Anti-Patterns Explicitly Avoided:** No decorative gradients, no oversized hero KPI widgets, no space-wasting illustrations, no icon-only ambiguous actions, and no tiny sub-12px body text.

---

## 2. Design Tokens

### 2.1 Color Tokens

| Token Role | CSS Custom Property | Hex Value | Usage |
| :--- | :--- | :--- | :--- |
| **Primary** | `--color-primary` | `#0D9488` | Primary CTAs (*Publish Tender*, *Submit Proposal*, *Approve Award*), active tabs |
| **Primary Hover** | `--color-primary-hover` | `#0F766E` | Hover/pressed states for primary buttons & links |
| **Navigation** | `--color-nav-bg` / `--color-nav-surface` | `#0F172A` / `#1E293B` | Left workspace sidebar & active sidebar item |
| **Background** | `--color-bg` | `#F8FAFC` | Application page canvas |
| **Surface** | `--color-surface` | `#FFFFFF` | Cards, data tables, modals, top bar |
| **Border** | `--color-border` / `--color-border-strong` | `#E2E8F0` / `#CBD5E1` | Card dividers, input borders, table row separators |
| **Text Primary** | `--color-text-primary` | `#0F172A` | Headings, table titles, primary values |
| **Text Secondary** | `--color-text-secondary` | `#475569` | Helper labels, metadata, timestamps |
| **Success** | `--color-success` / `--color-success-bg` | `#059669` / `#ECFDF5` | `Published`, `Available`, `Selected`, `COI Cleared` |
| **Warning** | `--color-warning` / `--color-warning-bg` | `#D97706` / `#FFFBEB` | `Needs Review`, `Amendment 72h Notice`, `Closing <72h` |
| **Error** | `--color-error` / `--color-error-bg` | `#DC2626` / `#FEF2F2` | `Quarantined`, `Rejected`, `Cancelled`, `Recused`, validation errors |
| **Information** | `--color-info` / `--color-info-bg` | `#0284C7` / `#F0F9FF` | `Evaluation`, `Scanning`, `Locked Envelope`, `AI Advisory` |
| **Focus** | `--color-focus-ring` | `#0D9488` | 2px outer focus ring (`0 0 0 2px #fff, 0 0 0 4px #0D9488`) |

### 2.2 Typography Tokens

| Level | CSS Variable | Family | Size / Line Height | Weight | Notes |
| :--- | :--- | :--- | :--- | :-: | :--- |
| **Font Family** | `--font-heading`, `--font-body`, `--font-mono` | IBM Plex Sans / Inter / JetBrains Mono | — | — | Loaded via Google Fonts / self-hosted `@fontsource` |
| **Display Heading** | `--text-display-size` | `--font-heading` | `32px / 40px` | `700` | Public landing hero only |
| **Page Heading** | `--text-page-size` | `--font-heading` | `24px / 32px` | `600` | Workspace H1 page titles |
| **Section Heading** | `--text-section-size` | `--font-heading` | `18px / 26px` | `600` | Card & wizard section titles |
| **Body** | `--text-body-size` | `--font-body` | `14px / 22px` | `400/500` | Forms, alerts, descriptions |
| **Small Text** | `--text-small-size` | `--font-body` | `12px / 18px` | `500` | Captions, badges, helper errors |
| **Table Text** | `--text-table-size` | `--font-body` | `13px / 20px` | `400/600` | Dense tables (`th` uppercase `11–12px`) |
| **Numeric Values** | `font-variant-numeric: tabular-nums` | `--font-mono` / `--font-body` | Inherited | `500/600` | UTC timestamps, tender refs, currency, scores, SHA-256 |

### 2.3 Spacing, Layout, Radius, Elevation & Motion Tokens
- **Spacing Scale:** 4px base (`--space-1: 4px`, `--space-2: 8px`, `--space-3: 12px`, `--space-4: 16px`, `--space-5: 20px`, `--space-6: 24px`, `--space-8: 32px`, `--space-10: 40px`).
- **Page Padding:** `24px` desktop (`16px` mobile); **Card Padding:** `20px`; **Form Spacing:** `16px` vertical gap; **Table Density:** `10px 12px` cell padding (`44px` minimum row height).
- **Border Radius:** `--radius-sm: 4px` (badges/checkboxes), `--radius-md: 8px` (buttons, inputs, cards), `--radius-lg: 12px` (modals/drawers), `--radius-full: 9999px` (status pills).
- **Shadows:** Restrained (`--shadow-sm` cards, `--shadow-md` dropdowns/popovers, `--shadow-lg` modals/drawers).
- **Breakpoints:** Mobile `390px` (`< 768px`), Tablet `768px` (`768px–1023px`), Laptop `1024px` (`1024px–1439px`), Desktop `1440px` (`>= 1440px`).
- **Icon Sizing:** `16px` inline/badges, `20px` nav/buttons, `24px` section headers.
- **Motion Duration:** `--duration-fast: 120ms`, `--duration-base: 180ms`; collapses to `0ms` under `prefers-reduced-motion: reduce`.
- **Focus Indicators:** Mandatory `--focus-ring` visible on `:focus-visible` across every interactive element.

---

## 3. Shared Component Specifications (33 Components)

Every interactive component implements **Default**, **Hover**, **Focus (`:focus-visible`)**, **Disabled** (`opacity: 0.55; cursor: not-allowed`), **Loading** (spinner / `aria-busy`), and **Error** (`--color-error` border + `aria-invalid` + message) states where applicable.

| # | Component | Purpose & Key Anatomy | Interactive States & Rules |
| :- | :--- | :--- | :--- |
| 1 | **Primary button** | Solid `#0D9488`, `#FFFFFF` text, `8px` radius, min height `40px` (`44px` mobile) | Default, Hover (`#0F766E`), Focus ring, Disabled, Loading (inline spinner + label preserved) |
| 2 | **Secondary button** | `#FFFFFF` fill, `1px #CBD5E1` border, `#0F172A` text | Default, Hover (`#F1F5F9`), Focus ring, Disabled, Loading |
| 3 | **Destructive button** | `#DC2626` fill (or outline for secondary destructive), `#FFFFFF` text | Default, Hover (`#B91C1C`), Focus ring, Disabled, Loading; always paired with Confirmation Dialog for irreversible actions |
| 4 | **Icon button** | Square `36px`/`44px` target, explicit `aria-label` + tooltip (never unlabeled) | Default, Hover (`#F1F5F9`), Focus ring, Disabled |
| 5 | **Text input** | `40px` height, `1px #CBD5E1`, clear `<label>`, optional monospace for numeric/IDs | Default, Hover, Focus (`#0D9488` border + ring), Disabled (`#F1F5F9`), Error (`#DC2626` border + `aria-describedby` inline text) |
| 6 | **Textarea** | Min height `96px`, character counter (e.g., min 20/30 chars for cancel/override) | Default, Hover, Focus, Disabled, Error |
| 7 | **Select** | Native accessible or Radix/Headless listbox with chevron and search option | Default, Hover, Focus, Disabled, Error |
| 8 | **Search field** | Input + leading search icon + clear (`X`) button + `300ms` debounce | Default, Hover, Focus, Loading (inline spinner during query) |
| 9 | **Date and time picker** | UTC date + time input displaying explicit `UTC` badge + local timezone helper hint | Default, Hover, Focus, Disabled, Error (`past date` / `72h rule unmet`) |
| 10 | **Checkbox** | `18px` visual box inside `44px` hit area, `#0D9488` checked fill | Default, Hover, Focus, Disabled, Error (e.g., required v2 acknowledgement) |
| 11 | **Radio button** | `18px` ring + card-radio variant for Bidding Mode & COI choice | Default, Hover, Focus, Disabled, Error |
| 12 | **Toggle** | Accessible `role="switch"` with state text label (*Enabled/Disabled*) | Default, Hover, Focus, Disabled, Loading |
| 13 | **Status badge** | Pill combining icon + text + tinted background (Tender, Proposal, File, AI, COI states) | Non-interactive; **never relies on color alone** |
| 14 | **Data table** | Sticky `th`, sortable headers (`aria-sort`), `tabular-nums`, horizontal scroll wrapper | Loading (skeleton rows), Empty (Empty state), Row hover, Keyboard row focus |
| 15 | **Pagination** | `"Showing X–Y of Z"` + Prev/Page/Next buttons (`aria-current="page"`) | Default, Hover, Focus, Disabled (first/last page) |
| 16 | **Filter bar** | Horizontal flex/wrap bar with Search, Select filters, Date range, Clear Filters | Responsive wrap/drawer on mobile; active filter count badge |
| 17 | **Tabs** | Underline `2px #0D9488` active tab, `role="tablist"` keyboard arrow navigation | Default, Hover, Focus, Disabled (e.g., locked tab), Badge count |
| 18 | **Breadcrumbs** | `<nav aria-label="Breadcrumb">` with `/` separator & truncated current page | Default, Hover link, Focus |
| 19 | **Sidebar** | `256px` `#0F172A` rail on desktop; slide-over drawer `<1024px` | Active link (`#1E293B` + teal left bar), Hover, Focus, Role-filtered items |
| 20 | **Top navigation** | `64px` `#FFFFFF` bar: Org Switcher, Breadcrumbs/Title, Notifications, User Menu | Responsive collapse; `1px #E2E8F0` bottom border |
| 21 | **Dropdown menu** | Floating `#FFFFFF` menu (`--shadow-md`), keyboard arrow + `Esc` support | Default, Hover item, Focus item, Disabled item |
| 22 | **Dialog** | Centered modal (`max-w-lg`/`2xl`), focus trap, `Esc` to close, backdrop dim | Loading (blocking submit), Error inline banner |
| 23 | **Confirmation dialog** | Explicit risk summary + typed/checked confirmation for Publish, Cancel, Withdraw, Revoke | Primary or Destructive CTA + Loading state preventing double click |
| 24 | **Drawer** | Right-anchored `480px–640px` panel for AI Evidence excerpts, Notifications, Audit details | Focus trap, `Esc` close, scrollable body |
| 25 | **Toast** | Non-blocking top-right notification (`aria-live="polite"`) for draft saves/copies | Info/Success/Warning/Error variants; auto-dismiss + close button |
| 26 | **Inline alert** | Full-width contextual banner (`1px` semantic border + icon + action link) | Used for `Amendment v2`, `72h Rule`, `Cover 2 Locked`, `AI Advisory`, `403` |
| 27 | **Empty state** | Concise icon + clear explanation + single primary recovery action | Never blank tables; distinguishes "no results for filter" vs "no items yet" |
| 28 | **Skeleton** | Neutral `#E2E8F0` pulse/static placeholder matching final table/card geometry | Respects `prefers-reduced-motion: reduce` (static muted tone) |
| 29 | **Progress indicator** | Determinate bar (S3 upload `%`, evaluation scoring `2/3`) & stepper (`1..8`) | Includes numeric text (`75%` or `Step 4 of 8`) |
| 30 | **File uploader** | Dropzone + Browse button + MIME (`pdf,docx,xlsx,csv`) & `25 MB` client pre-check | Idle, Drag-over, Uploading (`%`), Error (bad MIME/size), Disabled |
| 31 | **Document list** | File rows showing name, version, SHA-256 snippet, Scan status badge, Download/Retry | `PENDING_UPLOAD`, `UPLOADED`, `SCANNING`, `AVAILABLE`, `QUARANTINED`, `REJECTED` |
| 32 | **Timeline** | Vertical chronological rail with UTC timestamps, actor, role, and version pill | Used for Tender milestones, Version history, and Immutable Audit Trail |
| 33 | **AI evidence panel** | `"AI Assists, Humans Decide"` card/drawer with clickable `doc/version/page/section` chips, `[MISSING EVIDENCE]` badge, and human review actions | `QUEUED`, `PROCESSING`, `NEEDS_REVIEW`, `COMPLETED`, `FAILED` (with manual fallback/Retry) |
