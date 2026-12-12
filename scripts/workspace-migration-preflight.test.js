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

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "makerflow-preflight-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filename = path.join(dir, "test.db");
  const db = new DatabaseSync(filename);
  for (const entry of fs.readdirSync(migrations, { withFileTypes: true }).filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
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

test("requires an operator to resolve a missing workspace", (t) => {
  const { filename, db } = fixture(t);
  db.exec(`DELETE FROM "Workspace"`);
  db.close();
  const report = inspectDatabase(filename);
  assert.equal(report.counts.Workspace, 0);
  assert.equal(report.blockers.length, 1);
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
});
