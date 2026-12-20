# Private Document Storage & Malware Scanning Pipeline (AWS S3 & MinIO)

Implementation: [documents.controller.ts](../../apps/api/src/modules/documents/documents.controller.ts), [document-scan.service.ts](../../apps/api/src/modules/documents/document-scan.service.ts), [malware-scanner.service.ts](../../apps/api/src/modules/documents/malware-scanner.service.ts), [s3-storage.service.ts](../../apps/api/src/infrastructure/storage/s3-storage.service.ts).

## End-to-End Staging-to-Clean Lifecycle

1. **Private Bucket & Versioning:** All objects reside in a private S3/MinIO bucket (`S3_BUCKET`, default `tenderly-documents`). `S3StorageService.ensureLocalMinioBucket()` enables S3 bucket versioning (`PutBucketVersioningCommand`) at startup in `minio` mode so staging and clean copies carry verifiable `VersionId` metadata.
2. **Allowlist & Size Policies:** `DocumentsController` enforces extensions `{ pdf, docx, xlsx, csv }`, matching declared MIME types, and a strict `26,214,400` byte (25 MB) ceiling aligned with [API_CONTRACT.md](../architecture/API_CONTRACT.md).
3. **Upload Request (`POST /api/v1/documents/upload-requests`):**
   - Blocked for `PLATFORM_ADMIN` via `@DenyPlatformAdmin()` (`403 PLATFORM_ADMIN_BLINDNESS`).
   - Enforces scope-role compatibility: `PUBLIC_TENDER` and `PRIVATE_TENDER_DRAFT` require `BUYER` `PROCUREMENT_OFFICER`; vendor scopes (`VENDOR_VAULT`, `PROPOSAL_COVER_1`, `PROPOSAL_COVER_2`) require `VENDOR` org `VENDOR` or `ORG_ADMIN`.
   - Persists `StoredFile` under server-generated staging key `staging/{orgId}/{fileId}.{ext}`, logs `DOCUMENT_UPLOAD_REQUESTED`, and returns a `300s` presigned `PUT` URL signed via `S3_PUBLIC_ENDPOINT`.
4. **Upload Confirmation (`POST /api/v1/documents/:fileId/confirm`):**
   - Verifies tenant ownership and `PENDING_UPLOAD` state (`409 INVALID_FILE_STATE` prevents re-confirming processed objects).
   - Calls S3 `HeadObject` via `S3_ENDPOINT`; returns `409 OBJECT_NOT_IN_STAGING` if missing or `400 BYTE_SIZE_MISMATCH` if `contentLength !== byteSize`.
   - Transitions status to `SCANNING`, records staging `s3VersionId`, enqueues `document.scan.requested` atomically into `outbox_events`, and logs `DOCUMENT_UPLOAD_CONFIRMED`.
5. **Async Malware & Format Scan Worker (`DocumentScanService` + `MalwareScannerService`):**
   - Claimed via `OutboxService.claimPendingBatch()` (`FOR UPDATE SKIP LOCKED`, 60s lease, exponential backoff up to 5 attempts).
   - Streams the staging object via `S3StorageService.getObjectWithVersion()`, captures the exact `stagingVersionId`, and computes real `SHA-256` digest.
   - **Content Verification:** Rejects mismatched file types (`REJECTED`) using real headers (`%PDF-`, full ZIP Central Directory `0x02014b50` parsing for OOXML `[Content_Types].xml` + `word/` or `xl/`, valid UTF-8 non-binary text for `.csv`) — never trusting filename or declared MIME.
   - **Threat Detection (`SCANNER_MODE=dev_signature` | `clamav`):** Quarantines executables (`MZ`, ELF, shebang), EICAR test signatures, embedded PDF `/JavaScript` / `/JS` / `/Launch` actions, Office `vbaProject.bin` macros, CSV `<script>` tags, and (when `SCANNER_MODE=clamav`) `clamd` TCP `zINSTREAM` `FOUND` verdicts (`QUARANTINED`). Unscanned/failing objects **never** transition to `AVAILABLE`.
   - **Version-Pinned Clean Copy:** Clean objects are copied via `CopyObjectCommand` with explicit source `CopySource: "...?versionId={stagingVersionId}"` into immutable key `clean/{orgId}/{fileId}.{ext}` and pinned to the destination `cleanVersionId` before marking `status = 'AVAILABLE'`. Reusing an old presigned staging `PUT` URL cannot modify the served `clean/` object or its pinned `s3VersionId`.
6. **Retry Scan (`POST /api/v1/documents/:fileId/retry-scan`):**
   - Conditionally re-queues `UPLOADED` / `SCANNING` files (`updateMany` guard prevents overwriting completed scans) while rejecting `QUARANTINED` or `REJECTED` objects with `409 FILE_QUARANTINED` (forcing fresh clean upload).
7. **Authorized Download Gate (`POST /api/v1/documents/:fileId/download-url` & `GET /documents?ids=...`):**
   - `PLATFORM_ADMIN` is unconditionally denied (`403 PLATFORM_ADMIN_BLINDNESS` + audit event).
   - Cross-tenant and unauthenticated callers receive `404 NOT_FOUND` for private scopes (`VENDOR_VAULT`, `PRIVATE_TENDER_DRAFT`, `PROPOSAL_COVER_1`, `PROPOSAL_COVER_2`) or unpublished `DRAFT` tender packs.
   - Public visitors may inspect and download **only** `PUBLIC_TENDER` files that are `AVAILABLE` and linked to a non-`DRAFT` published `Tender`.
   - Downloads for `PENDING_UPLOAD`, `UPLOADED`, `SCANNING`, `QUARANTINED`, or `REJECTED` files owned by the caller are rejected with `403 FILE_NOT_AVAILABLE`. Clean downloads issue a `90s` `GetObject` presigned URL pinned to `s3VersionId` with `Content-Disposition: attachment`.

## Honest Local vs Production Scanner Boundaries

- Default Docker Compose (`SCANNER_MODE=dev_signature`) performs structural magic-byte/ZIP-CD validation + EICAR + embedded active-content checks without downloading external `.cvd` definitions; `docker compose --profile scanner up -d` starts `clamav/clamav:stable` for full `zINSTREAM` `clamd` scanning (`SCANNER_MODE=clamav`).
- Production AWS S3 deployments must enforce private block-public-access, SSE-KMS encryption, S3 Object Versioning, and IAM least-privilege prefix isolation alongside a managed ClamAV/GuardDuty malware scanner.
