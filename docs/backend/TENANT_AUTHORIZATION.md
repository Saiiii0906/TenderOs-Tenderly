# Multi-Tenant Authorization & Platform Admin Blindness

Implementation: [organizations.service.ts](../../apps/api/src/modules/organizations/organizations.service.ts), [platform-admin-blindness.guard.ts](../../apps/api/src/common/guards/platform-admin-blindness.guard.ts), [tenant-scope.guard.ts](../../apps/api/src/common/guards/tenant-scope.guard.ts), [roles.guard.ts](../../apps/api/src/common/guards/roles.guard.ts).

## Guard Execution Order

In [app.module.ts](../../apps/api/src/app.module.ts), global `APP_GUARD` providers execute strictly in sequence:
1. `ThrottlerGuard`
2. `JwtAuthGuard` — populates `req.principal` (`userId`, `sessionId`, `activeOrgId`, `activeRole`, `activeOrgType`, `memberships`) from live DB session/membership checks.
3. `CsrfGuard` — double-submit cookie vs `X-CSRF-Token`.
4. `PlatformAdminBlindnessGuard` — executes **before** `RolesGuard` so `@DenyPlatformAdmin()` violations always record `PLATFORM_ADMIN_BLINDNESS_BLOCKED` and return `403 PLATFORM_ADMIN_BLINDNESS` rather than falling through to a generic role failure.
5. `TenantScopeGuard` — enforces `@RequireActiveOrg()` presence of `principal.activeOrgId`.
6. `RolesGuard` — checks `principal.activeRole` against `@Roles(...)`.

## Five Roles & Organization Type Compatibility

Enforced in `OrganizationsService`:
- **Platform Ops:** `PLATFORM_ADMIN` (manages org onboarding verification `PENDING_VERIFICATION -> ACTIVE|REJECTED|SUSPENDED`, aggregate `GET /api/v1/admin/ai-telemetry`, system health).
- **Buyer Organizations (`orgType === 'BUYER'`):** `ORG_ADMIN`, `PROCUREMENT_OFFICER`, `EVALUATOR`. Inviting or assigning `VENDOR` or `PLATFORM_ADMIN` returns `422 INVALID_ROLE_FOR_ORG_TYPE`.
- **Vendor Organizations (`orgType === 'VENDOR'`):** `ORG_ADMIN`, `VENDOR`. Inviting or assigning `PROCUREMENT_OFFICER`, `EVALUATOR`, or `PLATFORM_ADMIN` returns `422 INVALID_ROLE_FOR_ORG_TYPE`.
- **Last Admin Protection:** Deactivating or demoting the final `ACTIVE` `ORG_ADMIN` in an organization is rejected with `409 LAST_ORG_ADMIN_REQUIRED`.

## Platform Admin Blindness Enforcement

`PLATFORM_ADMIN` users are blocked at multiple layers from private procurement data:
1. `@DenyPlatformAdmin()` decorates `VendorsController`, `DocumentsController`, and future tender-draft / proposal / evaluation / AI-content controllers. Any request by `PLATFORM_ADMIN` yields HTTP `403` (`errorCode: 'PLATFORM_ADMIN_BLINDNESS'`) and appends an immutable `AuditEvent` (`PLATFORM_ADMIN_BLINDNESS_BLOCKED`).
2. `AdminTelemetryController` (`GET /api/v1/admin/ai-telemetry`) selects only aggregate metadata columns from `ai_jobs` (`id`, `organizationId`, `tenderId`, `jobType`, `status`, `modelName`, `promptVersion`, `tokenInput`, `tokenOutput`, `estimatedCostUsd`, `errorCode`, timestamps) and never queries `ai_results` or `ai_evidences`.
3. `AuditService.queryAuthorized()` filters out private procurement resource entries when `principal.activeRole === 'PLATFORM_ADMIN'`, exposing platform/organization/security/auth events only.

## Cross-Tenant Isolation & Anti-Enumeration

- Tenant ownership is never trusted from client request bodies or query strings alone; services validate `organizationId === principal.activeOrgId` (e.g., `GET /organizations/:orgId`, `GET /organizations/:orgId/memberships`, `GET /documents/:fileId/status`, `POST /documents/:fileId/download-url`, `PATCH /notifications/:id/read`).
- Cross-tenant resource probes on `/documents/:fileId/*` or `/notifications/:id/read` return `404 NOT_FOUND` so foreign UUIDs cannot be enumerated.
- `TransactionService.withTenantTransaction()` sets PostgreSQL transaction-local `app.current_org_id` and `lock_timeout = '3000ms'` to establish the database hook for defense-in-depth RLS policies in future phases.
