# Tenderly API (`@tenderly/api`) — Phase 5 Foundation

NestJS 11 (`@nestjs/common` ^11.1.0), TypeScript strict mode, PostgreSQL 16 + Prisma 6 ORM, MinIO/S3 private object storage, and Mailpit SMTP adapter under global prefix `/api/v1`.

> **Boundary Notice:** Phase 5 establishes authentication, sessions, multi-tenant RBAC, Platform Admin Blindness, private S3 storage foundation, append-only audit logs, and transactional outbox infrastructure. Tender creation/publishing (Phase 6), proposal submission/evaluation/awards (Phase 7), and Python/OpenAI workers (Phase 8) remain out of scope; the React frontend receives explicit `501 PHASE_NOT_IMPLEMENTED` responses for Phase 6–8 calls when `VITE_API_MODE=http` with zero silent mock fallback.

## Quick Start (Docker Compose)

```bash
# Start PostgreSQL 16, MinIO, Mailpit, NestJS API (:3000), and nginx Web (:8081)
docker compose up -d --build
```

Services started by [docker-compose.yml](../../docker-compose.yml):
- **Web SPA (`tenderly-web`):** `http://127.0.0.1:8081` (proxies `/api/` to `api:3000`)
- **NestJS API (`tenderly-api`):** `http://127.0.0.1:3000/api/v1/health/ready`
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
| `npm run test:unit` | Runs `test/unit/security.unit.spec.ts` |
| `npm run test:integration` | Runs `test/integration/database.integration.spec.ts` against `tenderly_test` |
| `npm run test:e2e` | Runs `test/e2e/api.e2e.spec.ts` against PostgreSQL + MinIO + Mailpit |
| `npm run test:all` | Runs unit, integration, and E2E Jest suites sequentially |
| `npm run build` | Builds production bundle into `dist/` |

## Implemented Phase 5 Modules

- `ConfigModule` (`src/config/env.validation.ts` Zod env schema; refuses `NODE_ENV=production` without `COOKIE_SECURE=true` or with `ALLOW_DEV_SEED=true`)
- `InfrastructureModule` (`PrismaService`, `TransactionService`, `OutboxService`, `S3StorageService`, `MailService`)
- `AuditModule` (`GET /api/v1/audit-events`, `GET /api/v1/audit-events/summary`, append-only DB trigger enforcement)
- `AuthModule` (`POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`, `GET /auth/sessions`, `DELETE /auth/sessions/:sessionId`, `POST /auth/mfa/enroll|verify|disable`, `POST /auth/password-reset/request|confirm`)
- `UsersModule` (`GET /users/me`, `PATCH /users/me`)
- `OrganizationsModule` (`POST /organizations`, `GET /organizations`, `GET /organizations/:orgId`, `PATCH /organizations/:orgId/status`, `PATCH /organizations/:orgId/settings`, membership invite/role/deactivation routes)
- `VendorsModule` (`GET /vendors/me`, `PUT /vendors/me`)
- `DocumentsModule` (`POST /documents/upload-requests`, `POST /documents/:fileId/confirm`, `GET /documents`, `GET /documents/:fileId/status`, `POST /documents/:fileId/download-url`)
- `NotificationsModule` (`GET /notifications`, `PATCH /notifications/:id/read`)
- `AdminTelemetryModule` (`GET /admin/ai-telemetry` — aggregate `AiJob` operational metrics only; zero `AiResult`/`AiEvidence`)
- `HealthModule` (`GET /health/live`, `GET /health/ready`)

## Security Pipeline Order (`AppModule`)

1. `RequestIdMiddleware` (`X-Request-Id` generation/propagation)
2. `ThrottlerGuard` (global 120 req/min; stricter `@Throttle` on login, MFA verify/disable, password reset)
3. `JwtAuthGuard` (`HS256`, issuer `tenderly-api`, audience `tenderly-web`, live `Session` + `User` + `Membership` check)
4. `CsrfGuard` (timing-safe double-submit check against `tenderly_csrf` cookie + `X-CSRF-Token` header for mutating cookie requests)
5. `PlatformAdminBlindnessGuard` (blocks `@DenyPlatformAdmin()` routes with `403 PLATFORM_ADMIN_BLINDNESS` + appends `PLATFORM_ADMIN_BLINDNESS_BLOCKED` audit record)
6. `TenantScopeGuard` (enforces `@RequireActiveOrg()` active organization context)
7. `RolesGuard` (enforces `@Roles(...)`)
