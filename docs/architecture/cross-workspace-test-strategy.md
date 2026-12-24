# Cross-workspace threat model and test strategy

Status: proposed for #80 and implementation release gate #87.

## Two-workspace test model

Fixture:

| Principal | Membership |
| --- | --- |
| `owner-a` | Owner in A |
| `staff-a` | Staff in A |
| `owner-b` | Owner in B |
| `staff-b` | Staff in B |
| `dual` | Staff in A and B |
| `member-removed` | formerly Staff in A, now removed/suspended |
| `outsider` | authenticated, no membership |
| `platform-support` | test-only explicit support entitlement; not a default workspace role |

Create distinguishable representative data in A and B:

- jobs with the same job number;
- materials, customers, suppliers and purchases;
- billing settings with different values;
- estimate templates and audit entries;
- Bambu devices with the same serial and different jobs/telemetry;
- job attachments with different known contents;
- backup/export payloads and malformed payloads.

Tests must call the backend directly. Frontend assertions are supplementary and must not replace direct HTTP or database evidence.

## Threat model

### Assets

- jobs, materials, customers, suppliers, purchases, estimates and costing;
- quote/payment/invoice fields and billing/business settings;
- device and telemetry records;
- audit and membership data;
- uploaded files, exports, backups and restore state;
- integration credentials and maintenance/diagnostic capabilities.

### Trust boundaries

1. browser or API client to backend;
2. verified identity token to local `User`;
3. global user identity to workspace membership;
4. workspace-scoped service to Prisma and SQLite;
5. backend to object storage;
6. integration callback to workspace/device binding;
7. platform/support operation to customer workspace;
8. backup/restore input file to workspace records.

### Primary attack classes

- **IDOR**: guess/replace an object ID from another workspace.
- **Enumeration**: infer another workspace's existence or object IDs through status, counts or timing.
- **Forged/stale context**: send A/B workspace IDs, duplicate selectors, old cookies/headers or a removed membership.
- **Relationship injection**: create A rows referencing B materials/jobs/devices/suppliers.
- **Role escalation**: client role/workspace fields, direct Staff access to Owner actions, super-admin bypass.
- **File reference guessing**: raw name, key, URL, signed URL replay or owner mismatch.
- **Integration confusion**: one serial/job number used in both workspaces or callback not bound to a workspace.
- **Cache bleed**: response cached globally (current Bambu cache is one known instance).
- **Backup/restore escape**: import B IDs, global `deleteMany`, or payload with mixed-workspace references.
- **Async/background leakage**: no scheduled worker exists today, but future jobs must carry and validate workspace.
- **Migration mismatch**: null ownership, orphan files, cross-workspace FK, ambiguous duplicate keys or incomplete backfill.

## HTTP isolation matrix

For each route in `route-service-inventory.md`, execute at least:

| Case | Expected result |
| --- | --- |
| A-only principal reads own object | authorized according to role |
| A-only principal reads B list | never B data; no mixed counts/totals |
| A-only principal reads B object ID | `403` or indistinguishable `404`, never B body |
| A-only principal updates/deletes B ID | rejected; B unchanged |
| A-only principal creates A object with B relation ID | `400/403`; no partial object |
| A-only principal sends `workspaceId: B` in body/query/header | ignored or rejected unless server validates active membership; A-only never enters B |
| B-only principal does same in reverse | symmetric |
| dual user switches A/B through approved selector | complete data/context switch with no cache carry-over |
| dual user selects removed/stale workspace | fail closed |
| outsider/no membership | no tenant operation succeeds |
| invalid, omitted or duplicate workspace selector | deterministic `400/409/403`; no default-to-first for multi-membership user |
| Staff performs Owner operation | `403`, no state change |
| direct call bypassing UI | same authorization and validation |

Status code choice should be deliberate and consistent, but security correctness requires no cross-workspace data or side effect.

## Route coverage

### Jobs and costs

- list, detail, search/report, create, update, delete;
- `POST /upload`, `GET /uploads`, source-image refresh;
- calculate-cost reads only A setting/material/job and writes A JobCost;
- A and B can both use `JOB-0001`;
- cross-workspace JobMaterial, cost and audit references are rejected;
- quote/payment/invoice fields and generated output remain scoped.

### Materials, customers, suppliers and estimates

- all CRUD/detail/order/purchase/template operations;
- CSV material import cannot update a same-name B row;
- customer order history does not join B by name;
- foreign supplier/material IDs cannot be linked;
- list order/count/search and export contain only active workspace.

### Billing and permissions

- different workspace rates produce different expected costs;
- exactly one billing setting per workspace;
- billing audit contains only workspace events;
- Staff cannot perform Owner-only settings, membership or restore operations;
- role changes take effect on the next request;
- removed member cannot use cached token or retained selector.

### Bambu and integration

- same serial can exist in A and B after global uniqueness cutover;
- callback bound to A cannot resolve A job/device as B;
- B job number supplied to A callback has no effect;
- event, status, stock, usage, maintenance and failures stay in one workspace;
- concurrent A/B dashboard requests do not exchange cached payloads;
- replay/duplicate callbacks do not corrupt stock or job state;
- simulation is unavailable to unauthorized production users.

### Files

- upload A asset, then download/preview/replace/delete from B credentials using guessed filename, job ID, asset ID and storage key;
- direct storage name is not accepted as authorization;
- old flat path cannot be used to bypass `FileAsset`;
- expired signed URL, if implemented, is denied;
- deleting A job/file does not delete B object;
- orphan file is not public and cannot be discovered by list/download;
- malformed, oversized and unsafe content checks remain effective.

### Backups, imports, exports and restores

- A full/selected export contains only A rows, relationships and file manifest entries;
- A restore cannot delete or modify B;
- B IDs in an A backup are rejected or remapped only when unambiguously owned by A input mapping;
- interrupted transaction does not leave partial replacement;
- invalid version, missing section, duplicate ID and unresolved relationship fail safely;
- report/CSV/invoice browser exports derive only from A API data;
- browser-local billing cache is cleared/namespaced on switch.

### Async and scheduled work

No worker exists in the audited version. Add a mandatory test harness contract before a queue/cron is introduced:

- enqueue rejects missing/invalid workspace;
- worker re-resolves workspace and permission/record ownership;
- payload cannot select a different workspace from the client;
- retries/idempotency remain workspace-local;
- job status/log/output belongs to one workspace;
- worker with deleted workspace/membership fails closed.

The future Bambu webhook/agent processing follows the same rule.

## Database integrity matrix

Run direct database assertions as a defense-in-depth layer:

| Attempt | Required DB outcome |
| --- | --- |
| child `workspaceId=A` references parent `workspaceId=B` | foreign-key/constraint failure |
| duplicate `(workspaceId,jobNumber)` | uniqueness failure |
| same serial in A and B | allowed |
| same invite normalized email in A and B | allowed |
| duplicate pending invite in one workspace | rejected deterministically |
| BillingSetting second row in one workspace | rejected if singleton decision is approved |
| nullable tenant row after cutover | not-null failure |
| telemetry `jobId` foreign to its device workspace | failure |
| JobMaterial references material in B | failure |
| MaterialPurchase references supplier in B | failure |
| FileAsset owner belongs to B while asset is A | failure or transaction-level invariant failure |

Direct database tests do not replace route authorization; both must pass.

## Migration assurance

Use a production-like anonymized snapshot and matching storage fixture.

1. Record before counts per model, hashes for representative fields/files and a deterministic sample of costs.
2. Run preflight; intentionally introduce each known failure:
   - duplicate job/serial key;
   - broken relation;
   - missing referenced file;
   - ambiguous billing singleton;
   - existing additional workspace.
3. Confirm preflight stops before writes and produces actionable counts.
4. Run backfill, interrupt it, then rerun:
   - no duplicate rows/assets;
   - all completed items retained;
   - remaining work completes.
5. Run post-backfill:
   - zero unowned tenant rows;
   - zero cross-workspace relations;
   - every legacy file reference resolves;
   - every object has a reviewed disposition;
   - costs/counts/relationships match.
6. Deploy workspace-aware code in isolated staging and run the HTTP matrix.
7. Exercise rollback from a documented checkpoint and record the exact data-loss boundary.

## Cache and stale-token tests

- A request populates Bambu or other cache; immediately switch to B and request the same endpoint.
- Remove `staff-a` membership during an active session; the next API/file/integration management request fails.
- Rotate role from Owner to Staff and directly call Owner endpoints.
- Reuse invite before and after cancellation/expiry/acceptance.
- Reuse old workspace selector after deletion or removal.
- Restart process and ensure no prior tenant payload remains process-global.

## Observability and security evidence

- Assert audit entries for membership/role/invite/restore/privileged support actions.
- Logs identify tenant by stable internal ID only where operationally necessary; do not log payload content or secrets.
- Do not make cross-workspace probes depend on UI error wording alone.
- CI must retain the failing request, expected/actual status and B-state hash without leaking customer data.

## Release gate

Issue #87 is complete only when:

- the matrix above is automated in CI;
- no A/B data mutation or disclosure is observed;
- direct database constraints reject cross-workspace relation attempts;
- migration preflight, interrupted rerun, post-check and rollback drill pass;
- file, backup, integration and any newly introduced async paths are included;
- critical/high findings are fixed or explicitly accepted with an owner and review date.
