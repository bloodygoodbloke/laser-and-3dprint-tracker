CREATE TABLE "FileAsset" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "storageKey" TEXT NOT NULL,
  "originalName" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "sizeBytes" INTEGER,
  "checksum" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FileAsset_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FileAsset_jobId_fkey"
    FOREIGN KEY ("jobId") REFERENCES "Job" ("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "FileAsset_jobId_key" ON "FileAsset"("jobId");
CREATE INDEX "FileAsset_workspaceId_idx" ON "FileAsset"("workspaceId");
CREATE INDEX "FileAsset_storageKey_idx" ON "FileAsset"("storageKey");

INSERT INTO "FileAsset" (
  "id", "workspaceId", "jobId", "storageKey", "originalName", "contentType", "createdAt", "updatedAt"
)
SELECT
  lower(hex(randomblob(16))),
  "workspaceId",
  "id",
  substr("filePath", 10),
  substr("filePath", 10),
  CASE lower(substr("filePath", -4))
    WHEN '.svg' THEN 'image/svg+xml'
    WHEN '.png' THEN 'image/png'
    WHEN '.jpg' THEN 'image/jpeg'
    WHEN '.stl' THEN 'model/stl'
    ELSE CASE lower(substr("filePath", -5))
      WHEN '.jpeg' THEN 'image/jpeg'
      WHEN '.webp' THEN 'image/webp'
      WHEN '.gif' THEN 'image/gif'
      ELSE 'application/octet-stream'
    END
  END,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "Job"
WHERE "filePath" LIKE '/uploads/%';

UPDATE "Job"
SET "filePath" = '/uploads/' || (
  SELECT asset."id" || CASE
    WHEN lower(asset."originalName") LIKE '%.jpeg' THEN '.jpeg'
    WHEN lower(asset."originalName") LIKE '%.webp' THEN '.webp'
    WHEN lower(asset."originalName") LIKE '%.svg' THEN '.svg'
    WHEN lower(asset."originalName") LIKE '%.png' THEN '.png'
    WHEN lower(asset."originalName") LIKE '%.jpg' THEN '.jpg'
    WHEN lower(asset."originalName") LIKE '%.gif' THEN '.gif'
    WHEN lower(asset."originalName") LIKE '%.stl' THEN '.stl'
    ELSE ''
  END
  FROM "FileAsset" asset
  WHERE asset."jobId" = "Job"."id"
)
WHERE "filePath" LIKE '/uploads/%';

CREATE TRIGGER "FileAsset_workspace_insert" BEFORE INSERT ON "FileAsset"
WHEN NEW."workspaceId" IS NULL
  OR NOT EXISTS (
    SELECT 1 FROM "Job"
    WHERE "id" = NEW."jobId" AND "workspaceId" = NEW."workspaceId"
  )
BEGIN
  SELECT RAISE(ABORT, 'cross-workspace FileAsset');
END;

CREATE TRIGGER "FileAsset_workspace_update" BEFORE UPDATE ON "FileAsset"
WHEN NEW."workspaceId" IS NULL OR NEW."workspaceId" != OLD."workspaceId"
  OR NOT EXISTS (
    SELECT 1 FROM "Job"
    WHERE "id" = NEW."jobId" AND "workspaceId" = NEW."workspaceId"
  )
BEGIN
  SELECT RAISE(ABORT, 'cross-workspace FileAsset');
END;
