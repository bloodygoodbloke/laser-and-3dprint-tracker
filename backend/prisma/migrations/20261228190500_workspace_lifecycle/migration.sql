ALTER TABLE "Membership" ADD COLUMN "state" TEXT NOT NULL DEFAULT 'Active';

CREATE INDEX "Membership_workspaceId_state_idx"
ON "Membership"("workspaceId", "state");
