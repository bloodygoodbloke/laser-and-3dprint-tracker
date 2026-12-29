import { Router } from "express";
import prisma from "../prisma.js";
import { requirePermission } from "../authMiddleware.js";
import { PERMISSIONS } from "../permissions.js";

const router = Router();

const cleanName = (value: unknown) => String(value ?? "").trim().slice(0, 120);

router.get("/", requirePermission(PERMISSIONS.WORKSPACE_READ), async (req, res) => {
  const memberships = await prisma.membership.findMany({
    where: { userId: req.auth!.userId, state: "Active" },
    include: { workspace: true },
    orderBy: { createdAt: "asc" },
  });
  res.json({
    activeWorkspaceId: req.auth!.workspaceId,
    workspaces: memberships.map((membership) => ({
      id: membership.workspaceId,
      name: membership.workspace.name,
      role: membership.role,
      createdAt: membership.workspace.createdAt,
    })),
  });
});

router.post("/", async (req, res) => {
  const name = cleanName(req.body?.name);
  if (!name) return res.status(400).json({ error: "Workspace name is required." });

  const workspace = await prisma.$transaction(async (tx) => {
    const created = await tx.workspace.create({ data: { name } });
    await tx.membership.create({
      data: {
        userId: req.auth!.userId,
        workspaceId: created.id,
        role: "Owner",
        state: "Active",
      },
    });
    return created;
  });

  return res.status(201).json({ id: workspace.id, name: workspace.name, role: "Owner" });
});

router.post("/:id/select", requirePermission(PERMISSIONS.WORKSPACE_READ), async (req, res) => {
  const membership = await prisma.membership.findFirst({
    where: {
      userId: req.auth!.userId,
      workspaceId: String(req.params.id),
      state: "Active",
    },
    include: { workspace: { select: { id: true, name: true } } },
  });
  if (!membership) return res.status(403).json({ error: "Workspace access denied." });
  return res.json({
    id: membership.workspace.id,
    name: membership.workspace.name,
    role: membership.role,
  });
});

router.patch("/:id", requirePermission(PERMISSIONS.WORKSPACE_MANAGE), async (req, res) => {
  const workspaceId = String(req.params.id);
  if (workspaceId !== req.auth!.workspaceId) {
    return res.status(403).json({ error: "Select this workspace before changing it." });
  }
  const name = cleanName(req.body?.name);
  if (!name) return res.status(400).json({ error: "Workspace name is required." });

  const workspace = await prisma.workspace.update({
    where: { id: workspaceId },
    data: { name },
  });
  return res.json({ id: workspace.id, name: workspace.name });
});

export default router;
