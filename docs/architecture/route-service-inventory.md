# MakerFlow tenant-sensitive route and service inventory

Status: #80 inventory complete; #84 route/service ownership implementation is complete for database records. Uploaded-file metadata/authorization (#85) and final backup recovery evidence remain separate.

All listed `/api` routes are behind the authentication gate. Database routes now derive `req.auth.workspaceId` from a server-validated active membership and scope tenant-owned reads/writes to it. The route/service inventory remains the coverage checklist for later file and integration work.

## Route inventory

### Identity, workspace and access

| Route | Current data access and risk | Required enforcement point | Work |
| --- | --- | --- | --- |
| `GET /api/me` (`access.ts:13`) | Reads current auth's workspace, but there is no workspace selection/list contract | Resolve current user; return memberships without leaking other users/workspaces; require a valid selected membership for tenant mode | #81, #86 |
| `GET /api/access` (`access.ts`) | Must list only members and invitations for the selected workspace | Owner permission; active memberships and safe invite state only | #82 implemented |
| `POST /api/access/invites` (`access.ts`) | Invitation creation must be workspace-scoped and cannot elevate roles | Owner permission; normalized `(workspaceId,email)` uniqueness; 256-bit single-use token with stored digest, expiry and rate limit | #82 implemented |
| `POST /api/access/invites/accept` and `/decline` | An untrusted token must not select a workspace or role | Identity-authenticated token lookup; exact email match; atomic single-use transition; generic errors and rate limits | #82 implemented |
| `POST /api/access/invites/:id/resend` and `DELETE /.../:id` | Old invitation tokens must not remain valid | Owner permission; token rotation or invalidation scoped to `{id,workspaceId}` | #82 implemented |
| `POST /api/access/users/:id/approve` (`access.ts`) | Role changes must not bypass the last-owner rule | Owner permission; active-member update; atomic last-owner check and audit | #82/#83 implemented |
| `DELETE /api/access/users/:id/membership` (`access.ts`) | Removal must invalidate later requests and preserve evidence | Owner permission; cannot remove self/last Owner; state transition plus audit | #82/#83 implemented |

### Jobs, costing and files

| Route | Current data access and risk | Required enforcement point | Work |
| --- | --- | --- | --- |
| `GET /api/jobs` (`jobs.ts:62`) | Global list with materials/cost | Query `workspaceId`; index list ordering | #84 |
| `POST /api/jobs` (`jobs.ts:67`) | Creates global job; sequence is globally computed; foreign material IDs accepted | Trusted workspace on create; workspace sequence generation; validate every material in active workspace | #84 |
| `POST /api/jobs/:id/upload` (`jobs.ts`) | Upload must authorize the job and retain one workspace-owned asset | `{id,workspaceId}` before upload; `FileAsset` metadata and `workspaces/<id>/files/` key; replacement cleanup | #85 implemented |
| `POST /api/jobs/:id/source-image` (`jobs.ts:211`) | Global job lookup, external fetch and cache update | `{id,workspaceId}`; SSRF checks remain; cache/write scoped to job | #84 |
| `GET /api/jobs/:id` (`jobs.ts:246`) | Global detail with materials/cost | `{id,workspaceId}` and same-workspace nested includes | #84 |
| `PUT /api/jobs/:id` (`jobs.ts:260`) | Global job; deletes/recreates JobMaterial by job ID; accepts foreign material IDs; logs billing audit globally | Service transaction scoped by workspace; validate job/material; audit same workspace; enforce permission | #84, #83 |
| `DELETE /api/jobs/:id` (`jobs.ts:384`) | Global dependent delete and job delete | `{id,workspaceId}`; delete/cleanup of owned file and nested rows in transaction | #84, #85 |
| `POST /api/jobs/:id/calculate-cost` (`jobs.ts:400`) | Selects arbitrary first billing setting and globally fetches job/materials, then writes cost | Resolve job and exactly one BillingSetting in workspace; scoped materials; workspace permission and idempotent upsert | #84, #83 |
| `GET /uploads/:name` (`routes/files.ts`) | Raw filenames must never authorize access | Resolve opaque asset ID plus active `workspaceId`; 404 for guessed or foreign assets | #85 implemented |

### Materials

| Route | Current risk | Required enforcement point | Work |
| --- | --- | --- | --- |
| `GET /api/materials` (`materials.ts:6`) | Global list | Scope query | #84 |
| `POST /api/materials` (`materials.ts:11`) | Global create | Set trusted workspace, role check | #84, #83 |
| `POST /api/materials/import-csv` (`materials.ts:30`) | Global natural-key lookup/update/create | Transaction, scoped match, format limit/validation, permission/audit | #84, #83 |
| `GET /api/materials/:id` (`materials.ts:78`) | Global IDOR | `{id,workspaceId}` with scoped jobs | #84 |
| `PUT /api/materials/:id` (`materials.ts:92`) | Global mutation | `{id,workspaceId}`, permission | #84, #83 |
| `DELETE /api/materials/:id` (`materials.ts:117`) | Global deletion; relation semantics may fail or expose existence | Scope and dependency policy; avoid existence oracle | #84 |
| `POST /api/materials/backup` (`materials.ts:128`) | Deletes every job/material and rebuilds globally | Disable for normal workspace users; replace with versioned active-workspace restore or remove alias | #88/#89 |
| `POST /api/materials/seed` (`materials.ts:164`) | Deletes all materials globally | Active-workspace-only seed; Owner permission; preserve existing B data and relationships | #84, #83 |

### Customers and suppliers

| Route | Current risk | Required enforcement point | Work |
| --- | --- | --- | --- |
| `GET /api/customers` (`customers.ts:6`) | Global list | Scope query | #84 |
| `POST /api/customers` (`customers.ts:11`) | Global create | Trusted workspace and permission | #84, #83 |
| `PUT /api/customers/:id` (`customers.ts:25`) | Global update | `{id,workspaceId}` | #84 |
| `DELETE /api/customers/:id` (`customers.ts:46`) | Global delete | Scope; define behavior of jobs currently joined by name | #84 |
| `GET /api/customers/:id/orders` (`customers.ts:57`) | Global customer lookup; jobs matched by mutable name, potentially exposing other tenant jobs | Scope customer and job; migrate to `customerId` where feasible | #84; proposed stable-relation issue |
| `GET /api/suppliers` (`suppliers.ts:6`) | Global list/purchases | Scope root and nested relations | #84 |
| `POST /api/suppliers` (`suppliers.ts:11`) | Global create | Trusted workspace and permission | #84, #83 |
| `PUT /api/suppliers/:id` (`suppliers.ts:28`) | Global update | `{id,workspaceId}` | #84 |
| `DELETE /api/suppliers/:id` (`suppliers.ts:51`) | Deletes global supplier purchases | Scope both parent and child; one transaction | #84 |
| `GET /api/suppliers/:id/purchases` (`suppliers.ts:65`) | Only supplierId; no root authorization | Verify scoped supplier then scope purchases | #84 |
| `POST /api/suppliers/:id/purchases` (`suppliers.ts:74`) | Foreign supplier ID can create cross-workspace purchase | Same-workspace supplier check and composite FK | #84 |

### Billing, estimates and audit

| Route | Current risk | Required enforcement point | Work |
| --- | --- | --- | --- |
| `GET /api/billing-settings` (`billing.ts:37`) | Arbitrary first global setting | Exactly one active-workspace setting | #84 |
| `POST /api/billing-settings` (`billing.ts:66`) | Updates arbitrary first row and strips no server-owned tenant field | Owner permission; trusted workspace; update one workspace row; audit | #83, #84 |
| `GET /api/billing-audit` (`billing-audit.ts:6`) | Global financial/security audit | Scope and Owner/authorized audit permission | #83, #84 |
| `GET /api/estimates/templates` (`estimates.ts:6`) | Global templates | Scope list | #84 |
| `POST /api/estimates/templates` (`estimates.ts:13`) | Global template | Trusted workspace and permission | #84, #83 |
| `PUT /api/estimates/templates/:id` (`estimates.ts:35`) | Global update by ID | `{id,workspaceId}` | #84 |
| `DELETE /api/estimates/templates/:id` (`estimates.ts:64`) | Global delete by ID | `{id,workspaceId}` and permission | #84, #83 |

### Bambu/device integration and cache

| Route | Current risk | Required enforcement point | Work |
| --- | --- | --- | --- |
| `GET /api/bambu/dashboard` (`bambu.ts:341`) | Global queries and process-global 10-second cache can return A data after a B request | Workspace key in cache and every query, or remove cache; permission | #84 |
| `GET /api/bambu/status` (`bambu.ts:355`) | Global status list | Scope and bounded pagination | #84 |
| `POST /api/bambu/ingest/status` (`bambu.ts:365`) | User payload chooses globally unique serial and optional global job; no integration credential | Server-bound integration workspace; scoped device/job; idempotency/abuse controls | #84 plus proposed integration issue |
| `POST /api/bambu/ingest/event` (`bambu.ts:437`) | Can update foreign job, material stock and failure data from payload | Workspace-bound callback; scoped device/job/material; transaction and replay handling | #84 plus proposed integration issue |
| `POST /api/bambu/simulate/tick` (`bambu.ts:517`) | Creates/updates a global serial and telemetry | Restrict to approved development/Owner action; trusted workspace | #83, #84 |

### Backup, restore, storage inventory and destructive maintenance

| Route | Current risk | Required enforcement point | Work |
| --- | --- | --- | --- |
| `GET /api/admin/storage/check` (`admin.ts:139`) | Lists all job references and all storage object names | Active-workspace jobs/assets and Owner/maintenance permission | #85, #88/#89 |
| `GET /api/admin/backup` (`admin.ts:147`) | Exports global jobs/materials/settings and related data | Workspace manifest and active-workspace query | #88/#89 |
| `POST /api/admin/backup` (`admin.ts:167`) | Deletes and recreates global jobs/materials; can detach B device references | Active-workspace transactional restore only; preflight/limit/permission/audit | #88/#89 |
| `GET /api/admin/backup/full` (`admin.ts:237`) | Full global data export | Active workspace only for customer UI; platform export separately authorized | #88/#89 |
| `POST /api/admin/backup/full` (`admin.ts:618`) | Deletes every business/device/audit table globally, then restores request payload | Disable until tenant-safe implementation; strict manifest, scoped transaction, ID remapping, file manifest and rollback plan | #88/#89 |
| `GET /api/admin/backup/customers` (`admin.ts:257`) | Global export | Scope and permission | #88/#89 |
| `POST /api/admin/backup/customers` (`admin.ts:262`) | Global customer deletion/recreate | Scoped transaction and Owner permission | #88/#89 |
| `GET /api/admin/backup/suppliers` (`admin.ts:283`) | Global supplier/purchase export | Scope and permission | #88/#89 |
| `POST /api/admin/backup/suppliers` (`admin.ts:297`) | Global delete/recreate and drops unmapped purchases | Scoped transaction; reject unresolved relationships; report skipped records | #88/#89 |
| `GET /api/admin/backup/machines` (`admin.ts:343`) | Global settings/device/telemetry export | Scope every related query | #88/#89 |
| `POST /api/admin/backup/machines` (`admin.ts:373`) | Global delete/recreate and may bind B jobs only by globally existing IDs | Workspace-only ID maps and composite relation validation | #88/#89 |
| `GET /api/admin/backup/billing` (`admin.ts:547`) | Arbitrary first global setting | Active-workspace setting only | #88/#89 |
| `POST /api/admin/backup/billing` (`admin.ts:578`) | Arbitrary first setting update/create | Scoped one-row replace; Owner permission and audit | #88/#89 |

### External fetches and support integrations

These routes do not persist tenant data in the current code, but still require an authenticated request, abuse controls and a workspace context in the audit stream. They must not accept tenant IDs from the requested external URL.

| Route | Current risk | Required enforcement point | Work |
| --- | --- | --- | --- |
| `POST /api/makerworld/import` (`makerworld.ts:212`) | External fetch/proxy and returned model hints | Valid membership; rate limit; approved host; no data persistence without scoped service | #84 |
| `POST /api/makerworld/metadata` (`makerworld.ts:226`) | External fetch/proxy | Same as above | #84 |
| `POST /api/makerworld/autofill` (`makerworld.ts:245`) | External fetch and untrusted draft | Same; persisted job still goes through scoped Job service | #84 |
| `POST /api/makerworld/print-profile` (`makerworld.ts:295`) | External fetch | Same as above | #84 |
| `POST /api/models/lookup` (`model-metadata.ts:182`) | External fetch/SSRF-controlled hosts and response | Valid membership, host/redirect policy, rate limit | #84 |
| `POST /api/models/preview` (`model-metadata.ts:227`) | External fetch/remote URL | Same as above | #84 |
| `GET /api/issues/status` (`issues.ts:60`) | Reads global server integration status | Any valid member; do not expose credentials | #83 if permissioned |
| `POST /api/issues` (`issues.ts:65`) | Uses global GitHub token and user content; can consume shared capacity | Explicit permission/rate limit; server adds workspace context without exposing internal ID to external issue unless approved | #83, proposed support-audit issue |
| `GET /makerworld-test` (`index.ts:98`) | Headless browser test endpoint | Disable outside development or require explicit platform diagnostic permission | proposed issue/operational hardening |

### Public and system paths

| Route | Classification |
| --- | --- |
| `GET /health` (`index.ts:35`) | Public dependency-free infrastructure probe; no tenant data |
| `GET /api/health` (`index.ts:94`) | Public-auth exception health response under middleware |
| `GET /api/version` (`index.ts:89`) | Public version metadata; no tenant data |
| frontend static/catch-all (`index.ts:87,138`) | Static content only; never a private file serving fallback |

## Service and non-route inventory

| Service/path | Tenant risk | Required change |
| --- | --- | --- |
| `auth.resolveMemberFromDatabase` (`backend/src/auth.ts`) | Must resolve one active membership and reject ambiguous selection | #81 implemented selector validation, workspace listing and active-membership lifecycle; role and permissions come from the current membership |
| `getBootstrapWorkspace` (`backend/src/auth.ts`) | Initial-owner bootstrap becomes ambiguous when multiple workspaces exist | Intentionally fails closed outside a single-workspace bootstrap; normal requests never use it for selection |
| `storage/*` (`storage/index.ts`, providers) | Storage bytes require metadata ownership | Hierarchical safe keys plus `FileAsset`; normal reads require metadata |
| `reconcileJobFiles` / `/api/admin/storage/check` | File checks must not expose another workspace | Active-workspace `FileAsset` checks, own-prefix orphan reporting and legacy unscoped reporting |
| Bambu dashboard cache (`bambu.ts:7-10,342-352`) | Cross-request cache is process-global | Key by workspace or remove; never cache a response before tenant context is resolved |
| job sequence helper (`jobs.ts:29-37`) | Global `jobNumber` scan and race retry | Workspace-scoped sequence strategy with concurrency-safe uniqueness |
| frontend fetch wrapper (`frontend/src/auth.ts`) | A stale or ambiguous selector must not silently choose a tenant | #81 persists an explicit `X-Workspace-Id`, clears stale selection, and presents workspace selection |
| frontend billing local cache (`frontend/src/billingSettings.ts:8,143-151`) | A global browser key can cross workspace switch | Namespace by user/workspace or remove |
| frontend reports/invoices/CSV (`App.tsx`, report and invoice components) | Derived files inherit whatever the API returns | Must consume scoped API only; tests must detect A/B data bleed |
| Prisma client (`backend/src/prisma.ts`) | No query extension/service guard prevents missing predicates | Add a scoped repository boundary or extension that requires context; verify no route bypass |

## #84 ownership evidence

- Jobs, materials, customers, suppliers/purchases, estimate templates, billing settings/audit, Bambu devices/telemetry and admin backup/export paths now apply active-workspace predicates.
- Job creation validates every material relationship in the active workspace. Bambu callbacks validate job/device references; cross-workspace job IDs are ignored and never linked.
- Admin exports include only active-workspace records, and restore/delete/seed operations affect only that workspace.
- `Job.jobNumber`, `BambuDevice.serial` and billing settings use workspace-scoped uniqueness.
- Database triggers reject null ownership, cross-workspace child relations and attempts to move owned records to another workspace.
- `scripts/workspace-isolation.test.js` directly exercises two workspaces and fails on guessed IDs, foreign relationships, cross-workspace exports/restores and duplicate-scope violations.
- #85 adds `FileAsset`, opaque-ID download authorization, workspace-partitioned storage keys, scoped replacement/deletion, safe restore metadata and legacy-reference migration.

## Complete coverage gate

Every route above must be checked off by #84/#85/#88/#89 with evidence. A route that is read-only, stateless or public still needs an explicit classification and test; omission is not acceptable merely because it does not currently write Prisma data.

