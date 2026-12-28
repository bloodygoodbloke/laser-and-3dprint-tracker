ALTER TABLE "Customer" ADD COLUMN "companyName" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Customer" ADD COLUMN "archivedAt" DATETIME;
ALTER TABLE "Job" ADD COLUMN "customerId" TEXT;
CREATE INDEX "Job_customerId_idx" ON "Job"("customerId");

UPDATE "Job"
SET "customerId" = (
  SELECT MIN("Customer"."id") FROM "Customer"
  WHERE "Customer"."workspaceId" = "Job"."workspaceId"
    AND lower(trim("Customer"."name")) = lower(trim("Job"."customer"))
)
WHERE "workspaceId" IS NOT NULL AND "customer" IS NOT NULL
  AND (SELECT COUNT(*) FROM "Customer"
    WHERE "Customer"."workspaceId" = "Job"."workspaceId"
      AND lower(trim("Customer"."name")) = lower(trim("Job"."customer"))) = 1;
