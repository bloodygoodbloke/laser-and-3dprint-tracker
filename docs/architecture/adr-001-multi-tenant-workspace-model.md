# ADR-001: Multi-tenant workspace model

- Status: Approved
- Issue: #80
- Date: 2026-12-24
- Approved: 2026-12-24
- Scope: MakerFlow backend, database, files, integrations, backups and request context

## Context

MakerFlow currently has one shared SQLite database and one shared application process. Authentication establishes a global identity and the middleware currently chooses the user's first membership as `req.auth.workspaceId`, but none of the domain tables is owned by a workspace. Consequently, a valid member can currently read or mutate globally identified workshop data.

Verified evidence:

- `backend/src/auth.ts:34-67` creates or resolves a global user, consumes an invite, and selects the oldest membership.
- `backend/src/authMiddleware.ts:3-9,45-50` places a single `workspaceId` and role on the request but performs no workspace-data scoping.
- `backend/prisma/schema.prisma:10-301` contains all business models without `workspaceId`.
- `backend/prisma/schema.prisma:303-339` contains global identity and workspace membership/invitation models.
- `backend/prisma/migrations/20261101090000_auth_workspaces/migration.sql:1-39` creates one workspace but does not own or backfill existing records.
- `backend/src/routes/jobs.ts:62-555`, `materials.ts:6-177`, `customers.ts:6-72`, `suppliers.ts:6-91`, `billing.ts:37-131`, and `bambu.ts:341-573` use globally scoped queries.
- `backend/src/index.ts:61-84` serves any stored upload by filename after authentication, without checking job or workspace ownership.
- `backend/src/routes/admin.ts:52-112,139-951` exports and replaces global datasets and file references.

## Decision

### 1. Shared database and shared application

MakerFlow will use a **shared database and shared application with row-level tenant ownership**.

Every tenant-owned record will contain a non-null, indexed `workspaceId`. The application will always derive that ID from a server-validated membership context. It must be written by the backend and never accepted as record ownership from a request body.

Rationale:

- Preserves the existing deployment and SQLite-backed workflow.
- Avoids one database, container or storage container per customer at this product stage.
- Keeps cross-workspace isolation enforceable in normal queries and database constraints.
- Allows gradual migration of the current single-workspace installation.

Trade-off: one missed predicate can expose data. Application checks, service boundaries and database constraints are therefore all required; no layer is considered sufficient alone.

### 2. Global identity; workspace membership, role and settings

- `User` is global and identified by the identity-provider subject.
- `Workspace` is the tenant boundary.
- `Membership` belongs to one user and workspace and stores the workspace-specific role and lifecycle state.
- `Invite` belongs to one workspace. Pending-invite uniqueness is workspace-scoped, and invite acceptance is controlled by #82.
- Roles, subscription entitlement, business settings and all operational permissions are workspace-scoped. A global user field must not grant workspace access.
- The current email-controlled “super admin” bypass is not a customer role. Before #83, platform support access must be defined as a separate, explicit, least-privileged, auditable capability. It must never be an implicit reason to bypass workspace checks.

### 3. Server-validated active workspace context

All tenant-scoped requests will resolve this immutable request context:

```text
userId
workspaceId
membershipId
role
permissions
```

Rules:

1. A client may submit a workspace ID only as a selection hint, never as authorization.
2. The server resolves the current membership on every request and fails closed if missing, suspended or removed.
3. If a user has multiple memberships and no selector is supplied, tenant data operations return `409 WORKSPACE_SELECTION_REQUIRED`; they do not silently select the oldest workspace.
4. If a user has exactly one active membership, the server may use it as a compatibility default.
5. Users with no active membership cannot access tenant operations.
6. Role and permissions are refreshed from the database, not taken from token claims or client payloads.
7. The resolved context is passed into services. A service entry point for tenant data must require the context, even when also called by a route.

The initial UI can persist the preferred selector locally, but the backend must validate it against `Membership` on every request. A server-stored selection is not required by this ADR, but if introduced it must be user-owned, cannot create membership, and must be revalidated on use.

### 4. Same-workspace referential integrity

Application predicates alone are insufficient. Tenant-owned child rows include `workspaceId`, and database foreign keys enforce that both sides have the same workspace.

Required pattern:

```prisma
@@unique([workspaceId, id])
@@unique([workspaceId, naturalKey])
```

The child relation is bound to `(workspaceId, parentId)`, not only `parentId`.

This applies to:

- `Job` to `JobMaterial`, `JobCost`, device telemetry, files and audit relationships;
- `Material` to `JobMaterial`;
- `Supplier` to `MaterialPurchase`;
- `BambuDevice` to all Bambu child records;
- optional telemetry `jobId` relationships;
- `User` to `Membership`, and `Workspace` to `Membership`/`Invite`;
- future quotes, invoices and payments if they become separate models.

### 5. Uniqueness

Globally unique:

- identity provider subject;
- opaque database record IDs;
- invitation token digest and file storage key, when those models are added.

Workspace-scoped:

- job number: `(workspaceId, jobNumber)`;
- device serial: `(workspaceId, serial)`;
- pending invitation normalized email: `(workspaceId, normalizedEmail)` plus status;
- billing/business settings: one per workspace, enforced by `workspaceId @unique`;
- device spool slot: `(workspaceId, deviceId, slotName)`;
- maintenance component: `(workspaceId, deviceId, component)`;
- material matching keys used by CSV upsert;
- estimate-template names only if product semantics require them to be unique.

The current global `Job.jobNumber`, `BambuDevice.serial` and `Invite.email` indexes must remain until workspace-aware writers are deployed and the post-backfill check passes. They must not be removed in the nullable-backfill phase.

### 6. Files and backups

Uploaded bytes are tenant-owned.

- A `FileAsset` metadata record is the authorization source of truth: asset ID, `workspaceId`, storage key, owner type/ID, original name, content type, size and lifecycle state.
- Storage keys are partitioned as `workspaces/<workspaceId>/files/<assetId>.<ext>`, or an equivalent provider-independent key.
- Download routes resolve by opaque asset ID, then verify its `workspaceId`. They must not authorize by raw filename.
- `Job.filePath` is legacy and is replaced by a foreign relationship to `FileAsset`.
- Source-image URLs are metadata on a workspace-owned job, not stored tenant bytes.
- Exports and generated invoices/PDFs must be workspace-scoped. Browser-generated client files are outside persistent server storage but must be generated only from authorized workspace data.
- Backup and restore payloads are versioned, declare one workspace, and include a manifest. Restore can affect only the resolved active workspace unless a separately authorized platform recovery path is used.

### 7. Background and integration context

No scheduled job or persistent queue is present in the audited code. If later added, every job must carry a trusted `workspaceId`, and workers must authorize/reload the workspace instead of inheriting ambient state.

Bambu and other integration callbacks must identify a workspace-bound device/integration credential server-side. A user token or a client-supplied serial/job ID is not sufficient. Request-time helpers, the process-global Bambu dashboard cache, model imports, issue reporting and future webhooks must all be partitioned or explicitly stateless.

### 8. Legacy ownership

All current operational rows and referenced files belong to the single legacy workshop. The migration must:

1. identify or create one designated `Workspace`;
2. preserve a stable migration marker/ID;
3. assign every tenant-owned row and referenced object exactly once;
4. report duplicate natural keys, broken references and orphan files before enforcement;
5. keep unreferenced objects rather than delete them, classify them as reported legacy orphans, and assign them to the initial workspace only after an auditable manifest confirms the single-workspace source.

No arbitrary “first workspace” query is valid once more than one workspace can exist.

## Consequences

- Every route/service touching tenant data must use a tenancy repository or extension point that cannot omit `workspaceId` accidentally.
- A globally unique ID still does not authorize access; all detail, update and delete operations must scope by both ID and workspace.
- Destructive restore/seed operations are unsafe for workspace users until rewritten to the active workspace only or disabled.
- A migration is a coordinated database/application/storage release, not a schema-only change.
- Existing single-workspace API behavior remains the default only when the authenticated user has exactly one active membership.

## Alternatives rejected

- **Global IDs as authorization**: rejected because guessed IDs create IDOR and foreign IDs can cross tenant relationships.
- **One database per tenant**: rejected for the current SQLite/Container Apps deployment and operational scale.
- **Schema-per-tenant**: rejected because migrations, backups and Prisma support become materially more complex.
- **Client-only workspace filtering**: rejected because it provides no security boundary.
- **Separate databases only for later enterprise customers**: may be reconsidered as a physical-sharding option, not as the logical ownership model.
- **Permanent platform super-admin bypass**: rejected; support must be explicit, time-bounded where feasible and audited.

## Non-goals

- Moving to Azure SQL or another database.
- Implementing subscription billing or payment collection.
- Redesigning quote/invoice documents as separate models in #80.
- Migrating source-image URLs into tenant blob storage.
- Automatic deletion of old/ambiguous files.
- Production Azure changes, credentials or configuration.

## Issue mapping

| Work | Issue |
| --- | --- |
| Workspace creation, selection, atomic owner membership and request context | #81 |
| Invitation lifecycle, secure token representation and workspace-scoped uniqueness | #82 |
| Owner/Staff matrix, platform support and centralized permissions | #83 |
| All route/query/relationship ownership and scoped uniqueness | #84 |
| File metadata, storage partitioning and authorization | #85 |
| Registration, login and onboarding | #86 |
| Cross-workspace release-gate tests and migration assurance | #87 |
| Read-only migration pre/post verification and uniqueness cutover evidence | #104 |
| Backup/restore redesign | Follow up as the existing #88/#89 work named by the dependent issues; disable unsafe global restore until then |
| Integration callback authentication and tenant-bound device credentials | Propose a separate issue |
| Stable Customer and Material foreign keys for job history/purchases | Propose a separate issue or explicit #84 follow-up |

## Required review decisions

Approval of this ADR confirms:

1. shared database and row-level tenancy;
2. global identity plus workspace-owned membership/role/settings;
3. request selector plus server-side membership validation on every request;
4. composite same-workspace foreign keys and scoped natural uniqueness;
5. metadata-authorized, workspace-partitioned storage;
6. one designated legacy workspace and a coordinated expandable migration;
7. explicit no-bypass support access and tenant-bound integrations.

## Approved security conditions

The architecture approval is conditional on all of the following:

1. **The server is the security boundary.** Resolve the active workspace from the user's current membership on every request. A client workspace ID is only a selection request. Missing, stale, removed or ambiguous membership fails closed.
2. **Every operation is workspace-scoped.** Reads, updates and deletes constrain by record ID and workspace ID. Every related ID is validated as same-workspace, with database constraints as a second line of defence.
3. **Roles are workspace-specific.** #83 must approve the Owner/Staff permission matrix before authorization checks are implemented. There is no implicit administrator bypass; support access must be explicit, limited and audited.
4. **Files and destructive operations are protected early.** File authorization uses workspace-owned metadata rather than filenames. Global restore, seed and backup actions remain disabled or restricted to a separate platform recovery path until they are safe for one workspace.
5. **Migration remains compatibility-safe.** Existing global uniqueness remains until every writer is workspace-aware. Migration must be rehearsed on a copy with record/file verification and a documented rollback boundary before multiple workspaces are enabled.
6. **Direct security tests are the release gate.** Two-workspace API and database tests must cover guessed IDs, relationship injection, stale/changed roles, file access, imports, destructive restore and migration evidence. UI-only tests do not satisfy this gate.

## Expected implementation surface

No implementation is authorized by #80, but the approved design is expected to affect:

- `backend/prisma/schema.prisma` and new ordered Prisma migrations;
- `backend/src/auth.ts`, `authMiddleware.ts` and workspace/access services;
- every route under `backend/src/routes/`, especially `admin.ts`, `jobs.ts` and `bambu.ts`;
- `backend/src/index.ts` file serving and route mount enforcement;
- `backend/src/storage/`, upload handling and the proposed file metadata model;
- `frontend/src/auth.ts`, `AuthGate.tsx`, `AuthContext.tsx`, API helpers and workspace switching UX;
- browser-local billing cache and all backup/report/invoice export inputs;
- `scripts/auth.test.js`, new route/database/file/migration integration tests and CI commands;
- `docs/authentication.md`, `docs/storage.md`, release notes and the migration runbook.

The principal compatibility risks are mixed old/new application instances, SQLite table rebuilds, removal of global unique indexes too early, broken same-workspace foreign IDs, flat file references, client-held billing cache and global destructive restore behavior. The phased plan in `workspace-migration-plan.md` is the required compatibility gate.

