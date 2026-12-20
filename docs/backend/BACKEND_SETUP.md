# Phase 5 Backend Setup & Runtime Architecture

## Overview

Phase 5 delivers the NestJS 11 REST backend under `apps/api` connected to PostgreSQL 16 (Prisma 6 ORM), MinIO (S3-compatible private bucket), and Mailpit (local transactional SMTP).

Key files:
- API bootstrap & middleware: [apps/api/src/main.ts](../../apps/api/src/main.ts), [apps/api/src/app.bootstrap.ts](../../apps/api/src/app.bootstrap.ts), [apps/api/src/app.module.ts](../../apps/api/src/app.module.ts)
- Environment validation: [apps/api/src/config/env.validation.ts](../../apps/api/src/config/env.validation.ts)
- Docker Compose topology: [docker-compose.yml](../../docker-compose.yml)
- API container image: [apps/api/Dockerfile](../../apps/api/Dockerfile)

## Environment Variables

See [apps/api/.env.example](../../apps/api/.env.example) for template values. All variables are validated at boot by `validateEnv()` in [env.validation.ts](../../apps/api/src/config/env.validation.ts):

| Variable | Purpose | Production Safety Guard |
| --- | --- | --- |
| `NODE_ENV` | `development \| test \| staging \| production` | Disables Swagger docs UI/JSON when `production` |
| `PORT` | API HTTP bind port (default `3000`) | — |
| `FRONTEND_ORIGIN` | Comma-separated CORS allowlist with `credentials: true` | Must be explicit origins, never `*` |
| `DATABASE_URL` | Primary PostgreSQL connection URI | — |
| `JWT_ACCESS_SECRET` | `>=32` char HMAC-SHA256 key for access tokens | Must be unique per environment |
| `JWT_ISSUER` / `JWT_AUDIENCE` | Claims enforced on every verified JWT (`tenderly-api` / `tenderly-web`) | Rejects cross-service tokens |
| `SESSION_SECRET` | `>=32` char HMAC-SHA256 key for refresh & reset token hashing | Never store raw tokens in DB |
| `MFA_ENCRYPTION_KEY` | `>=32` char AES-256-GCM key for encrypting `User.mfaSecretEnc` | Never plaintext in PostgreSQL |
| `COOKIE_SECURE` | Sets `Secure` attribute on auth/CSRF cookies | **Boot fails if `false` in `production`** |
| `ALLOW_DEV_SEED` | Enables `prisma/seed.ts` deterministic accounts | **Boot fails if `true` in `production`** |
| `STORAGE_PROVIDER` | `minio \| aws_s3` | `aws_s3` omits custom endpoint |
| `S3_ENDPOINT` / `S3_PUBLIC_ENDPOINT` | Internal Docker (`http://minio:9000`) vs browser-reachable presign host (`http://127.0.0.1:9000`) | Keeps presigned host signature valid |
| `S3_BUCKET` | Private bucket name (default `tenderly-documents`) | Public access blocked |
| `SMTP_HOST` / `SMTP_PORT` | Mailpit (`mailpit:1025` in Docker, `127.0.0.1:1025` locally) | Replace with verified SES/Postmark in prod |
| `SWAGGER_ENABLED` | Serves Swagger UI at `/api/v1/docs` and JSON at `/api/v1/docs-json` | Automatically off when `NODE_ENV=production` |

## HTTP Pipeline & Logging Controls

- **Security headers:** `helmet()` enabled globally.
- **Payload limits:** `express.json({ limit: '1mb' })` and `express.urlencoded({ extended: true, limit: '1mb' })`.
- **Validation:** `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, errorHttpStatusCode: 422 })`.
- **Problem Details Filter:** [AllExceptionsFilter](../../apps/api/src/common/filters/http-exception.filter.ts) normalizes error responses with `errorCode`, `message`, `requestId`, and timestamp, suppressing stack traces from responses.
- **Pino Redaction:** `LoggerModule` redacts `req.headers.authorization`, `req.headers.cookie`, `res.headers["set-cookie"]`, `req.body.password`, `currentPassword`, `newPassword`, `adminPassword`, `totpCode`, `recoveryCode`, and `token`.

## Docker Compose Development Stack

1. PostgreSQL runs [01-init.sql](../../infra/postgres/init/01-init.sql) to provision both `tenderly` and `tenderly_test` plus `pgcrypto` extension.
2. MinIO starts on ports `9000` (API) and `9001` (console); `S3StorageService.onModuleInit()` creates `tenderly-documents` when `STORAGE_PROVIDER=minio`.
3. `tenderly-api` runs `npx prisma migrate deploy && npx tsx prisma/seed.ts && node dist/main.js` and exposes `/api/v1/health/live` & `/api/v1/health/ready`.
4. `tenderly-web` builds with `VITE_API_MODE=http` & `VITE_API_BASE_URL=/api/v1`, binding port `8081` (host) -> `80` (nginx proxy passing `/api/` to `api:3000`).
