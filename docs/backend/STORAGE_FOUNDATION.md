# Private Document Storage Foundation (AWS S3 & MinIO)

Implementation: [documents.controller.ts](../../apps/api/src/modules/documents/documents.controller.ts), [s3-storage.service.ts](../../apps/api/src/infrastructure/storage/s3-storage.service.ts).

## Storage Design & Quarantine Flow

1. **Private Bucket & Keys:** All objects reside in a private S3/MinIO bucket (`S3_BUCKET`, default `tenderly-documents`) using server-generated keys under `staging/{orgId}/{fileId}.{ext}`. User filenames are never used directly as storage paths.
2. **Allowlist & Size Policies:** `DocumentsController` enforces extensions `{ pdf, docx, xlsx, csv }`, matching MIME types, and a strict `26,214,400` byte (25 MB) ceiling aligned with [API_CONTRACT.md](../architecture/API_CONTRACT.md) and the Phase 4 Document Vault UI.
3. **Upload Request (`POST /api/v1/documents/upload-requests`):**
   - Blocked for `PLATFORM_ADMIN` via `@DenyPlatformAdmin()` (`403 PLATFORM_ADMIN_BLINDNESS`).
   - Enforces scope-role compatibility: `PUBLIC_TENDER` and `PRIVATE_TENDER_DRAFT` require `BUYER` `PROCUREMENT_OFFICER`; vendor scopes (`VENDOR_VAULT`, `PROPOSAL_COVER_1`, `PROPOSAL_COVER_2`) require `VENDOR` org `VENDOR` or `ORG_ADMIN`.
   - Persists `StoredFile` in `PENDING_UPLOAD`, logs `DOCUMENT_UPLOAD_REQUESTED`, and returns a `300s` presigned `PUT` URL signed via `S3_PUBLIC_ENDPOINT`.
4. **Upload Confirmation & Scan Boundary (`POST /api/v1/documents/:fileId/confirm`):**
   - Verifies tenant ownership and `PENDING_UPLOAD` state.
   - Calls S3 `HeadObject` via `S3_ENDPOINT`; returns `409 OBJECT_NOT_IN_STAGING` if missing or `400 BYTE_SIZE_MISMATCH` if `contentLength !== byteSize`.
   - Transitions status to `SCANNING` (never skipping straight to `AVAILABLE`), records `s3VersionId`, enqueues outbox event `document.scan.requested`, and logs `DOCUMENT_UPLOAD_CONFIRMED` inside `TransactionService.withTenantTransaction`.
   - **Malware Scanner Boundary (Phase 6):** Phase 5 intentionally keeps uploaded objects in `SCANNING` quarantine until Phase 6 attaches an isolated malware scanning worker and copies scanned objects out of staging.
5. **Authorized Download Gate (`POST /api/v1/documents/:fileId/download-url`):**
   - Rejects cross-tenant requests with `404 NOT_FOUND` (anti-enumeration) unless `visibilityScope === 'PUBLIC_TENDER' && status === 'AVAILABLE'`.
   - Rejects downloads while status is anything other than `AVAILABLE` with `403 FILE_NOT_AVAILABLE`.
   - When `AVAILABLE`, pins `VersionId` where present, signs a `90s` `GetObject` presigned URL, and appends `DOCUMENT_DOWNLOAD_AUTHORIZED`.

## Local MinIO vs Production AWS S3

- `STORAGE_PROVIDER=minio` (`cgr.dev/chainguard/minio:latest` in [docker-compose.yml](../../docker-compose.yml)) uses `S3_ENDPOINT=http://minio:9000` for container-to-container `HeadObject`/`CreateBucket` and `S3_PUBLIC_ENDPOINT=http://127.0.0.1:9000` for browser-reachable `Host`-signed PUT URLs. `ensureLocalMinioBucket()` auto-creates the dev bucket on boot when missing.
- `STORAGE_PROVIDER=aws_s3` uses IAM task/workload credentials, TLS, SSE-S3/KMS, S3 Versioning, and VPC gateway/interface policies without local endpoints.
