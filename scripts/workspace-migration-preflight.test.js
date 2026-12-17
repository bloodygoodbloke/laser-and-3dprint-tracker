const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { DatabaseSync } = require("node:sqlite");
const { inspectDatabase } = require("./workspace-migration-preflight.js");

const migrations = path.join(__dirname, "../backend/prisma/migrations");
const cli = path.join(__dirname, "workspace-migration-preflight.js");
const ownershipMigration = "20261212120000_add_initial_workspace_ownership";

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "makerflow-preflight-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filename = path.join(dir, "test.db");
  const db = new DatabaseSync(filename);
  for (const entry of fs.readdirSync(migrations, { withFileTypes: true })
    .filter((item) => item.isDirectory() && item.name !== ownershipMigration)
    .sort((a, b) => a.name.localeCompare(b.name))) {
    db.exec(fs.readFileSync(path.join(migrations, entry.name, "migration.sql"), "utf8"));
  }
  return { dir, filename, db };
}

test("reports legacy data without modifying it", (t) => {
  const { filename, db } = fixture(t);
  db.exec(`INSERT INTO "Customer" ("id", "name", "updatedAt") VALUES ('customer', 'Example', CURRENT_TIMESTAMP)`);
  db.exec(`INSERT INTO "Job" ("id", "jobNumber", "name", "filePath", "machineType", "estTimeMinutes", "updatedAt")
    VALUES ('one', 'JOB-1', 'One', '/uploads/file.stl', '3D', 1, CURRENT_TIMESTAMP),
           ('two', 'JOB-2', 'Two', '/uploads/file.stl', '3D', 1, CURRENT_TIMESTAMP)`);
  db.close();
  const before = fs.readFileSync(filename);
  const report = inspectDatabase(filename);
  assert.equal(report.counts.Workspace, 1);
  assert.equal(report.counts.Customer, 1);
  assert.equal(report.foreignKeyViolations, 0);
  assert.equal(report.fileReferences, 2);
  assert.equal(report.sharedFileReferences, 1);
  assert.deepEqual(report.blockers, []);
  assert.deepEqual(fs.readFileSync(filename), before);
  assert.equal(spawnSync(process.execPath, [cli, filename], { encoding: "utf8" }).status, 0);
});

test("refuses to assess a database with ownership columns already added", (t) => {
  const { filename, db } = fixture(t);
  db.exec(`ALTER TABLE "Job" ADD COLUMN "workspaceId" TEXT`);
  db.close();
  assert.match(inspectDatabase(filename).blockers[0], /already exist/);
});

test("verifies ownership and relationships after backfill without changing data", (t) => {
  const { filename, db } = fixture(t);
  db.exec(`INSERT INTO "Customer" ("id", "name", "updatedAt") VALUES ('customer', 'Example', CURRENT_TIMESTAMP)`);
  db.exec(fs.readFileSync(path.join(migrations, ownershipMigration, "migration.sql"), "utf8"));
  db.close();
  const before = fs.readFileSync(filename);
  const report = inspectDatabase(filename, null, true);
  assert.deepEqual(report.blockers, []);
  assert.ok(Object.values(report.unownedRecords).every((count) => count === 0));
  assert.ok(Object.values(report.crossWorkspaceRelations).every((count) => count === 0));
  assert.equal(spawnSync(process.execPath, [cli, "--post-backfill", filename]).status, 0);
  assert.deepEqual(fs.readFileSync(filename), before);
});

test("post-backfill verification detects legacy writes and mismatched relations", (t) => {
  const { filename, db } = fixture(t);
  db.exec(fs.readFileSync(path.join(migrations, ownershipMigration, "migration.sql"), "utf8"));
  db.exec(`
    INSERT INTO "Workspace" ("id", "name") VALUES ('other', 'Other');
    INSERT INTO "Job" ("id", "jobNumber", "name", "machineType", "estTimeMinutes", "updatedAt", "workspaceId")
      SELECT 'job', 'JOB-1', 'Job', '3D', 1, CURRENT_TIMESTAMP, id FROM "Workspace" WHERE id != 'other';
    INSERT INTO "Material" ("id", "name", "type", "unit", "costPerUnit", "stockLevel", "reorderThreshold", "updatedAt", "workspaceId")
      VALUES ('material', 'PLA', 'Filament', 'g', 1, 1, 1, CURRENT_TIMESTAMP, 'other');
    INSERT INTO "JobMaterial" ("id", "jobId", "materialId", "updatedAt", "workspaceId")
      SELECT 'link', 'job', 'material', CURRENT_TIMESTAMP, id FROM "Workspace" WHERE id != 'other';
    INSERT INTO "Customer" ("id", "name", "updatedAt") VALUES ('unowned', 'Legacy write', CURRENT_TIMESTAMP);
  `);
  db.close();
  const report = inspectDatabase(filename, null, true);
  assert.equal(report.unownedRecords.Customer, 1);
  assert.equal(report.crossWorkspaceRelations["JobMaterial.materialId"], 1);
  assert.equal(report.crossWorkspaceRelations["JobMaterial.jobId"], 0);
  assert.match(report.blockers.join(" "), /unowned business records/);
  assert.match(report.blockers.join(" "), /cross-workspace relations/);
  assert.equal(spawnSync(process.execPath, [cli, "--post-backfill", filename]).status, 1);
});

test("post-backfill verification refuses a partially migrated schema", (t) => {
  const { filename, db } = fixture(t);
  db.exec(`ALTER TABLE "Job" ADD COLUMN "workspaceId" TEXT`);
  db.close();
  const report = inspectDatabase(filename, null, true);
  assert.match(report.blockers.join(" "), /columns are missing/);
  assert.equal(report.unownedRecords, undefined);
  assert.equal(spawnSync(process.execPath, [cli, "--post-backfill", filename]).status, 1);
});

test("requires an operator to resolve a missing workspace", (t) => {
  const { filename, db } = fixture(t);
  db.exec(`DELETE FROM "Workspace"`);
  db.close();
  const report = inspectDatabase(filename);
  assert.equal(report.counts.Workspace, 0);
  assert.equal(report.blockers.length, 1);
});

test("checks the expected workspace and sole owner without changing data", (t) => {
  const { filename, db } = fixture(t);
  db.exec(`
    UPDATE "Workspace" SET name = 'Workshop';
    INSERT INTO "User" ("id", "subject", "email") VALUES ('user', 'subject', 'owner@example.test');
    INSERT INTO "Membership" ("id", "userId", "workspaceId", "role")
      SELECT 'member', 'user', id, 'Owner' FROM "Workspace";
  `);
  db.close();
  const before = fs.readFileSync(filename);
  const expected = { workspaceName: "Workshop", ownerEmail: " OWNER@EXAMPLE.TEST " };
  assert.deepEqual(inspectDatabase(filename, expected).blockers, []);
  assert.equal(spawnSync(process.execPath, [cli, filename, "Workshop", "OWNER@EXAMPLE.TEST"]).status, 0);
  assert.deepEqual(fs.readFileSync(filename), before);
  assert.match(inspectDatabase(filename, { ...expected, workspaceName: "Other" }).blockers[0], /workspace name/);
  assert.match(inspectDatabase(filename, { ...expected, ownerEmail: "other@example.test" }).blockers[0], /expected owner/);
});

test("blocks ambiguous identities, wrong roles, extra memberships and invitations", (t) => {
  const { filename, db } = fixture(t);
  db.exec(`
    INSERT INTO "User" ("id", "subject", "email") VALUES ('one', 'one', 'owner@example.test'), ('two', 'two', 'OWNER@example.test');
    INSERT INTO "Membership" ("id", "userId", "workspaceId", "role")
      SELECT 'one', 'one', id, 'Staff' FROM "Workspace";
    INSERT INTO "Invite" ("id", "email", "workspaceId") SELECT 'invite', 'invite@example.test', id FROM "Workspace";
  `);
  db.close();
  const expected = { workspaceName: "My Workshop", ownerEmail: "owner@example.test" };
  let report = inspectDatabase(filename, expected);
  assert.match(report.blockers.join(" "), /expected owner/);
  assert.match(report.blockers.join(" "), /outstanding invitations/);
  const update = new DatabaseSync(filename);
  update.exec(`
    DELETE FROM "Invite";
    DELETE FROM "User" WHERE id = 'two';
  `);
  update.close();
  report = inspectDatabase(filename, expected);
  assert.match(report.blockers.join(" "), /expected owner/);
  const secondUpdate = new DatabaseSync(filename);
  secondUpdate.exec(`
    UPDATE "Membership" SET role = 'Owner';
    INSERT INTO "User" ("id", "subject", "email") VALUES ('two', 'two', 'other@example.test');
    INSERT INTO "Membership" ("id", "userId", "workspaceId", "role")
      SELECT 'two', 'two', id, 'Staff' FROM "Workspace";
  `);
  secondUpdate.close();
  report = inspectDatabase(filename, expected);
  assert.match(report.blockers.join(" "), /exactly one membership/);
});

test("reports ambiguous workspaces, duplicate settings and broken references", (t) => {
  const { filename, db } = fixture(t);
  db.exec(`
    PRAGMA foreign_keys=OFF;
    INSERT INTO "Workspace" ("id", "name") VALUES ('other', 'Other');
    INSERT INTO "BillingSetting" ("id", "updatedAt") VALUES ('first', CURRENT_TIMESTAMP), ('second', CURRENT_TIMESTAMP);
    INSERT INTO "Membership" ("id", "userId", "workspaceId") VALUES ('bad', 'missing', 'other');
  `);
  db.close();
  const report = inspectDatabase(filename);
  assert.equal(report.counts.Workspace, 2);
  assert.equal(report.counts.BillingSetting, 2);
  assert.equal(report.foreignKeyViolations, 1);
  assert.equal(report.blockers.length, 3);
  assert.equal(spawnSync(process.execPath, [cli, filename], { encoding: "utf8" }).status, 1);
});

test("missing and incompatible databases fail without creating files", (t) => {
  const { dir, db } = fixture(t);
  db.close();
  const missing = path.join(dir, "missing.db");
  assert.equal(spawnSync(process.execPath, [cli, missing], { encoding: "utf8" }).status, 2);
  assert.equal(fs.existsSync(missing), false);
  const empty = path.join(dir, "empty.db");
  new DatabaseSync(empty).close();
  assert.equal(spawnSync(process.execPath, [cli, empty], { encoding: "utf8" }).status, 2);
  assert.equal(spawnSync(process.execPath, [cli], { encoding: "utf8" }).status, 2);
  assert.equal(spawnSync(process.execPath, [cli, empty, "", "owner@example.test"], { encoding: "utf8" }).status, 2);
});
