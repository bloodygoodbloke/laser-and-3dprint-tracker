-- Refuse to guess which workspace owns legacy data. The temporary guard disappears
-- when the migration connection closes, including on failure.
CREATE TEMP TABLE "_initial_workspace_guard" (
    "valid" INTEGER NOT NULL CHECK ("valid" = 1)
);
INSERT INTO "_initial_workspace_guard" ("valid")
SELECT CASE WHEN COUNT(*) = 1 THEN 1 ELSE 0 END FROM "Workspace";
DROP TABLE "_initial_workspace_guard";

-- Phase one is additive: nullable foreign keys keep old application writers
-- compatible until all write paths are updated and a later cutover enforces them.
ALTER TABLE "BillingSetting" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Customer" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Job" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Material" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Supplier" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MaterialPurchase" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "JobMaterial" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "JobCost" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BillingAuditLog" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EstimateTemplate" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BambuDevice" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BambuMachineStatus" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BambuEvent" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BambuSpoolInventory" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BambuUsageLog" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BambuMaintenancePrediction" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BambuFailureLog" ADD COLUMN "workspaceId" TEXT REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

UPDATE "BillingSetting" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "Customer" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "Job" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "Material" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "Supplier" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "MaterialPurchase" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "JobMaterial" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "JobCost" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "BillingAuditLog" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "EstimateTemplate" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "BambuDevice" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "BambuMachineStatus" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "BambuEvent" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "BambuSpoolInventory" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "BambuUsageLog" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "BambuMaintenancePrediction" SET "workspaceId" = (SELECT "id" FROM "Workspace");
UPDATE "BambuFailureLog" SET "workspaceId" = (SELECT "id" FROM "Workspace");

CREATE INDEX "BillingSetting_workspaceId_idx" ON "BillingSetting"("workspaceId");
CREATE INDEX "Customer_workspaceId_idx" ON "Customer"("workspaceId");
CREATE INDEX "Job_workspaceId_idx" ON "Job"("workspaceId");
CREATE INDEX "Material_workspaceId_idx" ON "Material"("workspaceId");
CREATE INDEX "Supplier_workspaceId_idx" ON "Supplier"("workspaceId");
CREATE INDEX "MaterialPurchase_workspaceId_idx" ON "MaterialPurchase"("workspaceId");
CREATE INDEX "JobMaterial_workspaceId_idx" ON "JobMaterial"("workspaceId");
CREATE INDEX "JobCost_workspaceId_idx" ON "JobCost"("workspaceId");
CREATE INDEX "BillingAuditLog_workspaceId_idx" ON "BillingAuditLog"("workspaceId");
CREATE INDEX "EstimateTemplate_workspaceId_idx" ON "EstimateTemplate"("workspaceId");
CREATE INDEX "BambuDevice_workspaceId_idx" ON "BambuDevice"("workspaceId");
CREATE INDEX "BambuMachineStatus_workspaceId_idx" ON "BambuMachineStatus"("workspaceId");
CREATE INDEX "BambuEvent_workspaceId_idx" ON "BambuEvent"("workspaceId");
CREATE INDEX "BambuSpoolInventory_workspaceId_idx" ON "BambuSpoolInventory"("workspaceId");
CREATE INDEX "BambuUsageLog_workspaceId_idx" ON "BambuUsageLog"("workspaceId");
CREATE INDEX "BambuMaintenancePrediction_workspaceId_idx" ON "BambuMaintenancePrediction"("workspaceId");
CREATE INDEX "BambuFailureLog_workspaceId_idx" ON "BambuFailureLog"("workspaceId");
