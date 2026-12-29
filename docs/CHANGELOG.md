# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]
- Secured uploaded job files with workspace-owned `FileAsset` metadata and opaque download IDs. New bytes are stored below `workspaces/<workspaceId>/files/`, cross-workspace or guessed file requests fail closed, replacements/deletions clean up their own storage objects, and legacy referenced files are migrated behind asset metadata.
- Enforced active-workspace ownership across database reads, writes, relationships, imports, exports, telemetry and admin restore/seed operations. Job numbers, device serials and billing settings are workspace-scoped, cross-workspace relationships are rejected by database triggers, and the browser cache is partitioned by workspace.
- Added secure workspace invitations: Owners can create, copy, resend or cancel expiring single-use invitation links; recipients explicitly accept or decline with the invited email, the same email can be invited independently to multiple workspaces, and membership changes are rate-limited and audited. The online MakerFlow User Guide now includes step-by-step Owner and recipient instructions.
- Added workspace lifecycle and workspace-specific authorization: signed-in users can create their first workspace, Owners can create and rename workspaces, active members can switch between validated workspaces, removed or suspended memberships fail closed, and Owner/Staff permissions are centralized from the committed permission matrix.
- Fixed report machine, customer and material breakdowns to use the same filtered jobs as headline revenue/margin, and suppressed equipment replacement forecasts beyond a 50-year horizon instead of displaying implausible dates.
- Hardened the private closed alpha for one shared workshop: active membership is required on every request, configured owners bootstrap access only once, removed users cannot regain access through configuration, Owner-only checks protect billing settings/audit, Bambu writes and destructive admin operations, the final Owner cannot be removed or demoted, new records retain workspace ownership, and Help/recovery documentation now states the shared-data and backup-file limitations.
- Fixed #43: the sign-in page now shows only the MakerFlow logo. The business name/logo are no longer shown before sign-in and the public `GET /api/branding` endpoint was removed.
- Billing and equipment settings that exist only in the browser backup are now saved to the database when the server has none, instead of only being displayed from the local copy.
- Added a "Support information" card to the Admin page showing workspace ID, version, build, commit, branch, build date and environment, with a Copy support information button.
- Refactor (#41): split `frontend/src/App.tsx` (4,376 → 2,479 lines) into page and feature components (`BillingPage`, `ReportsPage`, `SuppliersPage`, `CustomersPage`, `MachinesPage`, `DashboardPage`, `AdminPage`, `JobsToolbar`, `NewJobDialog`, `JobCard`, `JobInvoice`) and logic modules (`invoicing.ts`, `billingSettings.ts`). No behaviour, routing or permission changes.
- Removed the redundant "Bambu linked" badge from the Equipment page.
- Fixed production sign-in configuration: deployments now apply the Entra client ID, issuer and JWKS URI to the Container App and stop with a clear error if required repository variables are missing.
- Added a storage provider abstraction for uploaded files: local disk for development (`UPLOAD_PATH`) and Azure Blob Storage for Azure Container Apps (`STORAGE_PROVIDER`, `AZURE_STORAGE_ACCOUNT`, `AZURE_STORAGE_CONNECTION_STRING`, `AZURE_STORAGE_CONTAINER`). `/uploads/<file>` URLs are unchanged and are now streamed from the active provider, with storage and source-image diagnostic logging. See `docs/storage.md`.
- Fixed Admin restore dropping job file references and cached source-image fields; restore now clears references to files that are missing from storage and returns them as `missingFiles`. Added `GET /api/admin/storage/check`.
- Source-image lookup failures are now logged and no longer cached as "no image" for a day.
- Fixed Admin backup restore foreign-key failures: clear job-material rows before replacing jobs; the jobs-and-materials restore preserves Bambu telemetry while unlinking its optional job references.
- Fixed the source model image lookup getting stuck on “Looking for a source image...” after the preview state changed; image lookup now completes and unavailable images reach the existing placeholder.
- Secured job file uploads (#25): server-side allowlisting and content-signature validation for SVG, STL and supported image files, 10 MB limit with clear errors, safe SVG restrictions and response headers, generated server filenames, and focused upload tests.
- Fixed Billing numeric fields (#39): a value of 0 now shows as "0" and can be saved, decimals such as 0.1 can be typed without the box resetting, and a 0% material or electricity markup is respected instead of reverting to 25%.
- UK English (#38): "catalogue" and "colours" in remaining labels and help text, and the page language is now `en-GB`. Dates and numbers already follow the browser locale.
- Dashboard UX refresh (presentation only, no calculation changes): colour-coded KPI cards, equipment utilisation progress bars, colour-coded production summary cards, status chips, customer total, Edit job and Refresh costs buttons on recent jobs, an "Add customer" quick action, and clearer low-data messages such as "Awaiting more completed jobs".

## [0.8.0] - 2026-11-02
- Materials page redesign: collapsible material-type groups with counts, search, type filter and sort by name/stock/status, searchable Type/Colour/Usage Unit dropdowns with "+ Add New", and cards showing type and colour badges, stock, cost and a Healthy / Reorder Soon / Low Stock / Out of Stock status. Fully backwards compatible: no schema, API, costing, invoice or report changes.
- The Help page is now the "MakerFlow User Guide": a Quick Start card, Common Tasks shortcuts, a What's New card, and collapsible guides (with Expand all) instead of one long page. Feature status badges (Available Now, Alpha, Coming Soon) were added, the Model Imports guide was rewritten in plainer language, and deployment/build details moved into a collapsible "Support & Version Information" card. Development-only troubleshooting (Node.js, start-local.sh, Prisma, localhost) is shown only in Development environments; other environments see "contact your administrator or raise a bug report".
- Support refresh: a "Need help?" card with Report a Bug, Request a Feature, View Release Notes and Copy Support Information; the request form now offers Bug Report, Feature Request, Integration Request and Improvement Suggestion with Critical/High/Medium/Low priority, a "What happens next?" explanation and a Support information card. If GitHub issue creation is not set up, the form offers "Continue on GitHub" (pre-filled) instead of showing an error.
- MakerWorld import now also reads print time, filament weight, type and colour, creator and cover image from MakerWorld's public design JSON (first print profile only), maps filaments to existing materials, and falls back to the URL slug if the lookup fails. Import v1 (slug-only) was restored after the quote-first form refactor removed it.
- Added a public `GET /health` endpoint, an explicit `0.0.0.0` bind and Container Apps startup/liveness probes to fix `ProbeFailed` start-up errors.
- The Quote Draft marker and other neutral pills now use a soft theme-tinted background instead of a dark slate one.
- Source model images are now cached on the job as a small thumbnail link (no image files are stored), refreshed from the source site only after 7 days (`SOURCE_IMAGE_CACHE_DAYS`). Job cards show the image immediately and a clear placeholder instead of "Looking for a source image..." when none exists.
- Job details UI: action buttons (Convert to job, Save as estimate template, Refresh costs, Delete job and the other quick actions) now use a shared solid, bold button style with hover, focus and pressed states; the cost breakdown, business name, links and status text now follow theme colours with WCAG AA contrast on light and dark themes.
- Job file previews now show PNG, JPG, WebP and GIF uploads, render STL files with a built-in viewer (the previous viewer could not display STL), and linked MakerWorld models show their cover image.
- Sign-in now works end to end with a separate MakerFlow account; the deploy build passes the sign-in settings to the frontend, the backend logs why a token is rejected, and the auth docs cover production setup.
- Added sign-in foundations: the API, uploads and tools page now require a verified Microsoft Entra External ID sign-in; access is by invitation or approval; a super admin (set by server configuration) manages invites, approvals and removals from Admin > User access; new sign-in page with MakerFlow and business branding, Log out button, and a randomly generated workspace ID shown in Billing. See `docs/authentication.md`.
- Job file previews and downloads now fetch uploads with the sign-in token so they keep working once authentication is on.
- Equipment now has a purchase date, a Years/Months/Days/Hours replacement runtime, a manual runtime-outside-tracker entry and an estimated replacement date based on usage; the depreciation field is labelled Purchase cost.
- Fixed the backend failing to start on Express 5 (catch-all route syntax) and the frontend smoke check expecting the pre-rebrand title.
- Consolidated AI/tracker guidance into `docs/agent.md` and archived the brand plan.
- Added an optional website URL to supplier records, shown as a safe external link and preserved in supplier and full backups.
- Simplified new job entry to a quote-first basics form with optional model/template, pricing, and production details. New quotes default to `Quote Draft`, material usage no longer starts at an arbitrary 100 g, and costs are calculated on submission. Added a platform-neutral Model URL with best-effort model-title lookup and a source-hosted image embed in Job File Preview for 3Drop, Printables (Prusa), MakerWorld, Thingiverse, and Cults3D. The image is fetched directly from its source in the browser and is not stored in MakerFlow. Full job editing remains available; use Refresh costs after editing.

## [0.7.0] - 2026-10-31
- Upgraded application dependencies across the stack: Prisma 7 with its SQLite adapter and ESM client, Express 5, Multer 2, React 19, Vite 8, TypeScript 7 and Tailwind CSS 4. Declared the frontend package as ESM while keeping its PostCSS config explicitly CommonJS, updated lockfile-based installs and local setup guidance, and checked Prisma migrations against a temporary copy of the local database.
- Set the supported runtime to Node.js 26.13 LTS; moved the staging frontend from Node 20 to Node 26, updated its NGINX base to the current stable 1.30 line, added an `.nvmrc`, and made Docker/local dependency installs use the committed lockfiles with `npm ci`.
- Rebranded the app as MakerFlow with the primary SVG logo and browser favicon, updated product language to Production Jobs and Equipment, and kept workshop branding supplemental: the business name/logo remain visible in the header, invoices retain the workshop's identity, and MakerFlow appears as a footer credit.
- Made the default app styling the white MakerFlow scheme: Primary Blue `#3A7DFF`, Dark Blue `#1D63E7` for hover states, Light Blue `#5DA8FF` for highlights, Charcoal `#1C1C1E` text, Soft Grey `#E5E5E7` inputs, and Inter as the primary UI font. The MakerFlow preset reflects these defaults; removed the Ocean and Workshop Blue presets.
- Updated the Machines and Help pages to present Bambu telemetry as an upcoming alpha/local connector rather than an active feature in the deployed app.
- Updated `start-local.sh` to provide `DATABASE_URL=file:./dev.db` when none is set, so Prisma migrations and local startup work without a manually configured database URL.
- Replaced the backlog workflow with GitHub Issues: the Help page bug/feature form now creates a GitHub issue through the REST API (`POST /api/issues`, token from `GITHUB_TOKEN`), labelled `bug` or `enhancement`, with App Version, Build Number, Environment, Browser and Date/Time in the body, and shows the new issue number and link. Removed the Direct to backlog toggle, email export, the Admin Help requests inbox, the `/api/admin/backlog-intake` and `/api/admin/help-intake/*` routes, `docs/backlog.md` and `docs/help-intake-inbox.jsonl`; the tracker check now validates only the implementation log. Added Bug Report and Feature Request issue templates and `docs/github-issues.md`.
- Fixed job creation failing (and crashing the server) after a job had been deleted: new job numbers are now one above the highest existing `JOB-####` instead of `count + 1`, collisions are retried, a duplicate supplied job number returns 409, unexpected create errors return 500 instead of crashing the process, and the Add Job form now shows the error instead of failing silently.
- Replaced the single print time field with Hours (decimals allowed, e.g. 4.2) and Minutes (0-59) inputs on the Add/Edit Job forms, with live helper text (`1.5 hours = 1h 30m (90 mins)`) and validation. Minutes remain the stored integer; the API now rounds/validates print time (400 on negative or invalid) and accepts duration text such as `4h 12m`. MakerWorld and CSV imports parse `4.2 h`, `45 m`, `2 h 30 m`. Conversion logic is central in `backend/src/printTime.ts` (re-exported to the frontend) with unit tests in `scripts/print-time.test.js`. New job time defaults are 0.
- Added application version tracking and deployment diagnostics: `GET /api/version` (version, buildNumber, gitCommit, gitBranch, buildDate, environment) driven by `APP_VERSION`/`BUILD_NUMBER`/`GIT_COMMIT`/`GIT_BRANCH`/`BUILD_DATE`/`APP_ENVIRONMENT` env vars, a Deployment Information section with copy-for-support on the Help page, a hidden developer diagnostics panel, and a compact version/build footer link. The deploy workflow now generates a UTC build number and passes build metadata to Docker build args and the Container App env vars, then checks the deployed commit. See `docs/versioning-and-deployment.md`.
- Added human-readable print time: job forms accept `252`, `252m`, `4h`, `4.2h`, `1.5h` or `4h 12m` (validated, converted to minutes on save) and job views display e.g. `4h 12m`. Storage remains integer minutes; no schema or API changes.
- Added MakerWorld import v1 (proof of concept): the Add Job Import button now sets the job name and model URL purely from the MakerWorld URL slug, with no network requests; metadata, print profile, time and material hints are no longer applied by Import.
- Added `restart-local.sh` to stop any existing frontend/backend processes on local ports and relaunch both services via `start-local.sh`.
- Moved setup fee and delivery charge from billing-wide invoice add-ons into per-job controls, including persisted job-level amount fields.
- Updated customer costing rules so minimum charge is only applied when the computed total is below the configured threshold.
- Updated invoice production subtotal composition so non-material/non-labour charge components (including workshop costs and minimum-fee uplift when triggered) are included under production charges.
- Added backup/restore compatibility updates so billing and job-level setup/delivery fields are preserved reliably across full snapshot workflows.
- Updated Jobs dashboard workflows by removing Quick Add and Low Stock cards, adding a focused Jobs summary card, and adding Add Job shortcuts that scroll/focus directly to the Add Job form.
- Added first-pass estimate catalogue workflow for CHG-087: jobs can be marked as `Estimate Template`, listed in a reusable Jobs estimate catalogue, and applied into Add Job as prefilled drafts for quick pricing without requiring customer details up front.
- Added failure tracking on jobs with failure reason, waste grams, and failure cost fields, surfaced in job create/edit/detail workflows and included in cost totals and backup/import payloads.
- Added estimate catalog support for reusable model-based pricing templates, including save/apply/delete actions in the Jobs add flow and MakerWorld-linked template metadata.
- Added billing/invoice audit logging for billing settings changes and key invoice-related job updates, plus a Billing audit log viewer.
- Expanded job time tracking to include setup time and post-processing time alongside machine runtime and labour time across forms, costing, and backups.
- Moved Bambu telemetry and dashboard workflows into the Machines tab, linked to the Bambu machine profile, and removed the standalone Bambu top-level tab.
- Updated dashboard layout to prioritize Delivery and Utilization at the top, reduced visual weight of Pending Jobs and Low Stock cards, and expanded Quick Add Job to full width.
- Moved margin reporting breakdown widgets from Dashboard to the Reports tab.
- Added site-wide theme customization for background, text, search/input, and accent button colors, including saved color preferences persisted in billing settings and one-click presets (Light, Dark, High Contrast, Ocean, Forest, Night Shift, Workshop Blue, Paper Invoice).
- Improved accent button readability by recalibrating preset accent text defaults and using stronger filled accent button styling.
- Expanded Admin backup tooling with dedicated JSON backup/restore options for customers, suppliers (including purchase history), and machines (including machine profile settings and Bambu telemetry data).
- Enhanced full backup payload metadata and coverage documentation to explicitly include all customizable and operational data (theme colors, billing settings, machine settings, jobs, materials, customers, suppliers, purchases, and Bambu data).
- Added separate Help intake workflow: Help submissions are logged in a standalone intake file and downloaded as email-ready JSON, with a new Admin import flow to load those files into `docs/backlog.md` as `Human Review` / `On Hold` items.
- Updated Help intake UX to allow multiple submissions to be queued before downloading a single combined email-ready JSON file.
- Temporarily removed owner OAuth login from Help requests inbox so backlog imports are direct again; revisit the authentication flow later once the replacement approach is settled.
- Added a staging deployment path with a production frontend container, backend migration/startup flow, and reverse proxy compose file for safer user testing before public release.
- Added a Help-page request intake form that submits bug and feature requests directly into docs/backlog.md with automatic review triage metadata (`Auto Candidate` vs `Human Review Required`) and pending-review tagging.
- Tracker maintenance: processed CHG-056 as completed and moved it from backlog to implementation log, linking delivery to existing telemetry, maintenance, and consumables features.
- Tracker maintenance: processed CHG-057 as completed and moved it from backlog to implementation log, noting that reporting requirements were delivered through CHG-083.
- Added a dedicated Reports page with date-range, status, machine, and customer filters, summary metrics, detailed report rows, and CSV export.
- Added MakerWorld metadata import endpoint and UI flow to fetch model title, preview metadata, tags, and estimated runtime/material hints from a MakerWorld URL.
- Added MakerWorld job autofill support in Jobs > Add Job to pre-populate key fields and suggested material usage from imported model metadata.
- Added MakerWorld print profile import support to capture layer/nozzle/bed/speed/infill profile hints and apply runtime/material estimation to costing inputs.
- Added support for negative rework cost entries to allow manual pricing corrections during job create/edit workflows.
- Added Bambu telemetry ingestion and live status tracking for nozzle/bed/chamber temperatures, progress, and AMS summaries.
- Added event-driven Bambu workflow automation to update linked job statuses on print start/finish/fail/cancel events.
- Added Bambu runtime/material usage logging with linked material stock and AMS spool deduction support.
- Added a dedicated Bambu dashboard tab showing statuses, events, spool levels, open failures, and maintenance predictions.
- Added predictive maintenance risk scoring from machine usage-hour accumulation and recent failure frequency.
- Added auto-failure logging from Bambu error states and failed print event telemetry.

## [0.6.0] - 2026-07-15
- Quality audit: completed a code-quality checkpoint (performance, consistency, and release-guardrails cleanup) as part of the third-minor release cadence.
- Added machine queue and schedule workflow using per-job queue position and due date with risk indicators (`On track`, `Watch`, `At risk`, `Overdue`).
- Added QA checklist and rework tracking on jobs, including QA pass/fail, rework notes, and rework cost impact in calculated totals.
- Added supplier management and purchase history workflows with new backend supplier/purchase APIs and a dedicated frontend Suppliers tab.
- Added a 14-day dashboard scheduling calendar with due-date workload visibility and projected completion timestamps by machine queue.
- Added margin reporting views by machine, material type, and customer to support internal profitability analysis.
- Added delivery and utilization dashboards with on-time delivery rate, overdue open job count, queued runtime hours, and per-machine utilization estimates.

## [0.5.0] - 2026-07-14
- Added explicit internal profit visibility on job cards and expanded cost breakdown, alongside existing base and customer totals.
- Added a dedicated Billing tab and moved billing/personalization workflows out of Admin backup tooling.
- Added collapsible Business personalization and Billing rules sections, including collapsible billing rule groups.
- Added Jobs tab search with status and machine filters, plus stronger workflow status action controls (Start now, Mark complete, Mark invoiced, Reopen).
- Added per-job SVG/STL upload support in expanded job cards with inline preview (SVG image preview and STL model preview).
- Hardened Dockerized local runtime workflow with compose health checks, backend-first startup ordering, and explicit dev container commands.
- Added quote-to-job workflow statuses (`Quote Draft`, `Quote Sent`, `Quote Approved`) with quick actions to send, approve, and convert quotes from expanded job cards.
- Added auto-invoice workflow behavior so moving a job to `Completed` recalculates cost and opens invoice mode automatically.
- Added pricing guardrails in billing rules: minimum charge, setup fee, rush fee %, and waste factor %, and applied them to customer charge calculations.
- Expanded invoice finance fields with suggested deposit %, payment terms (days), per-job payment status, and per-job deposit paid amount.
- Updated invoice preview and print layouts to show payment terms, suggested deposit, deposit paid, and balance due.
- Added backend schema support for quote/payment job fields and billing guardrail/finance settings with migration `20260629120000_quote_guardrails_invoice_finance`.
- Closed the Jobs edit panel automatically after Save job is submitted from an expanded job card.
- Moved the jobs status lozenge beside the main tab list and removed the materials count from that lozenge.
- Fixed invoice print/PDF action by rendering a dedicated print view window before invoking browser print.
- Added an explicit Close invoice action in the invoice panel so users can exit invoice mode without changing tabs.
- Added customer-capture popup during job creation when a new customer name is entered, allowing immediate CRM Lite record creation.
- Updated material-type markup defaults so customer material charge is calculated as global material markup plus only configured material-type markup (no implicit extra default type markup).
- Updated in-app Help content for the job customer popup and invoice action flow.
- Updated invoice opening behavior so Create invoice now opens directly under the selected expanded job card (matching Edit job placement).
- Simplified invoice line copy by removing extra Materials and Production-cost description text and moving labour minutes into the Labour line label.

## [0.4.0] - 2026-06-27
- Added `IMPLEMENTATION_TRACKER.md` to track implemented, in-progress, and planned work.
- Added `Last updated` and `Next 3 Tasks` sections to keep immediate priorities visible.
- Updated `README.md` with a direct link to the implementation tracker.
- Redesigned Billing Rules UI into clear Electricity, Materials, Labour (plus Overhead) sections.
- Added per-material-type markup controls in Billing Rules and wired them into persisted settings.
- Added per-machine depreciation cost and replacement runtime inputs in Billing Rules and wired them into runtime costing.
- Renamed overhead billing to workshop costs and switched workshop charging to a base hourly rate model.
- Added `workshopHourlyRate` to billing settings with migration `20260627013000_add_workshop_hourly_rate`.
- Simplified markups to percentage-only calculations (removed fixed amount markups in UI and cost engine).
- Set default markup behavior to 25% for material, electricity, and material-type pricing rules.
- Removed default depreciation fallback inputs from runtime profiles while keeping per-machine depreciation and replacement runtime fields.
- Added a dedicated Machines tab with add/edit/remove workflows for machine profiles and billing runtime settings.
- Wired job machine selectors to use managed machine profiles, seeded from existing default machine definitions and saved billing settings.
- Updated README feature list to reflect Machines tab, workshop-cost billing language, and Admin backup tooling.
- Added local run/health/restart guidance to README for faster recovery when frontend or backend services are not responding.
- Added direct clickable local run links in README for app UI and API health endpoints.
- Updated app naming in the UI/browser title to `Fabrication Workshop Tracker`.
- Added delete-job action from expanded job cards in the Jobs tab.
- Fixed billing numeric input behavior so fields can be cleared while editing instead of forcing `0` immediately.
- Improved machine-profile lookup in cost calculation so depreciation settings still apply when saved machine names differ by casing/spacing.
- Updated Jobs tab edit flow so the edit form renders directly under the expanded job card instead of in the side panel.
- Added materials CSV import in Admin tools and grouped import/export controls by data type (jobs, materials, full backup).
- Added business personalization settings (business name, logo URL, address) in Billing Rules and surfaced them in invoice output.
- Added CRM Lite customer management with customer records (name, address, email, phone, notes) and per-customer order history.
- Added backend customers API and backup/restore support for customer records in full snapshot workflows.
- Fixed Help guide bug by adding a direct changelog reference link.
- Updated invoice totals layout to use `SubTotal`, `Delivery`, and `VAT`, with Grand total calculated from all three.
- Added configurable invoice add-ons in Billing Rules for delivery amount and VAT percent.
- Updated job card breakdown to show separated internal cost lines for materials, electricity, depreciation, workshop, labour, and customer total.
- Moved Business personalization out of Billing Rules into a dedicated Admin section.
- Removed duplicate Add Material form from Admin and kept material create/edit flows in the Materials tab.
- Updated app header to prefix title with business name, render business logo in the top-right, and moved jobs/materials status lozenge to Dashboard.
- Added business contact fields (email, phone, website) to business settings and surfaced address/email/phone/website in both app footer and invoice footer.
- Expanded business personalization to include name, logo, address, email, phone, and website, and applied those details across header branding, invoice identity/footer, and app footer contact display.
- Updated README and in-app Help content to reflect rename, job deletion workflow, and numeric input behavior.
- Cleaned changelog release ordering by normalizing the initial release heading to `0.1.0` and placing `0.1.1` before it.
- Updated in-app Help guide content to reflect current job creation, machine profile management, workshop-cost billing, invoice flow, backup options, and service health troubleshooting.

## [0.3.0] - 2026-06-26
- Added separate job timing fields for machine runtime and labour time so jobs can reflect different effort profiles.
- Added depreciation billing inputs (`depreciationCost`, `depreciationHours`) and integrated depreciation into machine runtime cost calculations.
- Updated cost calculation logic so machine runtime cost includes electricity plus depreciation while labour remains a separate timed charge.
- Added dedicated add-job flow inside Jobs tab, with in-tab create form and clearer edit workflow.
- Made each job card expandable to quickly view details and jump into editing/cost actions.
- Moved invoice access into the job detail flow and refined invoice layout for customer-facing output.
- Simplified job material usage input to material + quantity in grams; unit/cost are now derived from selected material data.
- Added grouped materials view by material type with quick copy and quick edit actions.
- Added machine label correction from `30918 CNC/Laser` to `3018 CNC/Laser` and reordered machine defaults to prioritize BambuLab and Creality entries.
- Added schema migration for runtime/depreciation fields and updated backup restore handling for new job timing fields.

Files changed in this release:
- `backend/prisma/schema.prisma` — added depreciation settings and split job runtime/labour fields.
- `backend/prisma/migrations/20260626233500_runtime_and_depreciation/migration.sql` — migration for new runtime/depreciation columns.
- `backend/src/routes/jobs.ts` — separated runtime/labour cost inputs and applied depreciation in runtime cost.
- `backend/src/routes/admin.ts` — backup import/restore support for new job timing fields.
- `frontend/src/App.tsx` — jobs/materials UX updates, invoice placement/layout changes, and new runtime/labour/depreciation UI.
- `frontend/src/api.ts` and `frontend/src/types.ts` — updated typing and CSV handling for new runtime/labour model.
- `README.md` and `CHANGELOG.md` — documentation updates.

## [0.2.0] - 2026-06-26
- Added central billing settings for percentage and fixed-value markup adjustments.
- Added job-based invoice preview and print/PDF-ready output for customer charges.
- Extended the frontend with a Billing view for pricing rules and invoice preview.
- Documented the release-check workflow so future version bumps require a matching changelog entry.

Files changed in this release:
- `backend/prisma/schema.prisma` — added billing settings and customer charge support.
- `backend/src/routes/billing.ts` — new billing settings API route.
- `backend/src/routes/jobs.ts` — job cost calculation now includes customer charge output.
- `frontend/src/App.tsx` — added billing and invoice UI.
- `frontend/src/api.ts` and `frontend/src/types.ts` — frontend support for billing settings.
- `README.md` and `CHANGELOG.md` — documentation and release-process updates.

## [0.1.1] - 2026-06-26 21:43:52Z
- Backend: added `JobCost` Prisma model and persisted cost calculations.
- Backend: added `POST /api/jobs/:id/calculate-cost` to compute and store job costs (3D & laser examples).
- Backend: added `POST /api/jobs/:id/upload` to update a job's `filePath`.
- Added `.env.example` with cost calculation defaults.

Files changed in this release:
- `backend/prisma/schema.prisma` — added `JobCost` model.
- `backend/src/routes/jobs.ts` — added upload and calculate-cost endpoints.
- `.env.example` — example environment variables for rates.

## [0.1.0] - 2026-06-26 21:34:24Z
- Added initial changelog and versioning starting at 0.1.
- Updated `README.md` with industry context, benefits, and tech stack information.

Files changed in this release:
- `README.md` — expanded project description and industry information.
- `CHANGELOG.md` — this file.
