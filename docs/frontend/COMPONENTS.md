# Tenderly Design System & Reusable Component Inventory

Implements the Phase 3 Stitch visual architecture (`projects/9413360732855173637`) across CSS custom properties in `apps/web/src/styles/tokens.css` and 33 reusable components.

## 1. Design Tokens (`src/styles/tokens.css`)

| Category | Token | Value | Usage |
| --- | --- | --- | --- |
| Brand Navy | `--color-nav-bg` / `--color-nav-bg-hover` | `#0F172A` / `#1E293B` | Sidebar, Public Footer, Auth Governance Panel |
| Primary CTA | `--color-primary` / `--color-primary-hover` | `#0F766E` / `#115E59` | WCAG AA (`5.4:1+` white text) primary buttons & links |
| Accent / Focus | `--color-accent` / `--color-focus-ring` | `#0D9488` | Active tabs, focus outlines, AI borders |
| Neutrals | `--color-bg`, `--color-surface`, `--color-border` | `#F8FAFC`, `#FFFFFF`, `#E2E8F0` | Page canvas, cards, hairline separators |
| Semantic | `--color-success`, `--color-warning`, `--color-error`, `--color-info` | `#047857`, `#B45309`, `#B91C1C`, `#0369A1` | Validated >= `4.5:1` contrast via axe-core WCAG 2.2 AA |
| Typography | `--font-heading`, `--font-body`, `--font-mono` | IBM Plex Sans, Inter, JetBrains Mono | Tabular numerals (`font-variant-numeric: tabular-nums`) on currency, timestamps, scores |

> **WCAG Contrast Fix Applied During Phase 4 QA:** `--color-error` on `#FEF2F2` badge surfaces was darkened from `#DC2626` (`4.41:1`) to `#B91C1C` (`5.9:1`), and the dark-navy footer `Back to top` control was styled light-on-dark (`#F8FAFC` on `#1E293B`) so all axe WCAG 2.2 AA contrast rules pass. `SearchField`'s clear button was also sized to `28x28px` to clear WCAG 2.5.8 target-size requirements.

## 2. Reusable Components (33)

- **Core Controls (`src/components/ui/index.tsx`):** `Button`, `IconButton`, `TextInput`, `Textarea`, `Select`, `SearchField`, `Checkbox`, `RadioGroup`, `DateTimeField`, `StatusBadge` (with `tenderStatusTone` mapper).
- **Navigation (`src/components/navigation/index.tsx`):** `Tabs`, `Breadcrumbs`, `Sidebar` (collapsible desktop + mobile `272px` drawer), `OrgSwitcher`, `UserMenu`, `Topbar`.
- **Feedback & Overlays (`src/components/feedback/index.tsx`):** `InlineAlert`, `EmptyState`, `Skeleton`, `ProgressIndicator`, `Dialog` (focus-trapped with Escape close & focus restoration), `ConfirmationDialog`, `Drawer`, `ToastRegion`, `FileUploader` (drag-and-drop + keyboard upload + 25 MB policy validation).
- **Data Display (`src/components/data-display/index.tsx`):** `DataTable` (sortable headers, mobile responsive layout, loading skeletons), `FilterBar`, `Pagination`, `DocumentList` (malware scan state pills + expiry alerts), `Timeline`, `AiEvidencePanel` (citation inspection + `AI assists, humans decide` badge), `WorkflowStepper`, `DeadlineIndicator`.

Every interactive control renders distinct visual states (`default`, `hover`, `focus-visible`, `disabled`, `loading`, and `error` where applicable) and conveys status via both icon and text rather than color alone.
