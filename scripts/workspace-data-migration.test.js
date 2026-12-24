const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const migrationDir = path.join(__dirname, "../backend/prisma/migrations");
const ownershipMigration = "20261212120000_add_initial_workspace_ownership";
const ownershipTables = [
  "BillingSetting", "Customer", "Job", "Material", "Supplier", "MaterialPurchase",
  "JobMaterial", "JobCost", "BillingAuditLog", "EstimateTemplate", "BambuDevice",
  "BambuMachineStatus", "BambuEvent", "BambuSpoolInventory", "BambuUsageLog",
  "BambuMaintenancePrediction", "BambuFailureLog",
];

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "makerflow-workspace-migration-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filename = path.join(dir, "test.db");
  const db = new DatabaseSync(filename);
  db.exec("PRAGMA foreign_keys=ON");
  const entries = fs.readdirSync(migrationDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== ownershipMigration)
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    db.exec(fs.readFileSync(path.join(migrationDir, entry.name, "migration.sql"), "utf8"));
  }
  return { filename, db };
}

function applyOwnershipMigration(db) {
  db.exec(fs.readFileSync(path.join(migrationDir, ownershipMigration, "migration.sql"), "utf8"));
}

function seedExistingRecords(db) {
  db.exec(`
    INSERT INTO "BillingSetting" ("id", "updatedAt") VALUES ('billing', CURRENT_TIMESTAMP);
    INSERT INTO "Customer" ("id", "name", "updatedAt") VALUES ('customer', 'Existing customer', CURRENT_TIMESTAMP);
    INSERT INTO "Job" ("id", "jobNumber", "name", "filePath", "machineType", "estTimeMinutes", "updatedAt")
      VALUES ('job', 'JOB-0001', 'Existing job', '/uploads/existing.stl', '3D printer', 30, CURRENT_TIMESTAMP);
    INSERT INTO "Material" ("id", "name", "type", "unit", "costPerUnit", "stockLevel", "reorderThreshold", "updatedAt")
      VALUES ('material', 'PLA', 'Filament', 'g', 0.02, 500, 100, CURRENT_TIMESTAMP);
    INSERT INTO "Supplier" ("id", "name", "updatedAt") VALUES ('supplier', 'Existing supplier', CURRENT_TIMESTAMP);
    INSERT INTO "MaterialPurchase" ("id", "supplierId", "materialName") VALUES ('purchase', 'supplier', 'PLA');
    INSERT INTO "JobMaterial" ("id", "jobId", "materialId", "updatedAt")
      VALUES ('job-material', 'job', 'material', CURRENT_TIMESTAMP);
    INSERT INTO "JobCost" ("id", "jobId", "materialCost", "electricityCost", "labourCost", "overheadCost", "totalCost")
      VALUES ('job-cost', 'job', 1, 1, 1, 1, 4);
    INSERT INTO "BillingAuditLog" ("id", "entityType", "action") VALUES ('audit', 'job', 'created');
    INSERT INTO "EstimateTemplate" ("id", "name", "machineType", "updatedAt")
      VALUES ('estimate', 'Existing estimate', '3D printer', CURRENT_TIMESTAMP);
    INSERT INTO "BambuDevice" ("id", "name", "serial", "updatedAt")
      VALUES ('device', 'Existing device', 'SERIAL-1', CURRENT_TIMESTAMP);
    INSERT INTO "BambuMachineStatus" ("id", "deviceId", "jobId") VALUES ('status', 'device', 'job');
    INSERT INTO "BambuEvent" ("id", "deviceId", "jobId", "eventType") VALUES ('event', 'device', 'job', 'started');
    INSERT INTO "BambuSpoolInventory" ("id", "deviceId", "slotName", "updatedAt")
      VALUES ('spool', 'device', 'A1', CURRENT_TIMESTAMP);
    INSERT INTO "BambuUsageLog" ("id", "deviceId", "jobId") VALUES ('usage', 'device', 'job');
    INSERT INTO "BambuMaintenancePrediction" ("id", "deviceId", "component", "updatedAt")
      VALUES ('maintenance', 'device', 'nozzle', CURRENT_TIMESTAMP);
    INSERT INTO "BambuFailureLog" ("id", "deviceId", "jobId") VALUES ('failure', 'device', 'job');
  `);
}

test("backfills all existing business records without changing IDs or file references", (t) => {
  const { db } = fixture(t);
  db.exec("PRAGMA foreign_keys=ON");
  seedExistingRecords(db);
  const workspaceId = db.prepare('SELECT "id" FROM "Workspace"').get().id;
  const before = Object.fromEntries(ownershipTables.map((table) => [
    table,
    db.prepare(`SELECT "id" FROM "${table}" ORDER BY "id"`).all().map((row) => row.id),
  ]));

  applyOwnershipMigration(db);

  for (const table of ownershipTables) {
    assert.deepEqual(db.prepare(`SELECT "id" FROM "${table}" ORDER BY "id"`).all().map((row) => row.id), before[table], table);
    assert.deepEqual(db.prepare(`SELECT DISTINCT "workspaceId" FROM "${table}"`).all().map((row) => row.workspaceId), [workspaceId], table);
    assert.ok(db.prepare(`PRAGMA index_list("${table}")`).all().some((index) => index.name === `${table}_workspaceId_idx`), table);
  }
  assert.equal(db.prepare('SELECT "filePath" FROM "Job" WHERE "id" = ?').get("job").filePath, "/uploads/existing.stl");
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);

  db.prepare('INSERT INTO "Customer" ("id", "name", "updatedAt") VALUES (?, ?, CURRENT_TIMESTAMP)').run("legacy-write", "Legacy writer");
  assert.equal(db.prepare('SELECT "workspaceId" FROM "Customer" WHERE "id" = ?').get("legacy-write").workspaceId, null);
});

for (const workspaceCount of [0, 2]) {
  test(`fails before schema changes when ${workspaceCount === 0 ? "the legacy workspace is missing" : "multiple workspaces exist"}`, (t) => {
    const { filename, db } = fixture(t);
    if (workspaceCount === 0) db.exec('DELETE FROM "Workspace"');
    if (workspaceCount === 2) db.prepare('INSERT INTO "Workspace" ("id", "name") VALUES (?, ?)').run("second", "Second");
    assert.throws(() => applyOwnershipMigration(db));
    db.close();

    const check = new DatabaseSync(filename);
    for (const table of ownershipTables) {
      assert.equal(check.prepare(`PRAGMA table_info("${table}")`).all().some((column) => column.name === "workspaceId"), false, table);
    }
    check.close();
  });
}
