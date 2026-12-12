const { DatabaseSync } = require("node:sqlite");

const businessTables = [
  "BillingSetting", "Customer", "Job", "Material", "Supplier", "MaterialPurchase",
  "JobMaterial", "JobCost", "BillingAuditLog", "EstimateTemplate", "BambuDevice",
  "BambuMachineStatus", "BambuEvent", "BambuSpoolInventory", "BambuUsageLog",
  "BambuMaintenancePrediction", "BambuFailureLog",
];
const tables = [...businessTables, "Workspace", "User", "Membership", "Invite"];

function inspectDatabase(filename) {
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
    db.exec("COMMIT");
    return { counts, foreignKeyViolations, fileReferences, sharedFileReferences, blockers };
  } finally {
    db.close();
  }
}

if (require.main === module) {
  if (process.argv.length !== 3) {
    console.error("Usage: node scripts/workspace-migration-preflight.js <sqlite-database-file>");
    process.exitCode = 2;
  } else {
    try {
      const report = inspectDatabase(process.argv[2]);
      console.log(JSON.stringify(report, null, 2));
      if (report.blockers.length) process.exitCode = 1;
    } catch (error) {
      console.error(`Preflight failed: ${error.message}`);
      process.exitCode = 2;
    }
  }
}

module.exports = { inspectDatabase };
