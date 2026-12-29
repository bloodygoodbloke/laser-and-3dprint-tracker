PRAGMA foreign_keys=OFF;

CREATE TABLE "new_Invite" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "email" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'Staff',
  "status" TEXT NOT NULL DEFAULT 'Pending',
  "tokenHash" TEXT,
  "expiresAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSentAt" DATETIME,
  "acceptedAt" DATETIME,
  "cancelledAt" DATETIME,
  "declinedAt" DATETIME,
  "invitedByUserId" TEXT,
  CONSTRAINT "Invite_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

WITH "rankedInvite" AS (
  SELECT
    "id",
    "email",
    "workspaceId",
    "role",
    "createdAt",
    row_number() OVER (
      PARTITION BY "workspaceId", lower(trim("email"))
      ORDER BY "createdAt" DESC, "id" DESC
    ) AS "normalizedRank"
  FROM "Invite"
)
INSERT INTO "new_Invite" ("id", "email", "workspaceId", "role", "createdAt", "updatedAt")
SELECT
  "id",
  CASE "normalizedRank"
    WHEN 1 THEN lower(trim("email"))
    ELSE "email"
  END,
  "workspaceId",
  "role",
  "createdAt",
  "createdAt"
FROM "rankedInvite";

DROP TABLE "Invite";
ALTER TABLE "new_Invite" RENAME TO "Invite";

CREATE UNIQUE INDEX "Invite_workspaceId_email_key"
ON "Invite"("workspaceId", "email");

CREATE UNIQUE INDEX "Invite_tokenHash_key"
ON "Invite"("tokenHash");

CREATE INDEX "Invite_workspaceId_status_expiresAt_idx"
ON "Invite"("workspaceId", "status", "expiresAt");

CREATE TABLE "MembershipAudit" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "targetUserId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "beforeRole" TEXT,
  "afterRole" TEXT,
  "detail" TEXT NOT NULL DEFAULT '',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MembershipAudit_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "MembershipAudit_workspaceId_createdAt_idx"
ON "MembershipAudit"("workspaceId", "createdAt");

CREATE INDEX "MembershipAudit_actorUserId_createdAt_idx"
ON "MembershipAudit"("actorUserId", "createdAt");

CREATE INDEX "MembershipAudit_targetUserId_createdAt_idx"
ON "MembershipAudit"("targetUserId", "createdAt");

PRAGMA foreign_keys=ON;
