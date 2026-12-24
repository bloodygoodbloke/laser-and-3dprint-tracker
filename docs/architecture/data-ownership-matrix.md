# MakerFlow data ownership matrix

Status: proposed for #80; review this before implementing #81.

Ownership classes:

- **Global**: identity or platform data, not a customer workspace's operational data.
- **Workspace root**: directly owned by a workspace.
- **Workspace child**: indirectly owned through a relationship but still carries redundant `workspaceId` for query and integrity enforcement.
- **Compatibility-only**: legacy representation that must be migrated, not a permanent authorization source.

## Database models

| Model / current source | Current access | Target ownership and source of truth | Relationships and integrity | Current uniqueness/index concerns | Migration treatment | Required tests |
| --- | --- | --- | --- | --- | --- | --- |
| `BillingSetting` (`schema.prisma:10-50`) | Billing GET/POST, job costing, admin backup/restore (`billing.ts:37-131`, `jobs.ts:400-432`, `admin.ts:52-112,343-371,547-607`) | Workspace root; exactly one row per workspace | `workspaceId` FK to `Workspace`; `workspaceId @unique` | Currently arbitrary first row; no uniqueness | Add/backfill `workspaceId`; consolidate/preflight duplicate rows; do not select `findFirst` after cutover | A cannot read/change B; duplicate creation rejected; costing uses only active workspace |
| `Customer` (`schema.prisma:52-61`) | Customer CRUD/order history and backups | Workspace root | Future `Job.customerId` must be a same-workspace FK; current `Job.customer` remains compatibility text during transition | No email/name uniqueness | Add/backfill `workspaceId`; plan stable customer identity mapping for `Job.customer` strings | CRUD and order-history guessed IDs; duplicate names in different workspaces allowed |
| `Job` (`schema.prisma:63-104`) | Job CRUD, uploads, costing, CSV/backup, reports, telemetry | Workspace root | Same-workspace relationships to materials, cost, customer, files and Bambu records | `jobNumber` is globally unique | Add/backfill `workspaceId`; replace unique with `(workspaceId, jobNumber)` after workspace-aware writers | list/detail/update/delete/cost/export with A/B IDs; per-workspace sequence; cross-workspace customer/material IDs |
| `Material` (`schema.prisma:106-118`) | Material CRUD, CSV import, job material links, Bambu stock deduction, backups | Workspace root | Same-workspace `JobMaterial`; CSV natural key scoped to workspace | No useful matching index | Add/backfill `workspaceId`; define import upsert key and index `(workspaceId,name,type,unit,color)` if required | CSV upsert cannot affect B; job cannot reference B material; stock changes scoped |
| `Supplier` (`schema.prisma:120-130`) | Supplier CRUD and purchase/backup paths | Workspace root | Same-workspace `MaterialPurchase` relation | No natural-key uniqueness | Add/backfill `workspaceId` | A cannot list/read/update/delete B supplier or create purchase against it |
| `BambuDevice` (`schema.prisma:132-147`) | Dashboard/status and ingest/upsert | Workspace root; integration credential and server-side binding choose workspace | Parent of all Bambu rows | `serial` is globally unique and must become `(workspaceId,serial)` | Add/backfill `workspaceId`; migrate same serial in multiple workspaces safely; retain global index until writers bind workspace | A/B same serial; foreign callback/serial cannot update other workspace; dashboard isolation |
| `BambuMachineStatus` (`schema.prisma:149-165`) | Dashboard/status, ingest, backup/restore | Workspace child of `BambuDevice`; optional same-workspace `Job` | FK on `(workspaceId,deviceId)` and optional `(workspaceId,jobId)` | Index is only `(deviceId,reportedAt)` | Add `workspaceId`; backfill from device and verify optional job | list/ingest with foreign device/job IDs; composite FK failure |
| `BambuEvent` (`schema.prisma:167-178`) | Dashboard and ingest/event | Workspace child | Same-workspace device/job | Index is only `(deviceId,createdAt)` | Backfill from device; reject device/job mismatch | event changes no B job; payload cannot reference B records |
| `BambuSpoolInventory` (`schema.prisma:180-191`) | Ingest status, adjustments, dashboard, backup | Workspace child | Same-workspace device | `(deviceId,slotName)` unique; target includes workspace/revised composite parent | Backfill from device; replace uniqueness only after cutover | A cannot enumerate/adjust B spool |
| `BambuUsageLog` (`schema.prisma:193-205`) | Ingest, maintenance calculations, backup | Workspace child | Same-workspace device/job | Index is only `(deviceId,createdAt)` | Backfill from device; verify job match | usage aggregates do not mix workspaces |
| `BambuMaintenancePrediction` (`schema.prisma:207-219`) | Dashboard, recalculated from usage/errors | Workspace child | Same-workspace device | `(deviceId,component)` unique | Backfill from device; preserve one prediction per device/component/workspace | B failures do not affect A risk |
| `BambuFailureLog` (`schema.prisma:221-235`) | Device errors, dashboard, job failure updates | Workspace child | Same-workspace device/job | Index is only `(deviceId,createdAt)` | Backfill from device; verify optional job match | A cannot see/create/update B failure/job state |
| `MaterialPurchase` (`schema.prisma:237-247`) | Supplier purchase GET/POST and backups | Workspace child of `Supplier` | Same-workspace supplier; future `materialId` should be same-workspace rather than free text | No tenant index | Add `workspaceId`; composite FK to supplier | create purchase with B supplier rejected; restore/remap IDs inside one workspace |
| `JobMaterial` (`schema.prisma:249-260`) | Nested in job create/update/read; stock usage; backups | Workspace child of `Job` and `Material` | Composite FKs to both parent aggregates | No unique/index on `(jobId,materialId)` or tenant columns | Add `workspaceId`; backfill from job and verify material match; decide duplicate line semantics | nested create/update cannot mix workspaces; DB direct insert fails |
| `JobCost` (`schema.prisma:262-273`) | Job detail/calculate-cost and backup | Workspace child of `Job` | Exactly one cost per job | Global `jobId` unique; target `(workspaceId,jobId)` plus same-workspace FK | Add/backfill `workspaceId`; retain job relationship and one-per-job behavior | calculate B job denied; cross-workspace DB insert rejected |
| `BillingAuditLog` (`schema.prisma:275-283`) | Billing/job mutations and audit list/backup | Workspace root/child of a workspace entity | `entityId` is polymorphic text; no FK possible until entity type is normalized | Current migration-only `(entityType,createdAt)` index; missing in Prisma schema | Add `workspaceId`, index it, and strip object details that are not permitted in logs | A audit list contains no B changes; restore is workspace-local |
| `EstimateTemplate` (`schema.prisma:285-301`) | Template CRUD and backup | Workspace root | No relations currently | Migration-only name/updatedAt indexes; no tenant predicate | Add `workspaceId`; tenant indexes; decide scoped name uniqueness only if user-visible semantics require it | CRUD guessed IDs and list isolation |
| `Workspace` (`schema.prisma:303-309`) | Auth/default selection, `/api/me` | Tenant root; not itself owned by another workspace | Parent of membership, invite and all workspace data | No uniqueness on name, which is acceptable | Use existing single row as legacy workspace; add updated state only if required | only authorized members can list/read it; creation creates Owner atomically |
| `User` (`schema.prisma:311-318`) | Auth upsert and access administration | Global identity | Membership is the only path into tenant data | `subject` globally unique | Keep global; normalize email; do not add tenant role here | same subject can hold memberships in A/B without duplicated identity |
| `Membership` (`schema.prisma:320-330`) | Auth selection and access management | Workspace-owned | `(userId,workspaceId)` and unique identity pair; role/state workspace-specific | Unique index is user-first; workspace-first reads need an index | Add lifecycle state, updated/removed audit timestamps as #81/#83 require; preserve current rows | stale/removed member fails; no last-owner removal; A membership cannot authorize B |
| `Invite` (`schema.prisma:332-339`) | Invitation acceptance/management | Workspace-owned | One invite belongs to one workspace and role | `email` is globally unique, so same email cannot be invited by A and B | #82 changes to normalized email, token digest, expiry/status, and `(workspaceId,normalizedEmail)` pending uniqueness | replay, expiry, mismatch, cross-workspace token confusion, duplicate acceptance |

## Special representations of missing domain models

Quotes, invoices and payments are not separate current tables.

- `Job.status` carries quote/job lifecycle values.
- `Job.paymentStatus`, `depositPaidAmount`, setup/delivery/rush fields and `JobCost.customerCharge` carry financial state.
- Invoice/quote output is generated by frontend code (`frontend/src/JobInvoice.tsx`, `invoicing.ts`) from an authorized job and billing settings.

For #80 these fields are **Job-owned workspace data**. Creating separate Quote/Invoice/Payment models is a future product decision, not a hidden prerequisite. If introduced, every model and relationship must be workspace-owned and same-workspace constrained.

## File and export ownership

| File type/current source | Current behavior | Target ownership and keying | Migration treatment | Required tests |
| --- | --- | --- | --- | --- |
| Uploaded job attachment (`Job.filePath`; `jobs.ts:169-209`) | Generated flat UUID filename in local/Azure storage; DB stores `/uploads/<name>` | `FileAsset` row plus workspace key `workspaces/<workspaceId>/files/<assetId>.<ext>`; owner is a job | Inventory every referenced name, copy/rename behind a manifest, verify hash/count, retain old object until cutover | guessed filename, guessed asset ID, A/B job upload/delete/download, expired URL if introduced |
| Remote source image (`Job.sourceImageUrl`) | URL only; refreshed server-side from model source | Metadata owned by `Job`; never treated as a stored file | Backfill through Job ownership; no bytes to move | A cannot refresh/read B job image metadata |
| Browser invoice/quote/PDF/print output | Generated client-side from loaded data and then saved by browser | Derived from authorized workspace records; add workspace/version to filename/manifest if exported | No persistent migration; do not retain bytes on server unless a FileAsset is created | direct API and UI cannot build from B data |
| Jobs/materials CSV import/export | Browser builds CSV from authorized API data; backend material import writes globally | Workspace-owned transient export; import creates active-workspace records only | Add format/version and workspace validation; reject a foreign-workspace manifest | A cannot export/import B; malformed/duplicate/cross-workspace references fail safely |
| Report CSV | Client-side derived export (`frontend` report flow) | Workspace-owned transient export | No server bytes | A report totals never contain B |
| Selected/full JSON backup | `admin.ts` exports/replaces global data; frontend assembles sections | Versioned workspace manifest; restore only active workspace; platform disaster restore is separate | Inventory all sections; preflight schema/version; transactional workspace replacement; include file manifest without embedding bytes | A cannot export/restore B; imported IDs remapped; interrupted restore leaves A consistent and B untouched |
| Legacy unreferenced storage object | `storage.list()` sees it; admin check cannot associate it | `FileAsset` with `LEGACY_ORPHAN` state owned by initial workspace only after manifest review | Never delete silently; retain and report; no route can fetch by raw key | orphan not exposed, remains restorable, no cross-workspace overwrite |
| Browser-local billing backup (`frontend/src/billingSettings.ts`) | Local storage is per browser, not server-authorized | Compatibility cache keyed by workspace and cleared/reloaded on switch | Add workspace key or remove; migration cannot trust old global cache for a different workspace | switching workspaces never imports A settings into B |
| Database snapshot/production recovery archive | Outside the current app model; issue #80 requires backup planning | Platform-only, encrypted at rest by existing provider; not exposed to workspace users | Take pre-migration snapshot and object inventory; retain per recovery policy | restore drill proves no tenant merge, records/file counts and checksums |

## Ownership rules for nested data

- A route must scope root lookup by `{ id, workspaceId }`.
- Nested IDs are not evidence of authorization. Validate every referenced material, supplier, customer, device and job belongs to the resolved workspace.
- A relation may be omitted by policy, but a row that exists in another workspace must be rejected rather than treated as missing after mutation.
- Restore/import ID maps are local to the one workspace and operation transaction.
- Cache keys, exports, telemetry reports, logs and background payloads include workspace identity.
- No list, search, aggregate, count, report or maintenance process may scan all workspace rows for a tenant request.

## Gaps requiring explicit follow-up

1. Add `FileAsset` and file ownership under #85.
2. Decide and implement a stable `Job.customerId` and material-purchase-to-material relationship; track under #84 or a dedicated issue.
3. Add integration credentials and callback authentication for Bambu; a separate issue is required.
4. Redesign platform backup/restore and recovery operations under #88/#89, or keep all global restore endpoints unavailable to workspace users.
5. Decide whether invite/account lifecycle audit and platform support audit become one security audit model or separate models.

