# MakerFlow workspace migration plan

Status: proposed for #80. No production migration, deployment or data operation is authorized by this document.

## Objectives

1. Preserve all existing costing and workshop data.
2. Assign every existing database row and file reference to exactly one initial workspace.
3. Prove same-workspace relationships and natural-key conflicts before enforcing constraints.
4. Keep global uniqueness temporarily while writers become workspace-aware.
5. Support repeatable preflight/post-backfill checks and a documented rollback boundary.

## Current-state risks

- Only `Membership` and `Invite` currently have workspace ownership.
- `20261101090000_auth_workspaces/migration.sql:38-39` inserts `My Workshop` but no domain row or file is linked to it.
- `Job.customer` and `MaterialPurchase.materialName` are strings, so their historical relationships require explicit mapping.
- `Job.jobNumber`, `BambuDevice.serial` and `Invite.email` have global uniqueness.
- `scripts/workspace-migration-preflight.js` exists on the aligned GitHub baseline and supports read-only legacy preflight plus `--post-backfill` verification. Its focused suite currently passes 10/10 tests.
- `admin` restore routes delete all global business data.
- Uploaded files use a flat name and only a job `filePath` reference.
- The initial ownership migration is present at `backend/prisma/migrations/20261212120000_add_initial_workspace_ownership/migration.sql`. It adds nullable workspace columns, assigns existing business records to the sole initial workspace, and creates workspace-first indexes. It deliberately does not yet enforce non-null ownership or replace the existing global natural-key indexes.

## Design principles

- Use one stable initial workspace ID recorded in a migration checkpoint, not a runtime `findFirst`.
- All backfill operations are restartable and report counts.
- Additive migration precedes destructive/constraint tightening.
- No tenant-aware application is deployed with unbackfilled non-null data.
- Existing global indexes remain until workspace-aware writers are deployed and verified.
- Restore is of the pre-migration snapshot; “undo migration” is not relied upon after new multi-workspace writes begin.
- Database, file-object and metadata manifests are versioned together.

## Phase 0: freeze and preflight

Before any schema change:

1. Stop or block writes for the maintenance window.
2. Take a database snapshot using the environment's supported backup mechanism.
3. Produce a storage object inventory containing key/name, size and cryptographic checksum.
4. Record schema migration status and application version.
5. Check:
   - exactly zero or one legacy workspace candidate;
   - no duplicate primary IDs or invalid foreign keys;
   - current counts for every model;
   - duplicate or blank job numbers and device serials;
   - each `Job.filePath` maps to exactly one stored object;
   - unreferenced objects and storage keys that cannot be parsed;
   - all telemetry device/job pairs are consistent;
   - every job-material/material-purchase relation resolves;
   - total billing settings and duplicate/ambiguous business settings;
   - database and blob object restore of the snapshot on an isolated copy.
6. Record representative costing results for a deterministic sample of 3D and laser jobs.

If any ambiguous ownership, corrupt relationship, duplicate natural key, missing referenced file or unsupported schema version is found, the migration must stop with a report. It must not silently choose a row.

## Phase 1: additive schema and legacy workspace

In migrations implemented by #81–#85:

1. Add a migration checkpoint/metadata record with a stable `initialWorkspaceId`.
2. If exactly one workspace already exists, adopt it. If none exists, create one in the migration. If more than one exists, stop; a legacy-only migration must not guess.
3. Add nullable `workspaceId` and supporting workspace-first indexes to domain tables.
4. Add `FileAsset` metadata with nullable legacy relationship fields.
5. Add an invitation lifecycle/token representation only in #82's design; preserve old invite data until it is verifiably migrated.
6. Do not remove global `Job.jobNumber`, `BambuDevice.serial` or `Invite.email` uniqueness yet.

All schema changes must have generated Prisma types checked and a fresh database migration test.

## Phase 2: idempotent backfill

Run in a transaction where SQLite permits; otherwise use resumable batches and a checkpoint.

Backfill to the initial workspace:

| Target | Source and checks |
| --- | --- |
| BillingSetting | Every row; if more than one, stop for explicit consolidation |
| Customer, Material, Supplier, Job, EstimateTemplate | Direct existing row assignment |
| JobCost, JobMaterial | Derive from `Job.workspaceId`; verify Job and Material workspaces match |
| MaterialPurchase | Derive from `Supplier.workspaceId` |
| BambuDevice | Direct existing row assignment |
| Bambu status/event/spool/usage/maintenance/failure | Derive from device; optional job must match or the run stops |
| BillingAuditLog | Derive from the referenced entity when unambiguous; otherwise assign to initial workspace only after manifest review because the legacy database is single-workspace |
| FileAsset | Build metadata from `Job.filePath`; each referenced object gets exactly one asset/relationship |

Idempotency rules:

- `where workspaceId IS NULL` updates only.
- A populated workspace different from the initial ID is a stop condition, except a previously completed checkpoint.
- Natural rows and assets are matched by stable legacy IDs/names, not array position.
- A rerun reports `created`, `updated`, `already-owned`, `skipped` and `failed`.
- A partial rerun resumes from a recorded batch; it never deletes completed rows.

## Phase 3: file assignment and copy

Storage key migration is separate from database ownership:

1. Manifest all references and physical objects.
2. For each referenced legacy object, create a `FileAsset` in the initial workspace and copy it to the new workspace-partitioned key.
3. Verify object size and checksum.
4. Update Job/FileAsset metadata atomically after the destination exists.
5. Leave the old object in place for the rollback window.
6. List unreferenced objects as legacy orphans. Do not delete them. Because the source deployment is single-workspace, they may be assigned as `LEGACY_ORPHAN` to the initial workspace only in a visible, auditable manifest; otherwise leave them outside the routable namespace.
7. After application and restore tests pass, old-object deletion requires a separate approved cleanup run.

Ambiguous duplicate file references are reported; the migration does not pick one owner.

## Phase 4: deploy workspace-aware readers/writers

Deployment order:

1. Generate and deploy code that accepts the additive nullable columns.
2. Resolve validated request context on every protected request.
3. Deploy tenant-scoped reads and writes for all routes/services listed in the route inventory.
4. Disable or block all unsafe global backup/restore/seed paths.
5. During the compatibility window, preserve the global indexes, so an old code instance cannot create the same global job/serial/invite key.
6. Run a post-deployment check for newly created null or wrong-workspace rows.

Do not remove the global indexes while old writers can run. The #104 read-only verification concept is the required gate before constraint cutover.

Before enabling a second workspace, the copy migration run must also have:

- a recorded rollback snapshot and exact rollback data-loss boundary;
- passing record-count, relationship, file-manifest and representative-cost comparisons;
- no unresolved preflight blockers;
- all destructive restore/seed paths disabled or verified as workspace-scoped;
- direct two-workspace API and database isolation tests passing.

## Phase 5: post-backfill verification

Required checks:

- zero null `workspaceId` on tenant tables;
- all child and parent workspace IDs match;
- every `JobMaterial`, `JobCost`, purchase and Bambu optional relation resolves in the same workspace;
- all current files have exactly one asset/manifest ownership decision;
- counts by table match preflight counts;
- one billing setting maximum per workspace;
- duplicate natural keys are reported;
- no global route or maintenance operation has reintroduced an unowned row;
- representative costing results, customer history and job/file references are unchanged.

The expected read-only verifier should support:

```sh
node scripts/workspace-migration-preflight.js /absolute/path/to/snapshot.db
node scripts/workspace-migration-preflight.js --post-backfill /absolute/path/to/snapshot.db
```

Both commands are implemented by merged #104 and verified on the aligned baseline. The post-backfill mode checks all 17 business ownership columns, null ownership, and the declared child/parent ownership relations without modifying the database.

## Phase 6: constraint tightening

Only after post-backfill verification passes and no old writer remains:

1. Make tenant `workspaceId` non-null.
2. Add required workspace foreign keys.
3. Replace relevant global natural-key indexes with workspace composite indexes.
4. Add composite parent uniqueness and same-workspace foreign keys for children.
5. Add missing Prisma declarations for audit/template indexes or remove them deliberately in migration.
6. Create a second workspace on an isolated copy and run #87's test matrix before production cutover.

This phase rebuilds SQLite tables where required. It must be tested from the pre-migration production-like snapshot, not only an empty database.

## Phase 7: cleanup

Only after separate approval:

- delete legacy flat storage objects after a second manifest/checksum verification;
- remove compatibility code for `Job.filePath` strings;
- remove legacy global indexes;
- delete migration-only support fields;
- reconcile the browser-local billing cache by workspace.

## Rollback and limits

### Before non-null/composite cutover

Rollback is:

1. stop writes;
2. restore the previous app revision;
3. keep additive columns and retain the single workspace;
4. continue using the original global indexes;
5. revert copied asset routing to the old storage reference while old objects still exist.

### During/after constraint cutover

There is no safe automatic down migration once users create A/B records, because collapsing workspace-scoped keys can create collisions and file namespaces differ.

Rollback requires:

1. stop writes;
2. restore the complete database/object snapshot;
3. roll back application and schema together;
4. discard post-snapshot writes or perform an approved reconciliation;
5. run costing/file/relationship verification.

The rollback point and data-loss window must be explicit in the deployment approval.

## Deployment compatibility

- The Prisma client and schema must be generated/deployed together.
- Migration mode is SQLite; use supported SQLite table-rebuild behavior and retain foreign-key checks.
- A canary release must not allow mixed old/new application instances once global uniqueness is removed.
- No production Azure resource, credential or configuration change is part of #80.
- Existing single-workspace users must receive exactly one active membership and retain current job numbers, settings, costs and files.

## Migration report

The final migration run must persist a non-secret report containing:

- application/schema versions;
- migration checkpoint and initial workspace ID;
- per-table before/after/null/cross-workspace counts;
- duplicate-natural-key report;
- file reference, copied-object, checksum and orphan counts;
- relationship failures;
- costing parity sample;
- execution duration and rerun state;
- rollback boundary and snapshot identifier.

It must not be used as a substitute for #87 CI isolation tests.

