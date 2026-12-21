# Tenderly API (`@tenderly/api`) — Phases 5–8 Implementation

NestJS 11 (`@nestjs/common` ^11.1.0), TypeScript strict mode, PostgreSQL 16 + Prisma 6 ORM, MinIO/S3 private object storage with staging-to-clean version pinning, Python AI worker integration (`services/ai-worker`), and Mailpit SMTP adapter under global prefix `/api/v1`.

> **Boundary Notice:** Phases 5–8 implement authentication, multi-tenant RBAC + Platform Admin Blindness, tender lifecycle & 72h rule amendments, clarifications Q&A, malware-scanned version-pinned S3 storage (`staging/ -> clean/`), vendor sealed proposals & idempotent receipts, scheduled deadline closure automation, Cover 1/Cover 2 envelope opening gates, COI-gated evaluations (L1 / QCBS / HIGHEST_TECH), Single/Dual-Approval awards, and PostgreSQL-queued AI document intelligence (`TENDER_SUMMARY`, `ELIGIBILITY_EXTRACTION`, `PROPOSAL_COMPARISON`).

## Quick Start (Docker Compose)

```bash
# Default local stack (PostgreSQL 16, MinIO, Mailpit, NestJS API :3000, nginx Web :8081)
docker compose up -d --build

# Optional: include ClamAV clamd TCP scanner profile (SCANNER_MODE=clamav)
docker compose --profile scanner up -d --build
```

Services started by [docker-compose.yml](../../docker-compose.yml):
- **Web SPA (`tenderly-web`):** `http://127.0.0.1:8081` (proxies `/api/` to `api:3000`)
- **NestJS API (`tenderly-api`):** `http://127.0.0.1:3000/api/v1/health/ready`
- **Python AI Worker (`tenderly-ai-worker`):** `http://127.0.0.1:8001/health/ready` (`AI_MODE=mock` by default in Compose)
- **Swagger / OpenAPI (`SWAGGER_ENABLED=true`, non-production only):** `http://127.0.0.1:3000/api/v1/docs` (`docs-json` for raw OpenAPI JSON)
- **PostgreSQL 16 (`tenderly-postgres`):** `127.0.0.1:5432` (creates `tenderly` and `tenderly_test` databases via `infra/postgres/init/01-init.sql`)
- **MinIO (`tenderly-minio`):** S3 API `http://127.0.0.1:9000`, Console `http://127.0.0.1:9001`
- **Mailpit (`tenderly-mailpit`):** SMTP `127.0.0.1:1025`, Web UI `http://127.0.0.1:8025`

## Local Development Scripts (`apps/api`)

```bash
npm install
npx prisma generate
npx prisma migrate deploy
npx tsx prisma/seed.ts
npm run start:dev
```

### Verification Commands

| Script | Description |
| --- | --- |
| `npm run format:check` | Prettier check across `src/**/*.ts`, `test/**/*.ts`, `prisma/seed.ts` |
| `npm run typecheck` | `tsc -p tsconfig.json --noEmit` |
| `npm run lint` | ESLint across backend sources, tests, and seed script |
| `npm run prisma:validate` | Validates `prisma/schema.prisma` |
| `npm run test:unit` | Runs `test/unit/*.spec.ts` |
| `npm run test:integration` | Runs `test/integration/*.spec.ts` against `tenderly_test` |
| `npm run test:e2e` | Runs `test/e2e/*.spec.ts` against PostgreSQL + MinIO + Mailpit |
| `npm run test:all` | Runs unit, integration, and E2E Jest suites sequentially |
| `npm run build` | Builds production bundle into `dist/` |

## Implemented Modules (Phases 5–8)

- `ConfigModule`, `InfrastructureModule` (`PrismaService`, `TransactionService`, `OutboxService`, `S3StorageService`, `MailService`), `HealthModule`
- `AuthModule`, `UsersModule`, `OrganizationsModule`, `VendorsModule`, `AdminTelemetryModule`, `AuditModule`, `NotificationsModule`
- `DocumentsModule` (presigned `staging/` PUT, `MalwareScannerService`, version-pinned `clean/` copy, COI & Cover 1/Cover 2 download authorization)
- `TendersModule` & `ClarificationsModule` (tender CRUD, `PUBLISHED` immutability, 72h amendment rule, `closeExpiredTendersBatch`, anonymized Q&A)
- `ProposalsModule` (`GET /proposals/mine`, draft/optimistic-lock/attachment checks, atomic `Submit` + `Idempotency-Key` + `SubmissionReceipt`, pre-cutoff `Withdraw`)
- `EnvelopeOpeningModule` (`open-combined`, `open-technical`, `qualify-technical`, `open-financial` enforcing Cover 2 seal isolation)
- `EvaluationsModule` (evaluator assignment, immutable COI declaration/recusal, immutable submitted decimal scoring, L1/QCBS/HIGHEST_TECH rankings)
- `AwardsModule` (recommendation + override justification, `SINGLE_OFFICER` vs `DUAL_APPROVAL` SoD check, `AwardPublication`, revocation)
- `AiJobsModule` (AI summary, eligibility extraction, and proposal comparison job queuing with daily org quotas, Cover 2 & COI gates, Platform Admin Blindness, and human review/override tracking)
- `OutboxWorkerModule` (scheduled `PUBLISHED -> SUBMISSION_CLOSED` transition, `document.scan.requested` worker, `ai.job.completed` notifications, deduplicated notifications)
