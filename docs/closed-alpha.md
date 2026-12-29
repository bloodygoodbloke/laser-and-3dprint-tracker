# MakerFlow closed alpha readiness

## Alpha boundary

The current release is a **private alpha** for a small trusted group of invited people.

- Workspace creation, membership-aware selection and workspace-specific Owner/Staff checks are available.
- Every active Owner and Staff member in a selected workspace shares its workflows.
- Tenant-owned database records are workspace-scoped, but uploaded file and complete backup/recovery isolation is not yet complete.
- This release does **not** yet guarantee private or isolated data between workshops. Do not invite people who should have a separate business data boundary.
- The long-term multi-workshop design in `docs/architecture/` remains approved direction, not completed functionality.

## Access and role matrix

| Operation | Staff | Owner | Notes |
| --- | --- | --- | --- |
| Sign in and use workshop workflows | Yes, with current membership | Yes | Backend resolves membership on every authenticated request. Removed members fail closed on their next request. |
| Jobs, costs, customers, suppliers, materials and estimate templates | Yes | Yes | These are shared workshop data in the alpha. |
| Upload, preview and download files | Yes | Yes | All active participants can access workshop files. |
| Billing/business/machine settings changes | No | Yes | The backend rejects Staff writes. |
| Billing audit log | No | Yes | The UI and backend restrict this financial history. |
| Bambu ingest and simulation | No | Yes | The integration is coming soon; Owner-only backend guards also block direct API calls by Staff. |
| Backup export, restore, storage check, material import and seed | No | Yes | Destructive routes are Owner-only. |
| Invite, approve or remove access | No | Owner | Kept within the selected workspace. |

The backend rejects removing or demoting the final Owner.

Client checks are conveniences only. The backend enforces privileged routes.

## Recovery boundary

MakerFlow's JSON backup contains database records and file references, but it does **not** contain uploaded file bytes. A recoverable alpha backup therefore requires a matched pair:

1. a consistent SQLite database snapshot taken with application writes stopped; and
2. a copy/inventory of the configured upload directory or Blob container at the same point in time.

The in-app JSON export is useful for workshop data portability, not as a complete database-and-files disaster backup. A combined production restore has not yet been automated or verified by the repository. Do not promise point-in-time recovery until an operator has rehearsed the paired restore on an isolated copy. See the [backup and recovery runbook](storage.md#backup-and-recovery-runbook) for storage, verification and rollback procedures.

Legacy data migration and `--post-backfill` verification must be run on a copy with writers stopped. See `docs/authentication.md`.

## Manual alpha-readiness checklist

- Confirm the deployment has authentication configured and `AUTH_DISABLED` is not set in production.
- Until the separate file/backup isolation gate is complete, keep production to the single intended legacy workspace and do not create additional workspaces for independent customers.
- Confirm the intended Owner/super-admin membership is present and one approved Owner remains after every access change.
- Invite only intended email addresses; test that an uninvited identity receives `403`.
- Sign in as Staff and confirm normal workshop workflows work while billing writes, audit, access management, backup, restore, seed and storage check are denied.
- Remove a test membership, then retry an API request and file request; both must be denied.
- Run the database migration verifier against a copied database with writers stopped.
- Take a paired database and file/object snapshot and rehearse restoration into isolated storage.
- Confirm Help text still explains that all active participants share one workshop.
- Do not share the alpha with anyone requiring separate workspace privacy.
