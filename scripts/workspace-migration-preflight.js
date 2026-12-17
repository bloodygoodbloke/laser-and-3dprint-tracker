const { DatabaseSync } = require("node:sqlite");

const businessTables = [
  "BillingSetting", "Customer", "Job", "Material", "Supplier", "MaterialPurchase",
  "JobMaterial", "JobCost", "BillingAuditLog", "EstimateTemplate", "BambuDevice",
  "BambuMachineStatus", "BambuEvent", "BambuSpoolInventory", "BambuUsageLog",
  "BambuMaintenancePrediction", "BambuFailureLog",
];
const tables = [...businessTables, "Workspace", "User", "Membership", "Invite"];

function inspectDatabase(filename, expected = null) {
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    db.exec("BEGIN");
    const counts = {};
    for (const table of tables) {
      counts[table] = db.prepare(`SELECT count(*) AS count FROM "${table}"`).get().count;
    }
    let foreignKeyViolations = 0;
    for (const _violation of db.prepare("PRAGMA foreign_key_check").iterate()) foreignKeyViolations++;
    const sharedFileReferences = db.prepare(`
      SELECT count(*) AS count FROM (
        SELECT filePath FROM Job WHERE filePath IS NOT NULL AND filePath != ''
        GROUP BY filePath HAVING count(*) > 1
      )
    `).get().count;
    const fileReferences = db.prepare("SELECT count(*) AS count FROM Job WHERE filePath IS NOT NULL AND filePath != ''").get().count;
    const blockers = [];
    const alreadyOwned = businessTables.filter((table) =>
      db.prepare(`PRAGMA table_info("${table}")`).all().some((column) => column.name === "workspaceId"));
    if (alreadyOwned.length) blockers.push("Business ownership columns already exist; this legacy-only preflight cannot assess the database.");
    if (counts.Workspace !== 1) blockers.push("Confirm the legacy workspace; the database does not have exactly one workspace.");
    if (counts.BillingSetting > 1) blockers.push("Reconcile multiple billing settings before enforcing one per workspace.");
    if (foreignKeyViolations) blockers.push("Resolve foreign key violations before migration.");
    if (expected) {
      const workspace = counts.Workspace === 1
        ? db.prepare('SELECT id, name FROM "Workspace"').get()
        : null;
      if (workspace && workspace.name !== expected.workspaceName) {
        blockers.push("The workspace name does not match the expected name.");
      }
      const users = db.prepare('SELECT id FROM "User" WHERE lower(trim(email)) = ?').all(expected.ownerEmail.trim().toLowerCase());
      const membership = workspace && users.length === 1
        ? db.prepare('SELECT role FROM "Membership" WHERE userId = ? AND workspaceId = ?').get(users[0].id, workspace.id)
        : null;
      if (users.length !== 1 || membership?.role !== "Owner") {
        blockers.push("The expected owner does not have one unambiguous Owner membership in the legacy workspace.");
      }
      if (counts.Membership !== 1 || counts.Invite !== 0) {
        blockers.push("The database does not have exactly one membership and no outstanding invitations.");
      }
    }
    db.exec("COMMIT");
    return { counts, foreignKeyViolations, fileReferences, sharedFileReferences, blockers };
  } finally {
    db.close();
  }
}

if (require.main === module) {
  if (process.argv.length !== 3 && process.argv.length !== 5) {
    console.error("Usage: node scripts/workspace-migration-preflight.js <sqlite-database-file> [<expected-workspace-name> <expected-sole-owner-email>]");
    process.exitCode = 2;
  } else {
    try {
      if (process.argv.length === 5 && (!process.argv[3].trim() || !process.argv[4].trim())) {
        throw new Error("Expected workspace name and owner email must not be empty.");
      }
      const expected = process.argv.length === 5 ? { workspaceName: process.argv[3], ownerEmail: process.argv[4] } : null;
      const report = inspectDatabase(process.argv[2], expected);
      console.log(JSON.stringify(report, null, 2));
      if (report.blockers.length) process.exitCode = 1;
    } catch (error) {
      console.error(`Preflight failed: ${error.message}`);
      process.exitCode = 2;
    }
  }
}

module.exports = { inspectDatabase };
