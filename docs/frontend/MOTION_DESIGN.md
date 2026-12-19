# Tenderly Motion Design System

Implemented with **Motion for React** (`motion/react`) + GPU-composited transforms/opacity rules (`src/components/motion/motionTokens.ts` and `MotionPrimitives.tsx`).

## 1. Calibrated Motion Tokens (`motionTokens.ts`)

| Token Group | Values | Purpose |
| --- | --- | --- |
| `MOTION_DURATIONS` | `instant: 0.1s`, `micro: 0.15s`, `component: 0.21s`, `page: 0.24s`, `hero: 0.48s` | Immediate workspace transitions vs deliberate hero storytelling |
| `MOTION_EASING` | `standard: [0.22, 1, 0.36, 1]`, `smooth: [0.4, 0, 0.2, 1]` | Deceleration curves for overlays and drawers |
| `MOTION_DISTANCES` | `pageY: 6px`, `cardY: 8px`, `drawerX: 24px`, `staggerStep: 0.04s` | Restrained offsets avoiding layout shifts |
| `MOTION_SPRINGS` | `snappy (420/32)`, `gentle (300/28)` | Subtle interactive tactile responsiveness |

## 2. Motion Primitives (`MotionPrimitives.tsx`)

- **`TenderlyMotionProvider`:** Wraps the app root with `<MotionConfig reducedMotion="user">`, automatically respecting OS `prefers-reduced-motion: reduce`.
- **`PageTransition`:** Non-blocking route entry fade + `6px` upward reveal (`opacity` + `y` only; never delays workspace navigation with exit locks).
- **`StaggerContainer` / `StaggerItem`:** Orchestrates initial KPI grid reveal (`0.04s` step) without continuously animating numeric counters.
- **`AiProcessingIndicator`:** Visualizes truthful backend job lifecycle states (`QUEUED`, `PROCESSING`, `NEEDS_REVIEW`, `COMPLETED`, `FAILED`) with a sequential multi-stage pipeline and restrained teal ring—never fabricating fake percentages.
- **`HeroWorkflowGraphic`:** Lightweight interactive vector/DOM diagram illustrating the four sealed procurement stages (*Tender Published -> Vendor Proposals -> Evaluation -> Award*).

## 3. Reduced Motion & Accessibility Safeguards

- `global.css` sets `@media (prefers-reduced-motion: reduce)` fallbacks disabling smooth scrolling and keyframe spin/shimmer loops.
- `MotionConfig reducedMotion="user"` ensures transitions collapse cleanly when tested under Playwright `emulateMedia({ reducedMotion: 'reduce' })`.
- No infinite decorative loops distract operators on data-dense evaluation or table views.
