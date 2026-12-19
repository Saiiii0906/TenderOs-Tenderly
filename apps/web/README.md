# Tenderly Web Frontend (`apps/web`)

Interactive React 19 + TypeScript + Vite frontend for **Tenderly — Multi-Organization Tender & Procurement Management Platform**.

> **Development Mock Mode Notice:** Phase 4 operates exclusively against a stateful in-memory typed mock adapter (`src/services/mock/mockApiClient.ts`) using synthetic data. No production backend, AWS S3 bucket, or OpenAI calls are connected in Phase 4. Authentication, bid sealing, deadline enforcement, and tenant boundaries in this frontend are UI demonstrations only; authoritative enforcement moves to the NestJS + PostgreSQL backend in Phase 5.

## Quick Start

```bash
cd apps/web
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. Navigate to `/login` to pick any of the five quick-fill development personas.

## Available Scripts

- `npm run dev` — Start Vite dev server on port 5173
- `npm run build` — Run `tsc -b` and Vite production bundle (`dist/`)
- `npm run typecheck` — Run strict TypeScript checking (`tsc -b --noEmit`)
- `npm run lint` — Run ESLint across `src/` and `tests/`
- `npm run format:check` / `npm run format` — Check or format with Prettier
- `npm test` — Run Vitest unit, component, and integration tests
- `npm run test:e2e` — Run Playwright E2E + `@axe-core/playwright` WCAG 2.2 AA accessibility suite

## Documentation Index

- [Frontend Setup & Docker](../../docs/frontend/FRONTEND_SETUP.md)
- [Design System & 33 Components](../../docs/frontend/COMPONENTS.md)
- [Motion Design System](../../docs/frontend/MOTION_DESIGN.md)
- [Typed Mock API & Phase 5 Swap Guide](../../docs/frontend/MOCK_API.md)
- [Testing & Accessibility Verification](../../docs/frontend/TESTING.md)
- [Phase 4 Review & Visual QA](../../docs/frontend/PHASE_4_REVIEW.md)
