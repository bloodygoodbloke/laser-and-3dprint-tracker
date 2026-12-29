import { Router } from "express";
import prisma from "../prisma.js";
import { requirePermission } from "../authMiddleware.js";
import { PERMISSIONS } from "../permissions.js";

const router = Router();
router.use(requirePermission(PERMISSIONS.FINANCIAL_READ));

router.get("/", async (req, res) => {
  const limit = Math.max(1, Math.min(500, Number(req.query.limit || 100)));
  const entityType = String(req.query.entityType || "").trim();

  const logs = await prisma.billingAuditLog.findMany({
    where: {
      workspaceId: req.auth!.workspaceId,
      ...(entityType ? { entityType } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });

  const normalized = logs.map((entry) => {
    let parsedChanges: unknown[] = [];
    try {
      parsedChanges = JSON.parse(entry.fieldChanges || "[]");
    } catch {
      parsedChanges = [];
    }
    return {
      ...entry,
      fieldChanges: parsedChanges,
    };
  });

  res.json(normalized);
});

export default router;
