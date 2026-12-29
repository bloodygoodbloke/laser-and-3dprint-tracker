# Authentication and access (issue #26)

The backend requires a signed-in user for everything except `GET /api/health` and `GET /api/version`. This includes `/api/*`, `/uploads/*` and `/makerworld-test`.

## Workspace lifecycle

Users can create a workspace and become its Owner atomically, list only workspaces
where they have an active membership, switch by sending a validated
`X-Workspace-Id` selector, and rename the selected workspace as an Owner. The
backend rejects foreign or stale selectors. If a user has multiple active
memberships and no selector is supplied, data APIs return
`409 WORKSPACE_SELECTION_REQUIRED`; the browser persists an explicit selection.

Operational data isolation and workspace-safe files/backups remain under separate
implementation work (#84 and related issues). Do not onboard independent
customers as isolated tenants until that work and its two-workspace release gate
are complete.

## How it works

- Sign-in is handled by Microsoft Entra (a separate MakerFlow email and password account at launch; Google, Apple and others are tracked in #35). The browser sends the token as `Authorization: Bearer <token>`; the backend verifies the signature, issuer and audience, then maps the user to a workspace.
- Access is by invitation. An Owner creates a workspace-scoped, role-bound invitation and shares the one-time link shown in Admin. The recipient must sign in with the invited email and then accepts the expiring token explicitly; viewing the app or merely signing in never consumes an invitation.
- Owners create invitations in **Admin > Workspace access**. Enter the intended email and role, select **Send invite**, then copy the one-time link and send it through a trusted channel. The recipient opens the link, signs in with that exact email and chooses **Accept** or **Decline**. A resend replaces the old token, and cancellation invalidates it immediately.
- Invitation tokens are generated with 256 bits of randomness and only their SHA-256 digest is stored. They are single-use, expire after `INVITE_TTL_HOURS` (168 by default), and are invalidated on acceptance, decline, cancellation or resend. The same normalized email may hold independent invitations in different workspaces.
- Emails in `SUPER_ADMIN_EMAILS` retain an explicit support flag, but that flag is not a workspace role and cannot bypass membership or permission checks. On first sign-in in a single-workspace deployment, configured super admins and emails in `OWNER_EMAILS` receive a one-time bootstrap Owner membership. After the identity exists, removing its membership is authoritative; the configuration does not recreate access.
- The additive workspace migration backfills existing business records to the initial workspace. Database API routes now enforce active-workspace ownership; file-byte ownership and complete backup/recovery isolation remain follow-up work.
- **Admin > Workspace access** (Owner only) lists members and invitations for the selected workspace. You can invite by email, cancel an invite, change active roles and remove access.
- The sign-in page shows only the MakerFlow logo; business name and logo are workspace settings and appear after sign-in. Signed-in users have a **Log out** button in the header.
- If the Entra settings are missing the protected routes return `503` (fail closed). `AUTH_DISABLED=true` skips authentication and is ignored when `NODE_ENV=production`.
- CORS is limited to `CORS_ORIGIN` (none in production). Bearer tokens are not sent automatically by browsers, so classic CSRF does not apply.

## Permissions

- **Staff** can use shared workshop APIs, including jobs, customers, materials, uploads and equipment, and can read billing settings needed by the application.
- **Owner** can change billing/business/equipment settings, read billing audit history, and use admin backup exports, restores, storage checks, CSV import and material seed. These checks are enforced by the API, including the legacy materials restore endpoint.
- **Bambu ingestion and simulation writes are Owner-only.** The dashboard/status reads remain available to active workshop members while the integration is marked as coming soon.
- **Workspace access management** requires the Owner role in the selected workspace. A server-configured super admin with Staff membership does not receive Owner permissions.
- Invitation creation, resend, cancellation, acceptance and decline are rate-limited. Acceptance verifies the authenticated identity's normalized email and the token's workspace/role server-side. Invalid, expired, replayed, cancelled and email-mismatched tokens return the same generic invitation error.
- Membership acceptance, role change and removal are recorded in `MembershipAudit`.
- Removing or demoting the final `Owner` is rejected by the backend, so the workshop cannot be left without an Owner through user-access management.
- Keep at least one Owner membership per workspace. Super-admin configuration does not replace the workspace-specific Owner role.
- Users may hold multiple active memberships, but every tenant request must resolve one selected workspace server-side. Missing, foreign, removed or suspended membership context fails closed.
- Membership roles other than `Owner` and `Staff` are rejected. New privileged routes must apply an explicit permission check; placing a route behind authentication alone is not sufficient.
- The approved role/permission map is documented in `docs/workspace-permission-matrix.md`.
- Workshop data is not yet isolated by workspace. Until #36 is implemented, backups and other workshop APIs operate on the shared data.

## Tenant inventory and migration design (issue #80)

This section describes the intended migration, not an implemented security boundary. Do not onboard independent customers into the same deployment until the data, file and operation isolation work and two-workspace tests are complete. Existing workspace records and memberships alone do not isolate data.

### Data ownership

| Data | Current relationships and intended ownership |
| --- | --- |
| `Workspace` | Tenant boundary; its ID remains stable. |
| `User` | Global identity keyed by token subject; a user may have memberships in multiple workspaces. |
| `Membership`, `Invite` | Workspace-owned access records. Membership links a user and workspace; invitations must be independently scoped to each workspace. Pending users without a membership are global identities, not a workspace's user list. |
| `BillingSetting` | Workspace-owned business, theme, pricing and machine electricity settings; intended as at most one settings record per workspace. Existing duplicate rows require explicit reconciliation before adding that constraint. |
| `Customer`, `Material`, `Supplier`, `EstimateTemplate` | Workspace-owned records. `Job.customer`, `MaterialPurchase.materialName` and similar name fields are strings rather than foreign keys; do not infer ownership by matching names. |
| `Job` | Workspace-owned job, queue, quote, invoice, source-image metadata and file reference. Its materials and cost belong to the same workspace. |
| `JobMaterial` | Links a job and material; both ends and the link must have the same workspace. |
| `JobCost` | Belongs to one job and its workspace. |
| `MaterialPurchase` | Belongs to a supplier and its workspace. |
| `BillingAuditLog` | Workspace-owned history; `entityType` and `entityId` are not database relations and may refer to a deleted entity. Retain ownership independently of the referenced record. |
| `BambuDevice` | Workspace-owned device and its telemetry, inventory and maintenance data. |
| `BambuMachineStatus`, `BambuEvent`, `BambuUsageLog`, `BambuFailureLog` | Belong to a device; their optional job reference, if present, must belong to the same workspace as the device. |
| `BambuSpoolInventory`, `BambuMaintenancePrediction` | Belong to a device and its workspace. |
| Uploaded files | Workspace-owned `FileAsset` metadata is the authorization source of truth. `Job.filePath` is an opaque `/uploads/<asset-id>.<ext>` reference; bytes use workspace-partitioned storage keys. Legacy referenced files retain their flat key behind migrated metadata. |
| Backups, exports and reports | JSON backups currently contain business records and file references, not file contents or access records. Reports are derived from business data. All must be scoped to the authorized workspace, including reconciliation and legacy import/restore paths. |

No background worker or scheduler is present in `backend/src`; any future or externally scheduled work must carry a workspace context. Device telemetry and MakerWorld integrations must also operate only on the authorized workspace's records. The current super-admin access listing includes global users, and requires separate isolation review.

### Intended constraints

Keep all existing primary IDs stable and globally unique; possession of an ID must never grant access. Add a required workspace foreign key to each business and telemetry table, including dependent tables. Use workspace-aware foreign keys or equivalent database-enforced constraints so job/material, job/cost, supplier/purchase and device/telemetry/job relationships cannot cross workspaces. Scope reads, writes and relationship validation using verified server-side membership; a client-selected workspace is only a selection, not authorization.

| Current unique key | Intended treatment at isolation cutover |
| --- | --- |
| `Job.jobNumber` | Replace with `(workspaceId, jobNumber)` and scope number allocation, retry, imports and restores to the workspace. Check legacy values before migration. |
| `BambuDevice.serial` | Replace with `(workspaceId, serial)` so separate customers can register their own devices; device integrations must resolve serials within a workspace. |
| `Invite.email` | Replace with `(workspaceId, email)` using consistent normalized email handling; invitation acceptance must identify the intended workspace without moving or consuming another workspace's invite. |
| `User.subject` | Retain global uniqueness for identity; validate the issuer and subject before resolving membership. |
| `Membership(userId, workspaceId)` | Retain; role and authorization are workspace-specific. |
| `JobCost.jobId` | Retain the one-cost-per-job invariant, with same-workspace relation enforcement. |
| `BambuSpoolInventory(deviceId, slotName)` and `BambuMaintenancePrediction(deviceId, component)` | Retain per-device uniqueness; enforce that the device and dependent row share a workspace. |

Other business names and email addresses have no schema-level uniqueness today; do not impose new global constraints on them. Enforce at most one billing setting per workspace only after reconciling existing duplicates.

The coordinated ownership migration replaces the global `Job.jobNumber` and `BambuDevice.serial` indexes with workspace-scoped uniqueness. Invitations use `(workspaceId, email)`, and `BillingSetting` is unique by workspace. Trigger checks additionally reject null ownership and cross-workspace relationships.

The cutover migration stops on null-owned or cross-workspace records, creates workspace-scoped natural indexes, and installs triggers enforcing the same-workspace rules for future writes. Prisma ownership fields are required. File metadata/storage partitioning and recovery evidence are still separate #85/reliability work, so independent customer onboarding remains disabled.

The initial additive migration deliberately leaves existing unique indexes unchanged so current application writers continue to work. This means job numbers and device serials remain globally unique for now; replace those constraints only in the later writer/isolation cutover.

### Migration and deployment sequence

1. Keep the installation single-workspace. Inventory existing workspaces, memberships, records, duplicate billing settings, file references and foreign-key inconsistencies. The existing auth migration creates a workspace and auth selects the oldest workspace; if the intended legacy owner is ambiguous, stop and have an operator identify it rather than assigning data to an arbitrary tenant. Preserve its ID; create an initial workspace only if none exists.
2. Stop all writers and scheduled operations. Take and verify a consistent SQLite database snapshot, including migration history and any WAL state, plus a matching copy of local files or blobs. JSON exports alone are not a complete rollback backup. Rehearse on a copy of the real database and storage.
3. Migration `20261212120000_add_initial_workspace_ownership` adds nullable workspace foreign keys and indexes to every tenant-owned table, and backfills existing rows to the sole workspace without changing primary IDs or file references. It aborts before changing the schema if there are zero or multiple workspaces. Rehearse it against the backed-up database; verify counts, non-null ownership and foreign keys. It does not rename the workspace or create/change a user or membership. Existing writers remain compatible, but rows they create after this migration have a null workspace until writer paths are upgraded.
4. Upgrade every writer, reader and restore path to use verified workspace context, including job numbering, cost and invoice flows, imports, exports, telemetry, audit, file access and both full and partial restores. Partition new uploads and authorize legacy references; do not trust a backup's workspace ID or file path. Legacy single-workspace backups require an explicit authorized legacy-workspace restore policy; do not silently import them into another tenant. Test that restoring one workspace cannot read, delete, overwrite or link to another.
5. Once old writers and revisions are stopped and all rows and relationships are verified, enforce non-null workspace ownership, workspace-aware constraints and the intended unique indexes. SQLite table rebuilds must preserve data and indexes. Keep workspace creation and independent customer access disabled until all API, storage and backup paths are isolated and cross-workspace negative tests pass.
6. Deploy with a coordinated maintenance window or equivalent write fencing: the container runs `prisma migrate deploy` at startup, and an older revision writing to the same SQLite database could otherwise create unowned rows. Verify migration status, record counts, existing user access, job/material links, billing, file previews and backup/restore on the migrated deployment before reopening writes.

For rollback, prefer a forward fix. Before any new writes, restore the verified database snapshot **and matching file snapshot**, then redeploy the compatible prior application. After writes resume, restoring the snapshot loses later changes: stop writes, preserve the current database and files, and reconcile or recover those changes explicitly. Never roll back to the unscoped application once independent workspaces exist; it can expose or overwrite their data. A successful migration alone is not proof of isolation.

### Legacy database preflight

Run the read-only preflight on an offline, consistent copy of the SQLite database, using the repository's Node version:

```bash
node scripts/workspace-migration-preflight.js /absolute/path/to/snapshot.db
cd backend && npm run test:workspace-migration
```

Run it against the **pre-migration** snapshot. It reports table counts, foreign-key violations, job file-reference counts and shared paths. Exit code 1 indicates blockers (zero or multiple workspaces, multiple billing settings, broken foreign keys, or business ownership columns already present); exit code 2 indicates a usage, database or schema error. It does not choose a workspace, modify data, validate storage contents or establish migration safety. Verify the intended owner and files separately, and repeat the checks against a fresh consistent snapshot after stopping writers.

For an installation expected to have exactly one member and no invitations, optionally provide the expected workspace name and owner sign-in email as two additional arguments:

```bash
node scripts/workspace-migration-preflight.js /absolute/path/to/snapshot.db "Workspace name" "owner@example.com"
```

This also blocks on a name mismatch, an absent, ambiguous or non-Owner membership, extra memberships or outstanding invitations. This optional mode is only for a deployment that already has the owner provisioned; it is not a migration prerequisite for a fresh installation where the configured owner has not signed in yet. Email matching is case-insensitive, but an email match alone does not verify the Entra subject: confirm the identity independently. Command-line arguments may be visible in shell history and process listings. This check neither renames the workspace nor changes access.

After the additive migration, run the read-only post-backfill check against a fresh consistent snapshot with writers stopped:

```sh
node scripts/workspace-migration-preflight.js --post-backfill /absolute/path/to/snapshot.db
```

It reports unowned rows per business table and mismatched workspace IDs for each actual parent relation, in addition to the preflight counts and foreign-key checks. A partial schema, null owner, cross-workspace relation, multiple workspaces or other blocker returns exit code 1. Optional job references without a job are not mismatches; missing referenced records are reported as foreign-key violations. This check is for the single-workspace migration, not proof of API, file or backup isolation; repeat it after stopping all legacy writers because they can still create unowned rows.

The migration backfills records to the database's one existing workspace; it does not set a customer-specific name such as `CJM design` or bind the workspace to an email. Configure the intended owner through the server-side `OWNER_EMAILS` setting before first sign-in (or verify the existing membership); do not store identity or workspace-specific values in a shared migration.

## Settings

| Variable | Purpose |
| --- | --- |
| `ENTRA_ISSUER` | Token issuer of the External ID tenant |
| `ENTRA_JWKS_URI` | The tenant's signing-key (JWKS) URL |
| `ENTRA_CLIENT_ID` | App registration client ID (token audience) |
| `SUPER_ADMIN_EMAILS` | Super admin email(s) |
| `OWNER_EMAILS` | Extra bootstrap owner emails |
| `CORS_ORIGIN` | Allowed browser origins |
| `APP_BASE_URL` | Public origin used in invitation links; defaults to the current request origin |
| `INVITE_TTL_HOURS` | Invitation lifetime in hours, clamped between 1 and 720; defaults to 168 |

## Frontend settings

Set in `frontend/.env.local` (build-time): `VITE_ENTRA_CLIENT_ID` and `VITE_ENTRA_AUTHORITY` (for example `https://login.microsoftonline.com/<tenant-id>`; an External ID customer tenant uses `https://<tenant>.ciamlogin.com/<tenant-id>` instead, with the matching `ENTRA_ISSUER` and `ENTRA_JWKS_URI`). The app sends the signed-in user's ID token to the API, so the Entra app registration should include the optional `email` claim in the ID token. Directory accounts often have no `email` claim, so the backend falls back to the sign-in name (`preferred_username`); list that name in `SUPER_ADMIN_EMAILS` or invite it. Without these settings the app only works against a backend with `AUTH_DISABLED=true`.

For local development, use the repository's `start-local.sh` launcher. It explicitly enables `AUTH_DISABLED=true` for the local backend and clears the frontend's Entra settings for that Vite process, so stale production Entra values in `frontend/.env.local` do not make localhost show a broken sign-in screen. This override is local to the launcher; production sets `NODE_ENV=production`, where `AUTH_DISABLED` is ignored. If you run frontend/backend commands separately, configure the same local-only values yourself: backend `AUTH_DISABLED=true` and `NODE_ENV=development`, and unset `VITE_ENTRA_CLIENT_ID` / `VITE_ENTRA_AUTHORITY` for Vite. To test Entra locally instead, configure the backend's `ENTRA_ISSUER`, `ENTRA_JWKS_URI` and `ENTRA_CLIENT_ID` to match the frontend.

## Uploads

Files under `/uploads` require sign-in and an active membership in the asset's workspace. The raw route name is an opaque asset ID plus extension, never a storage filename. Guessed, missing and foreign-workspace asset IDs return 404. Because plain links and `<img>` tags cannot send the token, job file previews, Open file and Download file fetch the file with the token and show it from a temporary in-memory URL (`frontend/src/JobFilePreview.tsx`). Do not link to `/uploads/...` directly from the UI.

Uploads are limited to 10 MB and the server accepts SVG, STL, PNG, JPG/JPEG, WebP and GIF files. The backend checks both the filename extension and file contents; the browser's `accept` attribute and the supplied MIME type are not trusted. SVG content is rejected if it contains scripts, event handlers, active embedded elements, or external references. SVG responses use `nosniff`, a restrictive sandbox Content Security Policy and attachment disposition; the UI previews SVG through an authenticated fetch rather than a direct same-origin link. Files remain in memory until validation succeeds, then are written below `workspaces/<workspaceId>/files/` with matching `FileAsset` ownership metadata, size and SHA-256 checksum. Replacements and job deletion clean up only the asset's active-workspace storage key.

Focused checks cover accepted SVG/STL/image signatures, unsupported extensions, mismatched contents, unsafe SVG, empty files and the size limit. Run `npm run test:upload` from `backend/`.

## Production

- Set GitHub repository variables `ENTRA_CLIENT_ID`, `ENTRA_AUTHORITY`, `ENTRA_ISSUER` and `ENTRA_JWKS_URI`. The deploy workflow passes the first two to the Docker build as `VITE_ENTRA_*`, and sets `ENTRA_CLIENT_ID`, `ENTRA_ISSUER` and `ENTRA_JWKS_URI` on the Container App. The issuer and JWKS URI must match the configured tenant's OpenID Connect metadata.
- The Container App also needs `SUPER_ADMIN_EMAILS` and `CORS_ORIGIN` for production access management and cross-origin deployments. `NODE_ENV=production` is already set, so `AUTH_DISABLED` is ignored. The deploy workflow fails before updating the app if any backend token-verification variable is missing.
- Register the production URL as a **Single-page application** redirect URI. Plain http is only accepted for `localhost`, so use `http://localhost:5173` locally, not `127.0.0.1`.

## Not done yet

- Workspace-scoped API enforcement, non-null ownership for new writes, workspace-scoped uploads and backups. The initial nullable ownership columns and legacy-data backfill are in place, but old application write paths can still create unowned records.

Tests: `npm run test:auth` from `backend/`.

## MakerWorld browser requests

The authenticated `/makerworld-test` and MakerWorld browser import/metadata endpoints only navigate to HTTPS `makerworld.com` or its subdomains on port 443, without URL credentials. Each HTTP redirect is checked again, with at most four redirects and a 30-second navigation timeout. Scripts, service workers and subresources are disabled; pages requiring client-side rendering or a JavaScript challenge may not work.

Chromium uses a local forward proxy for these requests. The proxy resolves each destination itself, rejects empty, mixed public/private or non-public DNS answers, and connects to a validated public IP directly; Chromium still verifies the destination's TLS certificate. This prevents a second DNS lookup from changing the address after validation. Chromium's proxy bypass for loopback and direct DNS resolution are disabled. The policy assumes the local proxy and Chromium process are not modified or bypassed, and that the host's network does not transparently remap public IPs to internal services. Deployments should also restrict outbound network access independently.

Focused checks: `npm run test:makerworld-browser` from `backend/`.
