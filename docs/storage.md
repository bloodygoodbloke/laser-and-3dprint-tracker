# File storage

Uploaded job files are stored through a `StorageService` (`backend/src/storage/`). `FileAsset` is the
authorization source of truth: it stores the workspace, job, opaque asset ID, original name, content type,
size, checksum and storage key. Public `filePath` values are `/uploads/<asset-id>.<ext>`; the server resolves
the asset from the active workspace before reading bytes. New keys are partitioned as
`workspaces/<workspaceId>/files/<assetId>/<randomName>.<ext>`.

| Provider | Class | Used when |
|---|---|---|
| Local disk | `LocalStorageProvider` | Default for local development |
| Azure Blob Storage | `AzureBlobStorageProvider` | Azure Container Apps |

## Environment variables

| Variable | Purpose |
|---|---|
| `STORAGE_PROVIDER` | `local` or `azure`. If unset: `azure` when `AZURE_STORAGE_CONNECTION_STRING` is set, or when running in Container Apps (`CONTAINER_APP_NAME`) with `AZURE_STORAGE_ACCOUNT` set; otherwise `local`. |
| `UPLOAD_PATH` | Local directory (default `backend/uploads`). `UPLOAD_DIR` is still read as a fallback. |
| `AZURE_STORAGE_ACCOUNT` | Storage account name. Without a connection string the app uses its managed identity (or `az login` locally). |
| `AZURE_STORAGE_CONNECTION_STRING` | Optional; takes precedence over the account name. Keep it out of source control. |
| `AZURE_STORAGE_CONTAINER` | Blob container, default `uploads`. |

## Azure setup (existing deployment)

```bash
RG=ACA-WST; APP=workshoptrack; ACCOUNT=makerflowdbstd11985
az storage container create --account-name $ACCOUNT -n uploads --auth-mode login
PID=$(az containerapp show -n $APP -g $RG --query identity.principalId -o tsv)
SCOPE=$(az storage account show -n $ACCOUNT -g $RG --query id -o tsv)
az role assignment create --assignee-object-id $PID --assignee-principal-type ServicePrincipal \
  --role "Storage Blob Data Contributor" --scope $SCOPE
az containerapp update -n $APP -g $RG \
  --set-env-vars STORAGE_PROVIDER=azure AZURE_STORAGE_ACCOUNT=$ACCOUNT AZURE_STORAGE_CONTAINER=uploads
```

`infra/setup.sh` and `infra/containerapp.yaml` do the same for new environments. Role assignments can take a few minutes.
The storage account must allow the app's access (public network access, or the app's outbound IP in the firewall).

Files already uploaded to the Azure Files share (`/data/uploads`) are not moved automatically. The migration
creates `FileAsset` metadata for every referenced legacy job file while preserving its flat storage key. Copy
those existing objects once, keeping their names, and run the Admin storage check to identify missing or
unreferenced legacy objects:

```bash
az storage blob upload-batch --account-name $ACCOUNT --auth-mode login -d uploads -s ./uploads
```
Run it from a folder containing a copy of the share's `uploads` directory (download it from the file share first).

## Diagnostics

Logs are prefixed `[storage]` and `[source-image]` (Container Apps log stream): provider and location at start-up,
uploads, blob downloads, deletes, requested-but-missing files, and source-image lookups and failures.

`GET /api/admin/storage/check` checks only `FileAsset` rows for the active workspace. It reports missing
referenced objects, unreferenced partitioned objects and unscoped legacy objects without reading bytes or
disclosing another workspace's metadata. Restoring a backup runs the same workspace-scoped consistency check,
clears dangling references and returns them as `missingFiles`.

`/uploads/<name>` cannot authorize by a raw filename. The route accepts only an opaque asset ID plus extension,
resolves a matching active-workspace `FileAsset`, and returns 404 for missing, guessed or foreign-workspace IDs.

## Backup and recovery runbook

### Scope and readiness

This runbook applies only to the [closed alpha](closed-alpha.md). Database backup reads and restore deletes are
workspace-scoped, but an Admin JSON export still does not contain file bytes. A full SQLite/storage snapshot
includes all workspaces and remains a platform recovery operation. Do not copy file metadata or bytes between
workspaces.

The Owner-only Admin JSON export contains business records and file references, **not** uploaded bytes or access
records. It is a portability export, not a complete disaster-recovery backup. A recoverable set needs a consistent
SQLite snapshot and a matching copy of the configured upload directory or Blob container. A combined restore is
not automated or verified here. The isolated recovery drill in [#90](https://github.com/bloodygoodbloke/laser-and-3dprint-tracker/issues/90)
is a release prerequisite; until its successful evidence is recorded, do not claim this procedure is proven or
promise a recovery time or point-in-time recovery.

### Create and retain a matched backup

1. The deployment owner schedules a maintenance window, identifies the authorized operator and records the
   expected data-loss window. Identify the actual SQLite file from `DATABASE_URL` and the active provider and
   location from the environment above. For example, `infra/containerapp.yaml` uses `/data/makerflow.db`, but
   other deployments differ. Check the persistent mount: a container's writable layer is not durable storage.
2. Stop and fence **all** application revisions, writers, integrations and scheduled operations until both copies
   are complete. Confirm no other process can change the database or uploads. Record the UTC time, application
   version, database/schema migration version, workspace identity and storage location.
3. Use the environment's SQLite-aware snapshot facility, or the SQLite CLI `.backup` command on the stopped
   database, to create a new database file in a restricted backup directory. For example, with actual absolute
   paths substituted and the destination directory already created:

   ```bash
   sqlite3 'file:/absolute/path/to/makerflow.db?mode=ro' ".backup '/secure/backup/makerflow.db'"
   sqlite3 'file:/secure/backup/makerflow.db?mode=ro' 'PRAGMA integrity_check; PRAGMA foreign_key_check;'
   ```

   The integrity check must return `ok` and the foreign-key check no rows. Do not copy only the main database
   file while SQLite might have uncheckpointed WAL state; do not treat a failed command as a backup.
4. While writes remain stopped, copy **all** files from `UPLOAD_PATH`/`UPLOAD_DIR`, or all blobs from the
   configured Azure account and container, preserving names and bytes into the same backup set. Use authorized
   provider tooling (for Azure, a login with blob read access); do not rely on the database references as the
   file copy. Inventory source and copy, including object names, sizes and checksums, and compare them. Record
   the snapshot identifier, paths, file counts and checksums, and database table counts in a protected manifest.
   Investigate missing or differing objects before resuming writes; mark incomplete sets unusable.
5. Store the matched pair and manifest together in a separate, access-controlled backup location, encrypted in
   transit and at rest, with a second copy isolated from the primary deployment and deletion credentials. Verify
   the stored copies against the manifest. Restrict access to authorized operators, audit access, and keep keys
   separately under approved key management. Backups and manifests can contain customer and financial data,
   uploaded content, identities and file names: never commit, email, paste into tickets, or log their contents.
   Securely remove temporary downloads and copies after verification, then resume service.

Separately, while the app is running, an Owner may use **Admin > Backup and restore > Select all > Download
selected backup** for a portable JSON export. Check the downloaded sections and data; a schema-behind export can
omit billing settings, and the UI's selected export does not preserve the server's warning. Resolve schema drift
before relying on that export. Protect it like the other backups. It is not necessarily from the same point in
time and does not replace the database and file pair.

The deployment owner must approve and record the backup frequency, retention period, recovery point objective,
storage locations and deletion process before relying on backups; the application does not schedule or retain
them. As a starting policy, take a matched backup daily and before upgrades/restores, retain daily sets for
30 days and monthly sets for 12 months, subject to legal and business requirements. Monitor each run, keep at
least one independently verified older set, and expire **whole** matched sets and temporary copies securely under
the approved policy. Record failures and notify the owner; never silently replace the last known-good set.

### Authorized restore

1. Obtain deployment-owner approval, identify the incident, target, snapshot ID and expected loss of all changes
   since that snapshot. Only an authorized infrastructure operator should replace database or storage files;
   in-app backup and restore endpoints require a signed-in Owner. Do not disable authentication to perform a restore.
2. First rehearse in an isolated environment with a separate database, empty local upload directory or Blob
   container, restricted access, and no connection to production storage, integrations or users. Verify the
   selected pair and manifest, compatible application version and migrations. If the drill has not succeeded,
   stop before production recovery and escalate; record evidence under #90.
3. For an approved production restore, stop and fence all writers and revisions. Preserve the current database
   **and** files as a separate matched pre-restore set, even if damaged, for rollback and later reconciliation.
   Never overwrite the only backup. Restore the selected SQLite snapshot to the configured database location
   using the environment's restore mechanism, with the service stopped and stale SQLite WAL/SHM sidecars
   handled by that mechanism. Restore the matching files to an empty, isolated destination preserving names and
   bytes, verify against the manifest, then configure the target to use that destination. Do not merge a file
   snapshot into an existing container or directory and assume extra or stale objects are harmless.
4. Start the compatible application against the restored pair with access restricted and writes still fenced.
   Complete the checklist below before the owner authorizes reopening access and writes. Record the recovery
   point, operator, verification results, approval and any changes requiring reconciliation.

For a **data-only** restore, the Owner may instead choose **Admin > Backup and restore > Restore from backup
file**, select a trusted JSON file and review the confirmation. Selected backups replace their included sections;
legacy full backups replace current app data. This is destructive and does not restore uploads or identities.
Make the matched pre-restore set first and ensure matching files are present **before** importing: restore
reconciliation clears references to missing files. Fence other writers while the Owner performs the import.
The UI can report success without displaying `missingFiles`, so retain the original backup and check server
responses/logs; a later storage check cannot find references already cleared. Do not use a JSON restore as a
substitute for the paired recovery above.

### Verification checklist

- [ ] Confirm the target and snapshot ID, application/schema compatibility, manifest and checksums; SQLite
      `integrity_check` returns `ok` and `foreign_key_check` returns no rows.
- [ ] Compare database record counts and representative jobs, materials, customers, suppliers, billing settings
      and relationships to the recorded snapshot; confirm the intended single workspace, Owner and memberships.
- [ ] Compare file/object names, counts, sizes and checksums with the manifest, including files referenced by
      jobs. As an Owner, call `GET /api/admin/storage/check`; require an empty `missing` list. A `502` means the
      storage could not be listed, not that files are present. This check alone cannot detect corrupt bytes or
      references already cleared by JSON restore.
- [ ] Sign in with an authorized Owner, verify representative job file previews/downloads and their content,
      and confirm a Staff user cannot access backup/restore. Verify expected configuration and health.
- [ ] In the isolated drill, exercise missing and corrupt file handling without damaging the saved backup, and
      record results and evidence in #90. Cross-workspace restore denial must also be demonstrated before any
      future multi-workspace use; it is **not** a capability of the current alpha.
- [ ] Obtain owner sign-off before reopening writes. Reconcile or explicitly accept changes made after the
      snapshot; retain the pre-restore set according to the approved policy.

### Failure and rollback

On any failed copy, checksum, integrity, authorization or verification check, keep access and writes fenced,
preserve the failed target and logs securely, notify the owner, and investigate. Do not repeatedly import into
production or assume a transaction rolled back the file reconciliation. Retry only with a verified matched set,
or escalate to a known-good older pair after agreeing the additional data loss.

To roll back a failed restore, stop all writers again and restore the preserved pre-restore database **and its
matching files** to a clean target using the same procedure; deploy a compatible application version and repeat
the verification checklist before reopening. If writes occurred after that snapshot, preserve them separately and
obtain approval for explicit reconciliation or loss. If no verified pair exists, keep the service restricted and
escalate rather than mixing database and file snapshots.

## Testing

- Unit: `cd backend && npm run test:storage`
- Local: start the app, upload an image to a job, confirm it previews under `workspaces/<workspaceId>/files/` in `UPLOAD_PATH`; guessing another asset ID or `/uploads/missing.png` must return 404 without exposing storage metadata.
- Azure: after deployment, upload an image, confirm the blob in the `uploads` container, reload the preview, then restart/redeploy the revision and confirm it still loads. Check the log stream for `blob uploaded` / `blob downloaded`.

## Source images

The "Looking for a source image..." preview is separate from uploads. It stores only a remote CDN thumbnail URL, fetched
server-side from the model site (MakerWorld's JSON API, with a browser fallback). If it fails only in Azure, the site is
probably blocking the hosting IP; look for `[source-image] ... lookup failed` in the logs. Failures are no longer cached.
