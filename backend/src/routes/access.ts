import { Router } from "express";
import prisma from "../prisma.js";
import { requirePermission } from "../authMiddleware.js";
import { isWorkspaceRole, PERMISSIONS } from "../permissions.js";

const router = Router();

router.get("/me", async (req, res) => {
  const auth = req.auth!;
  const workspace = await prisma.workspace.findUnique({ where: { id: auth.workspaceId } });
  res.json({
    email: auth.email,
    role: auth.role,
    isSuperAdmin: auth.isSuperAdmin,
    workspaceId: auth.workspaceId,
    workspaceName: workspace?.name ?? "",
  });
});

router.use("/access", requirePermission(PERMISSIONS.MEMBERS_READ));

router.get("/access", async (req, res) => {
  const workspaceId = req.auth!.workspaceId;
  const [users, invites] = await Promise.all([
    prisma.user.findMany({
      where: { memberships: { some: { workspaceId, state: "Active" } } },
      include: { memberships: { where: { workspaceId, state: "Active" } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.invite.findMany({ where: { workspaceId }, orderBy: { createdAt: "asc" } }),
  ]);

  res.json({
    workspaceId,
    users: users.map((user) => {
      const membership = user.memberships.find((entry) => entry.workspaceId === workspaceId);
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        createdAt: user.createdAt,
        status: membership ? "active" : "pending",
        role: membership?.role ?? null,
        isSuperAdmin: false,
      };
    }),
    invites: invites.map((invite) => ({ id: invite.id, email: invite.email, role: invite.role, createdAt: invite.createdAt })),
  });
});

const readRole = (value: unknown) => (typeof value === "string" && isWorkspaceRole(value) ? value : "Staff");
const LAST_OWNER_ERROR = "A workshop must retain at least one Owner.";

router.post("/access/invites", requirePermission(PERMISSIONS.MEMBERS_MANAGE), async (req, res) => {
  const email = String(req.body?.email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email address." });

  const existingUser = await prisma.user.findFirst({ where: { email }, include: { memberships: true } });
  if (existingUser?.memberships.some((entry) => entry.workspaceId === req.auth!.workspaceId && entry.state === "Active")) {
    return res.status(409).json({ error: "That person already has access." });
  }

  const existingInvite = await prisma.invite.findUnique({ where: { email } });
  if (existingInvite && existingInvite.workspaceId !== req.auth!.workspaceId) {
    return res.status(409).json({ error: "That email already has an invitation in another workspace." });
  }
  const invite = existingInvite
    ? await prisma.invite.update({
        where: { id: existingInvite.id },
        data: { role: readRole(req.body?.role) },
      })
    : await prisma.invite.create({
        data: { email, role: readRole(req.body?.role), workspaceId: req.auth!.workspaceId },
      });
  return res.status(201).json(invite);
});

router.delete("/access/invites/:id", requirePermission(PERMISSIONS.MEMBERS_MANAGE), async (req, res) => {
  await prisma.invite.deleteMany({ where: { id: String(req.params.id), workspaceId: req.auth!.workspaceId } });
  res.status(204).end();
});

router.post("/access/users/:id/approve", requirePermission(PERMISSIONS.MEMBERS_MANAGE), async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: String(req.params.id) } });
  if (!user) return res.status(404).json({ error: "User not found." });

  const workspaceId = req.auth!.workspaceId;
  const role = readRole(req.body?.role);
  let membership;
  try {
    membership = await prisma.$transaction(async (tx) => {
      const current = await tx.membership.findUnique({
        where: { userId_workspaceId: { userId: user.id, workspaceId } },
      });
      if (!current || current.state !== "Active") {
        const invite = await tx.invite.findFirst({
          where: { email: user.email, workspaceId },
        });
        if (!invite) throw new Error("INVITE_REQUIRED");
      }
      if (current?.state === "Active" && current.role === "Owner" && role !== "Owner") {
        const ownerCount = await tx.membership.count({ where: { workspaceId, role: "Owner", state: "Active" } });
        if (ownerCount <= 1) throw new Error(LAST_OWNER_ERROR);
      }
      return tx.membership.upsert({
        where: { userId_workspaceId: { userId: user.id, workspaceId } },
        update: { role, state: "Active" },
        create: { userId: user.id, workspaceId, role, state: "Active" },
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message === "INVITE_REQUIRED") {
      return res.status(403).json({ error: "Invite this user to the workspace before granting access." });
    }
    if (error instanceof Error && error.message === LAST_OWNER_ERROR) {
      return res.status(409).json({ error: LAST_OWNER_ERROR });
    }
    throw error;
  }
  if (user.email) await prisma.invite.deleteMany({ where: { email: user.email } });
  return res.json(membership);
});

router.delete("/access/users/:id/membership", requirePermission(PERMISSIONS.MEMBERS_MANAGE), async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: String(req.params.id) } });
  if (!user) return res.status(404).json({ error: "User not found." });
  if (user.id === req.auth!.userId) {
    return res.status(400).json({ error: "You cannot remove your own workspace access." });
  }
  try {
    await prisma.$transaction(async (tx) => {
      const membership = await tx.membership.findUnique({
        where: { userId_workspaceId: { userId: user.id, workspaceId: req.auth!.workspaceId } },
      });
      if (membership?.state === "Active" && membership.role === "Owner") {
        const ownerCount = await tx.membership.count({
          where: { workspaceId: req.auth!.workspaceId, role: "Owner", state: "Active" },
        });
        if (ownerCount <= 1) throw new Error(LAST_OWNER_ERROR);
      }
      await tx.membership.updateMany({
        where: { userId: user.id, workspaceId: req.auth!.workspaceId },
        data: { state: "Removed" },
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message === LAST_OWNER_ERROR) {
      return res.status(409).json({ error: LAST_OWNER_ERROR });
    }
    throw error;
  }
  return res.status(204).end();
});

export default router;
