# Tenderly Deployment & Operations Runbook

## 1. Local System Execution (Docker Compose, `AI_MODE=mock`)

To run the complete stack locally on your machine:

```bash
# 1. Ensure root .env exists (copy from .env.example if needed) and keep AI_MODE=mock without OpenAI billing
cp -n .env.example .env

# 2. Start PostgreSQL, MinIO, Mailpit, NestJS API, React Web, and Python AI Worker
AI_MODE=mock docker compose up -d --build

# 3. Verify readiness
curl -fsS http://127.0.0.1:3000/api/v1/health/ready
curl -fsS http://127.0.0.1:8001/health/ready
```

Access locally:
- **Web App:** `http://127.0.0.1:8081`
- **API Swagger (dev only):** `http://127.0.0.1:3000/api/v1/docs`
- **MinIO Console:** `http://127.0.0.1:9001`
- **Mailpit UI:** `http://127.0.0.1:8025`

Seed password for synthetic dev accounts (`platform.admin@tenderly.dev`, `org.admin@northstar.dev`, `officer@northstar.dev`, `evaluator@northstar.dev`, `vendor@apexcleangrid.dev`, `vendor@vertexgrid.dev`): `TenderlyDev!2026`.

---

## 2. Production Secret & TLS Checklist

1. **Secrets Outside Git & Images:** Store runtime secrets (`DATABASE_URL`, `JWT_ACCESS_SECRET`, `SESSION_SECRET`, `MFA_ENCRYPTION_KEY`, `OPENAI_API_KEY`, SMTP password) exclusively in AWS Secrets Manager / CI secret stores. All `.dockerignore` and `.gitignore` files exclude `.env*` files.
2. **HTTPS / Cookies / CORS:** Terminate TLS 1.3 at the ALB (`ELBSecurityPolicy-TLS13-1-2-2021-06`), enforce `COOKIE_SECURE=true`, `ALLOW_DEV_SEED=false`, `SWAGGER_ENABLED=false`, and exact `FRONTEND_ORIGIN`.
3. **Database Role & Immutability:** Run [02-least-privilege-app-role.sql](../../infra/postgres/init/02-least-privilege-app-role.sql) to provision non-superuser `tenderly_app` (`NOBYPASSRLS`, `REVOKE UPDATE, DELETE, TRUNCATE ON audit_events`) while preserving `tenderly_master` only for migrations.
4. **OpenAI BD-05 Gate:** Production refuses startup (`AI_MODE=openai`) unless `OPENAI_ZDR_VERIFIED=true` and `OPENAI_API_KEY` is funded.

---

## 3. Database Migration & Rollback Procedure

1. **Pre-Deploy Snapshot:** Always create an RDS snapshot (`pre-deploy-<sha>`) before running `npx prisma migrate deploy`.
2. **Forward Migration:** Run `npx prisma migrate deploy` from a single release task before rolling ECS task definitions.
3. **Rollback:**
   - **Code-only issue:** Roll back ECS service to the previous task definition revision (`aws ecs update-service --task-definition <prev-rev>`).
   - **Breaking schema issue:** Scale down `api` and `ai-worker` tasks to `0`, restore the pre-deploy RDS snapshot (`aws rds restore-db-instance-from-db-snapshot`), point `DATABASE_URL` or swap DNS/endpoint, and deploy the previous task definition revision.
