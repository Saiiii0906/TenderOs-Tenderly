# Tenderly — Multi-Organization Tender & Procurement Management Platform

Tenderly is an enterprise-grade, multi-tenant eProcurement platform where buying organizations publish tenders, vendors submit sealed proposals, evaluators assess bids under Conflict of Interest (COI) gates, and authorized officers approve and publish awards—supported by grounded AI document intelligence where **AI assists, humans decide**.

---

## Preview

> **Live Demo (Ephemeral ngrok HTTPS Tunnel):** [https://unmatched-clustered-unworldly.ngrok-free.dev](https://unmatched-clustered-unworldly.ngrok-free.dev)  
> *Note: External visitors on free-tier ngrok will see ngrok's one-click **Visit Site** interstitial. See [NGROK_DEMO.md](docs/deployment/NGROK_DEMO.md) for startup, shutdown, and credential rotation.*

<p align="center">
  <img src="webapp_demo/preview.gif" alt="Tenderly App Auto-Scrolling Preview (Landing, Sign-In, Organization Onboarding, Buyer Dashboard)" width="900" />
</p>

<p align="center">
  <sub>Auto-scrolling preview across Light &amp; Dark themes • Click any screen below to inspect full-resolution captures</sub>
</p>

| 1. Landing (Light Mode) | 2. Landing (Dark Mode) | 3. Sign-In Workspace | 4. Organization Onboarding | 5. Buyer Dashboard |
| :---: | :---: | :---: | :---: | :---: |
| [<img src="webapp_demo/1.png" alt="Landing Page Light Mode" width="170" />](webapp_demo/1.png) | [<img src="webapp_demo/2.png" alt="Landing Page Dark Mode" width="170" />](webapp_demo/2.png) | [<img src="webapp_demo/3.png" alt="Sign-In Page" width="170" />](webapp_demo/3.png) | [<img src="webapp_demo/4.png" alt="Organization Onboarding Page" width="170" />](webapp_demo/4.png) | [<img src="webapp_demo/5.png" alt="Procurement Operations Dashboard" width="170" />](webapp_demo/5.png) |

---

## Key Capabilities

- **Multi-Tenant Organization Isolation**
  - Strict tenant scoping across five roles: **Platform Administrator**, **Organization Administrator**, **Procurement Officer**, **Evaluator**, and **Vendor**.
  - **Platform Admin Blindness**: Platform administrators manage onboarding and system telemetry without access to private tender drafts or sealed proposal contents.
- **Complete Tender Lifecycle**
  - Draft creation via an 8-step wizard, publication, public catalog discovery, vendor clarifications (Q&A), versioned amendments (with 72-hour closing extension enforcement), cancellation, and scheduled server-authoritative closure (`clock_timestamp()`).
- **Single & Two-Envelope Sealed Bidding**
  - Logical bid sealing with Cover 1 (Technical) and Cover 2 (Financial) separation. Financial envelopes remain inaccessible across APIs, presigned download URLs, logs, exports, and AI jobs until technical qualification and authorized opening.
- **COI Gates, Evaluation & Configurable Awards**
  - Mandatory Conflict of Interest declarations with automatic recusal enforcement, L1 and QCBS (Decimal-safe) scoring, side-by-side proposal comparison, and configurable `SINGLE_OFFICER` or `DUAL_APPROVAL` award workflows with Separation of Duties.
- **Secure Document Processing & S3 Storage**
  - Presigned staging uploads, MIME/content verification, ClamAV / signature malware scanning, version-pinned immutable clean storage in S3/MinIO, and short-lived authorized download URLs.
- **AI Document Intelligence (Advisory Only)**
  - Grounded tender summarization, eligibility requirement extraction, and proposal comparison against published criteria with source citations, prompt-injection safeguards, and mandatory human review.
- **Immutable Audit Trail & Transactional Outbox**
  - Append-only audit events and transactional outbox workers for reliable notifications, scanning, and AI job orchestration.

---

## Architecture & Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript 5.9, Vite 8, React Router 7, TanStack Query 5, React Hook Form, Zod 4, Motion for React, Lucide React |
| **Backend API** | Node.js, TypeScript, NestJS 11, Prisma 6, Argon2id, HttpOnly Cookies + JWT + CSRF protection, Swagger/OpenAPI |
| **Database** | PostgreSQL 16 (with SQL migrations, row locking, `clock_timestamp()` deadlines, append-only audit controls) |
| **Object Storage & Scanning** | AWS S3 / MinIO (local), ClamAV (`scanner` profile) |
| **AI Worker** | Python, FastAPI, Pydantic, OpenAI SDK / Local Ollama (`qwen2.5:7b`) with Structured Outputs |
| **Infrastructure & QA** | Docker, Docker Compose, Vitest, Jest, Playwright, axe-core, GitHub Actions |

---

## Repository Structure

```text
TenderOs/
├── apps/
│   ├── api/                 # NestJS backend API, Prisma schema & SQL migrations
│   └── web/                 # React + Vite frontend application & Playwright/Vitest tests
├── services/
│   └── ai-worker/           # Python FastAPI AI document intelligence worker
├── webapp_demo/             # Application preview screenshots & animated demo GIF
├── infra/                   # PostgreSQL init scripts, deployment & IaC configs
├── design/                  # Stitch design tokens & UI handoff assets
├── docs/                    # PRD, Roadmap, Architecture, Design & Phase Reviews
├── docker-compose.yml       # Local full-stack development environment
├── docker-compose.prod.yml  # Production container compose reference
└── .env.example             # Environment configuration template
```

---

## Quick Start (Docker Compose)

### 1. Configure Environment
```bash
cp .env.example .env
```
By default, `.env.example` sets `AI_MODE=mock` (deterministic grounded synthetic AI). To run 100% local private LLM inference with Ollama (configured as the Compose default if `AI_MODE` is unset), ensure Ollama is running locally with `qwen2.5:7b` pulled:
```bash
ollama pull qwen2.5:7b
```
*(For OpenAI API usage, set `AI_MODE=openai`, `OPENAI_API_KEY`, and confirm `OPENAI_ZDR_VERIFIED=true` in `.env`.)*

### 2. Start the Stack
```bash
docker compose up -d --build
```
*(Add `--profile scanner` to also start the local ClamAV container.)*

### 3. Access Services

| Service | URL |
| :--- | :--- |
| **Web Application** | `http://127.0.0.1:8081` |
| **API Base & Swagger Docs** | `http://127.0.0.1:3000/api/v1` • `http://127.0.0.1:3000/api/v1/docs` |
| **AI Worker Health** | `http://127.0.0.1:8001/health/ready` |
| **MinIO Console** | `http://127.0.0.1:9001` |
| **Mailpit (Local SMTP UI)** | `http://127.0.0.1:8025` |
| **PostgreSQL** | `127.0.0.1:5432` |

---

## Local Development (Without Full Docker)

### Backend (`apps/api`)
```bash
cd apps/api
npm install
npm run prisma:generate
npm run prisma:migrate:deploy
npm run prisma:seed
npm run start:dev
```

### Frontend (`apps/web`)
```bash
cd apps/web
npm install
npm run dev
```

---

## Testing & Verification

### Frontend (`apps/web`)
```bash
cd apps/web
npm run format:check
npm run typecheck
npm run lint
npm run test
npm run build
```

### Backend (`apps/api`)
```bash
cd apps/api
npm run typecheck
npm run lint
npm run test:unit
npm run build
```
*(Integration and E2E suites are available via `npm run test:integration` and `npm run test:e2e` against a running PostgreSQL/MinIO stack.)*

### AI Worker (`services/ai-worker`)
```bash
cd services/ai-worker
pytest
```

---

## Documentation

- **Product & Roadmap:** [PRD.md](docs/PRD.md) • [ROADMAP.md](docs/ROADMAP.md)
- **Architecture:** [SYSTEM_ARCHITECTURE.md](docs/architecture/SYSTEM_ARCHITECTURE.md) • [DATABASE_DESIGN.md](docs/architecture/DATABASE_DESIGN.md) • [API_CONTRACT.md](docs/architecture/API_CONTRACT.md) • [SECURITY_ARCHITECTURE.md](docs/architecture/SECURITY_ARCHITECTURE.md) • [AI_ARCHITECTURE.md](docs/architecture/AI_ARCHITECTURE.md)
- **Design System:** [DESIGN_SYSTEM.md](docs/design/DESIGN_SYSTEM.md) • [STITCH_HANDOFF.md](docs/design/STITCH_HANDOFF.md)
- **Deployment & Readiness:** [PHASE_9C_RELEASE_READINESS.md](docs/PHASE_9C_RELEASE_READINESS.md) • [docs/deployment](docs/deployment)
