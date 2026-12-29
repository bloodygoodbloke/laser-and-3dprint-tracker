CREATE TABLE "_workspaceOwnershipCheck" ("valid" INTEGER NOT NULL CHECK ("valid" = 1));

INSERT INTO "_workspaceOwnershipCheck" ("valid")
SELECT CASE WHEN EXISTS (
  SELECT 1 FROM "BillingSetting" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "Customer" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "Job" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "Material" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "Supplier" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "BambuDevice" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "BambuMachineStatus" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "BambuEvent" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "BambuSpoolInventory" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "BambuUsageLog" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "BambuMaintenancePrediction" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "BambuFailureLog" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "MaterialPurchase" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "JobMaterial" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "JobCost" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "BillingAuditLog" WHERE "workspaceId" IS NULL
  UNION ALL SELECT 1 FROM "EstimateTemplate" WHERE "workspaceId" IS NULL
) THEN 0 ELSE 1 END;

INSERT INTO "_workspaceOwnershipCheck" ("valid")
SELECT CASE WHEN EXISTS (
  SELECT 1 FROM "JobMaterial" link
  JOIN "Job" job ON job."id" = link."jobId"
  JOIN "Material" material ON material."id" = link."materialId"
  WHERE link."workspaceId" != job."workspaceId" OR link."workspaceId" != material."workspaceId"
  UNION ALL
  SELECT 1 FROM "Job" job
  JOIN "Customer" customer ON customer."id" = job."customerId"
  WHERE job."customerId" IS NOT NULL AND job."workspaceId" != customer."workspaceId"
  UNION ALL
  SELECT 1 FROM "JobCost" cost
  JOIN "Job" job ON job."id" = cost."jobId"
  WHERE cost."workspaceId" != job."workspaceId"
  UNION ALL
  SELECT 1 FROM "MaterialPurchase" purchase
  JOIN "Supplier" supplier ON supplier."id" = purchase."supplierId"
  WHERE purchase."workspaceId" != supplier."workspaceId"
  UNION ALL
  SELECT 1 FROM "BambuMachineStatus" item
  JOIN "BambuDevice" device ON device."id" = item."deviceId"
  LEFT JOIN "Job" job ON job."id" = item."jobId"
  WHERE item."workspaceId" != device."workspaceId"
     OR (item."jobId" IS NOT NULL AND item."workspaceId" != job."workspaceId")
  UNION ALL
  SELECT 1 FROM "BambuEvent" item
  JOIN "BambuDevice" device ON device."id" = item."deviceId"
  LEFT JOIN "Job" job ON job."id" = item."jobId"
  WHERE item."workspaceId" != device."workspaceId"
     OR (item."jobId" IS NOT NULL AND item."workspaceId" != job."workspaceId")
  UNION ALL
  SELECT 1 FROM "BambuUsageLog" item
  JOIN "BambuDevice" device ON device."id" = item."deviceId"
  LEFT JOIN "Job" job ON job."id" = item."jobId"
  WHERE item."workspaceId" != device."workspaceId"
     OR (item."jobId" IS NOT NULL AND item."workspaceId" != job."workspaceId")
  UNION ALL
  SELECT 1 FROM "BambuFailureLog" item
  JOIN "BambuDevice" device ON device."id" = item."deviceId"
  LEFT JOIN "Job" job ON job."id" = item."jobId"
  WHERE item."workspaceId" != device."workspaceId"
     OR (item."jobId" IS NOT NULL AND item."workspaceId" != job."workspaceId")
  UNION ALL
  SELECT 1 FROM "BambuSpoolInventory" item
  JOIN "BambuDevice" device ON device."id" = item."deviceId"
  WHERE item."workspaceId" != device."workspaceId"
  UNION ALL
  SELECT 1 FROM "BambuMaintenancePrediction" item
  JOIN "BambuDevice" device ON device."id" = item."deviceId"
  WHERE item."workspaceId" != device."workspaceId"
) THEN 0 ELSE 1 END;

DROP TABLE "_workspaceOwnershipCheck";

DROP INDEX IF EXISTS "Job_jobNumber_key";
DROP INDEX IF EXISTS "BambuDevice_serial_key";
CREATE UNIQUE INDEX "Job_workspaceId_jobNumber_key" ON "Job"("workspaceId", "jobNumber");
CREATE UNIQUE INDEX "BambuDevice_workspaceId_serial_key" ON "BambuDevice"("workspaceId", "serial");
CREATE UNIQUE INDEX "BillingSetting_workspaceId_key" ON "BillingSetting"("workspaceId");

CREATE TRIGGER "BillingSetting_workspace_insert" BEFORE INSERT ON "BillingSetting"
WHEN NEW."workspaceId" IS NULL BEGIN SELECT RAISE(ABORT, 'workspace ownership required'); END;
CREATE TRIGGER "BillingSetting_workspace_update" BEFORE UPDATE ON "BillingSetting"
WHEN NEW."workspaceId" IS NULL OR NEW."workspaceId" != OLD."workspaceId" BEGIN SELECT RAISE(ABORT, 'workspace ownership cannot be changed'); END;
CREATE TRIGGER "Customer_workspace_insert" BEFORE INSERT ON "Customer"
WHEN NEW."workspaceId" IS NULL BEGIN SELECT RAISE(ABORT, 'workspace ownership required'); END;
CREATE TRIGGER "Customer_workspace_update" BEFORE UPDATE ON "Customer"
WHEN NEW."workspaceId" IS NULL OR NEW."workspaceId" != OLD."workspaceId" BEGIN SELECT RAISE(ABORT, 'workspace ownership cannot be changed'); END;
CREATE TRIGGER "Job_workspace_insert" BEFORE INSERT ON "Job"
WHEN NEW."workspaceId" IS NULL
  OR (NEW."customerId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Customer" WHERE "id" = NEW."customerId" AND "workspaceId" = NEW."workspaceId"
  ))
BEGIN SELECT RAISE(ABORT, 'cross-workspace Job'); END;
CREATE TRIGGER "Job_workspace_update" BEFORE UPDATE ON "Job"
WHEN NEW."workspaceId" IS NULL OR NEW."workspaceId" != OLD."workspaceId"
  OR (NEW."customerId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Customer" WHERE "id" = NEW."customerId" AND "workspaceId" = NEW."workspaceId"
  ))
BEGIN SELECT RAISE(ABORT, 'cross-workspace Job'); END;
CREATE TRIGGER "Material_workspace_insert" BEFORE INSERT ON "Material"
WHEN NEW."workspaceId" IS NULL BEGIN SELECT RAISE(ABORT, 'workspace ownership required'); END;
CREATE TRIGGER "Material_workspace_update" BEFORE UPDATE ON "Material"
WHEN NEW."workspaceId" IS NULL OR NEW."workspaceId" != OLD."workspaceId" BEGIN SELECT RAISE(ABORT, 'workspace ownership cannot be changed'); END;
CREATE TRIGGER "Supplier_workspace_insert" BEFORE INSERT ON "Supplier"
WHEN NEW."workspaceId" IS NULL BEGIN SELECT RAISE(ABORT, 'workspace ownership required'); END;
CREATE TRIGGER "Supplier_workspace_update" BEFORE UPDATE ON "Supplier"
WHEN NEW."workspaceId" IS NULL OR NEW."workspaceId" != OLD."workspaceId" BEGIN SELECT RAISE(ABORT, 'workspace ownership cannot be changed'); END;
CREATE TRIGGER "BambuDevice_workspace_insert" BEFORE INSERT ON "BambuDevice"
WHEN NEW."workspaceId" IS NULL BEGIN SELECT RAISE(ABORT, 'workspace ownership required'); END;
CREATE TRIGGER "BambuDevice_workspace_update" BEFORE UPDATE ON "BambuDevice"
WHEN NEW."workspaceId" IS NULL OR NEW."workspaceId" != OLD."workspaceId" BEGIN SELECT RAISE(ABORT, 'workspace ownership cannot be changed'); END;
CREATE TRIGGER "BillingAuditLog_workspace_insert" BEFORE INSERT ON "BillingAuditLog"
WHEN NEW."workspaceId" IS NULL BEGIN SELECT RAISE(ABORT, 'workspace ownership required'); END;
CREATE TRIGGER "BillingAuditLog_workspace_update" BEFORE UPDATE ON "BillingAuditLog"
WHEN NEW."workspaceId" IS NULL OR NEW."workspaceId" != OLD."workspaceId" BEGIN SELECT RAISE(ABORT, 'workspace ownership cannot be changed'); END;
CREATE TRIGGER "EstimateTemplate_workspace_insert" BEFORE INSERT ON "EstimateTemplate"
WHEN NEW."workspaceId" IS NULL BEGIN SELECT RAISE(ABORT, 'workspace ownership required'); END;
CREATE TRIGGER "EstimateTemplate_workspace_update" BEFORE UPDATE ON "EstimateTemplate"
WHEN NEW."workspaceId" IS NULL OR NEW."workspaceId" != OLD."workspaceId" BEGIN SELECT RAISE(ABORT, 'workspace ownership cannot be changed'); END;

CREATE TRIGGER "JobMaterial_workspace_insert" BEFORE INSERT ON "JobMaterial"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "Job" WHERE "id" = NEW."jobId" AND "workspaceId" = NEW."workspaceId")
  OR NOT EXISTS (SELECT 1 FROM "Material" WHERE "id" = NEW."materialId" AND "workspaceId" = NEW."workspaceId")
BEGIN SELECT RAISE(ABORT, 'cross-workspace JobMaterial'); END;

CREATE TRIGGER "JobMaterial_workspace_update" BEFORE UPDATE ON "JobMaterial"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "Job" WHERE "id" = NEW."jobId" AND "workspaceId" = NEW."workspaceId")
  OR NOT EXISTS (SELECT 1 FROM "Material" WHERE "id" = NEW."materialId" AND "workspaceId" = NEW."workspaceId")
BEGIN SELECT RAISE(ABORT, 'cross-workspace JobMaterial'); END;

CREATE TRIGGER "JobCost_workspace_insert" BEFORE INSERT ON "JobCost"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "Job" WHERE "id" = NEW."jobId" AND "workspaceId" = NEW."workspaceId")
BEGIN SELECT RAISE(ABORT, 'cross-workspace JobCost'); END;

CREATE TRIGGER "JobCost_workspace_update" BEFORE UPDATE ON "JobCost"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "Job" WHERE "id" = NEW."jobId" AND "workspaceId" = NEW."workspaceId")
BEGIN SELECT RAISE(ABORT, 'cross-workspace JobCost'); END;

CREATE TRIGGER "MaterialPurchase_workspace_insert" BEFORE INSERT ON "MaterialPurchase"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "Supplier" WHERE "id" = NEW."supplierId" AND "workspaceId" = NEW."workspaceId")
BEGIN SELECT RAISE(ABORT, 'cross-workspace MaterialPurchase'); END;

CREATE TRIGGER "MaterialPurchase_workspace_update" BEFORE UPDATE ON "MaterialPurchase"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "Supplier" WHERE "id" = NEW."supplierId" AND "workspaceId" = NEW."workspaceId")
BEGIN SELECT RAISE(ABORT, 'cross-workspace MaterialPurchase'); END;

CREATE TRIGGER "BambuMachineStatus_workspace_insert" BEFORE INSERT ON "BambuMachineStatus"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "BambuDevice" WHERE "id" = NEW."deviceId" AND "workspaceId" = NEW."workspaceId")
  OR (NEW."jobId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Job" WHERE "id" = NEW."jobId" AND "workspaceId" = NEW."workspaceId"))
BEGIN SELECT RAISE(ABORT, 'cross-workspace BambuMachineStatus'); END;

CREATE TRIGGER "BambuMachineStatus_workspace_update" BEFORE UPDATE ON "BambuMachineStatus"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "BambuDevice" WHERE "id" = NEW."deviceId" AND "workspaceId" = NEW."workspaceId")
  OR (NEW."jobId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Job" WHERE "id" = NEW."jobId" AND "workspaceId" = NEW."workspaceId"))
BEGIN SELECT RAISE(ABORT, 'cross-workspace BambuMachineStatus'); END;

CREATE TRIGGER "BambuEvent_workspace_insert" BEFORE INSERT ON "BambuEvent"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "BambuDevice" WHERE "id" = NEW."deviceId" AND "workspaceId" = NEW."workspaceId")
  OR (NEW."jobId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Job" WHERE "id" = NEW."jobId" AND "workspaceId" = NEW."workspaceId"))
BEGIN SELECT RAISE(ABORT, 'cross-workspace BambuEvent'); END;

CREATE TRIGGER "BambuEvent_workspace_update" BEFORE UPDATE ON "BambuEvent"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "BambuDevice" WHERE "id" = NEW."deviceId" AND "workspaceId" = NEW."workspaceId")
  OR (NEW."jobId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Job" WHERE "id" = NEW."jobId" AND "workspaceId" = NEW."workspaceId"))
BEGIN SELECT RAISE(ABORT, 'cross-workspace BambuEvent'); END;

CREATE TRIGGER "BambuUsageLog_workspace_insert" BEFORE INSERT ON "BambuUsageLog"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "BambuDevice" WHERE "id" = NEW."deviceId" AND "workspaceId" = NEW."workspaceId")
  OR (NEW."jobId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Job" WHERE "id" = NEW."jobId" AND "workspaceId" = NEW."workspaceId"))
BEGIN SELECT RAISE(ABORT, 'cross-workspace BambuUsageLog'); END;

CREATE TRIGGER "BambuUsageLog_workspace_update" BEFORE UPDATE ON "BambuUsageLog"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "BambuDevice" WHERE "id" = NEW."deviceId" AND "workspaceId" = NEW."workspaceId")
  OR (NEW."jobId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Job" WHERE "id" = NEW."jobId" AND "workspaceId" = NEW."workspaceId"))
BEGIN SELECT RAISE(ABORT, 'cross-workspace BambuUsageLog'); END;

CREATE TRIGGER "BambuFailureLog_workspace_insert" BEFORE INSERT ON "BambuFailureLog"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "BambuDevice" WHERE "id" = NEW."deviceId" AND "workspaceId" = NEW."workspaceId")
  OR (NEW."jobId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Job" WHERE "id" = NEW."jobId" AND "workspaceId" = NEW."workspaceId"))
BEGIN SELECT RAISE(ABORT, 'cross-workspace BambuFailureLog'); END;

CREATE TRIGGER "BambuFailureLog_workspace_update" BEFORE UPDATE ON "BambuFailureLog"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "BambuDevice" WHERE "id" = NEW."deviceId" AND "workspaceId" = NEW."workspaceId")
  OR (NEW."jobId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Job" WHERE "id" = NEW."jobId" AND "workspaceId" = NEW."workspaceId"))
BEGIN SELECT RAISE(ABORT, 'cross-workspace BambuFailureLog'); END;

CREATE TRIGGER "BambuSpool_workspace_insert" BEFORE INSERT ON "BambuSpoolInventory"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "BambuDevice" WHERE "id" = NEW."deviceId" AND "workspaceId" = NEW."workspaceId")
BEGIN SELECT RAISE(ABORT, 'cross-workspace BambuSpoolInventory'); END;

CREATE TRIGGER "BambuSpool_workspace_update" BEFORE UPDATE ON "BambuSpoolInventory"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "BambuDevice" WHERE "id" = NEW."deviceId" AND "workspaceId" = NEW."workspaceId")
BEGIN SELECT RAISE(ABORT, 'cross-workspace BambuSpoolInventory'); END;

CREATE TRIGGER "BambuMaintenance_workspace_insert" BEFORE INSERT ON "BambuMaintenancePrediction"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "BambuDevice" WHERE "id" = NEW."deviceId" AND "workspaceId" = NEW."workspaceId")
BEGIN SELECT RAISE(ABORT, 'cross-workspace BambuMaintenancePrediction'); END;

CREATE TRIGGER "BambuMaintenance_workspace_update" BEFORE UPDATE ON "BambuMaintenancePrediction"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (SELECT 1 FROM "BambuDevice" WHERE "id" = NEW."deviceId" AND "workspaceId" = NEW."workspaceId")
BEGIN SELECT RAISE(ABORT, 'cross-workspace BambuMaintenancePrediction'); END;
