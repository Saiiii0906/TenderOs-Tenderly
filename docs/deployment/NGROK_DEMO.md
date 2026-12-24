# Secure ngrok Demo Deployment Guide

This guide covers starting, operating, expiring, and shutting down an isolated synthetic Tenderly demo behind an HTTPS ngrok tunnel targeting only port `8081` (`tenderly-web` Nginx reverse proxy).

---

## 1. Security Architecture

- **Single Public Entrypoint:** ngrok tunnels **only** `127.0.0.1:8081` (`tenderly-web`).
- **Internal Port Isolation (`docker-compose.demo.yml`):** PostgreSQL (`5432`), MinIO (`9000`, `9001`), Mailpit (`1025`, `8025`), NestJS API (`3000`), and Python AI Worker (`8001`) are bound strictly to `127.0.0.1`.
- **Same-Origin HTTPS Storage Proxy (`/s3/`):**
  - `S3_PUBLIC_ENDPOINT=/s3` causes `S3StorageService` to sign presigned URLs against `minio:9000` (with `forcePathStyle: true`) and rewrite the returned URL prefix to `/s3`.
  - Nginx proxies `/s3/` to `http://minio:9000/` with `Host minio:9000`, enabling external browsers to upload (`PUT`) and download (`GET`) documents over same-origin HTTPS without mixed-content errors or exposing MinIO directly.
  - MinIO Console (`9001`) is never proxied by Nginx (`127.0.0.1` only), and `/s3/`, `/s3/minio/v2/health/live`, bucket listing, and unsigned `GET`/`PUT` requests all return `403 Forbidden`.
- **Trusted Proxy, Secure Cookies & Disabled Dev Shortcuts:**
  - Nginx preserves ngrok's `X-Forwarded-Proto: https` header on `/api/`.
  - `app.bootstrap.ts` enables `trust proxy` (`TRUST_PROXY=true`).
  - `AuthController` dynamically sets `Secure; HttpOnly; SameSite=Lax` on `tenderly_access` / `tenderly_refresh` (and `Secure; SameSite=Lax` on `tenderly_csrf`) whenever `req.secure` is `true` or `COOKIE_SECURE=true`.
  - `SWAGGER_ENABLED=false` and `ALLOW_DEV_SEED=false` are enforced in `docker-compose.demo.yml`.

---

## 2. Startup Procedure

1. **Ensure local Ollama is running (optional, for live AI jobs):**
   ```bash
   ollama serve &
   ollama list   # verify qwen2.5:7b is pulled
   ```
2. **Verify ngrok configuration (never print authtoken):**
   ```bash
   ngrok config check
   ```
3. **Start ngrok targeting `127.0.0.1:8081`:**
   ```bash
   ngrok http 127.0.0.1:8081
   ```
   Copy the assigned HTTPS URL (e.g., `https://<subdomain>.ngrok-free.dev`).
4. **Start the isolated demo Docker stack:**
   ```bash
   NGROK_ORIGIN=https://<subdomain>.ngrok-free.dev \
   docker compose -f docker-compose.yml -f docker-compose.demo.yml up -d --build
   ```
5. **Verify readiness through the tunnel:**
   - Health: `https://<subdomain>.ngrok-free.dev/healthz` -> `200 ok`
   - API Ready: `https://<subdomain>.ngrok-free.dev/api/v1/health/ready` -> `200`
   - Swagger Disabled: `https://<subdomain>.ngrok-free.dev/api/v1/docs` -> `404`

---

## 3. Demo Expiry & Credential Rotation

- **Ephemeral URL Expiry:** Free-tier ngrok URLs expire as soon as the `ngrok` process is stopped; never leave a demo tunnel running unattended overnight.
- **Recommended Max Window:** Tear down the demo within **2–4 hours** of the live showcase.
- **Credential Hygiene:** Rotate `DEV_SEED_PASSWORD`, `JWT_ACCESS_SECRET`, `SESSION_SECRET`, and `MFA_ENCRYPTION_KEY` in `.env` (never committed) between external demos, and purge synthetic demo records if resetting the database (`docker compose down -v`).

---

## 4. Shutdown Procedure

1. **Stop the ngrok tunnel** (`Ctrl+C` in the ngrok terminal, or `pkill -f "ngrok http"`).
2. **Stop the Docker demo stack** (or return to standard local Compose):
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.demo.yml down
   ```
3. **Confirm no tunnel remains active:**
   ```bash
   ps aux | grep -i ngrok | grep -v grep || echo "ngrok offline"
   ```
