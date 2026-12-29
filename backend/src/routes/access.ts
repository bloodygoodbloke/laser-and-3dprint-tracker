import { Router } from "express";
import prisma from "../prisma.js";
import { requirePermission } from "../authMiddleware.js";
import { isWorkspaceRole, PERMISSIONS } from "../permissions.js";
import {
  createInviteToken,
  hashInviteToken,
  inviteExpiry,
  inviteIsExpired,
  INVITE_STATUS,
  isValidInviteEmail,
  normalizeInviteEmail,
} from "../invitations.js";

const router = Router();
const invitationRateLimits = new Map<string, { count: number; resetAt: number }>();
const INVITE_RATE_LIMIT = 20;
const INVITE_RATE_WINDOW_MS = 15 * 60 * 1000;

const consumeInvitationRateLimit = (key: string) => {
  const now = Date.now();
  for (const [entryKey, entry] of invitationRateLimits) {
    if (entry.resetAt <= now) invitationRateLimits.delete(entryKey);
  }
  const current = invitationRateLimits.get(key);
  if (!current || current.resetAt <= now) {
    invitationRateLimits.set(key, { count: 1, resetAt: now + INVITE_RATE_WINDOW_MS });
    return true;
  }
  if (current.count >= INVITE_RATE_LIMIT) return false;
  current.count += 1;
  return true;
};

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

router.post("/access/invites/accept", async (req, res) => {
  if (!consumeInvitationRateLimit(`accept:${req.auth!.userId}`)) {
    return res.status(429).json({ error: "Too many invitation attempts. Try again later." });
  }
  const token = String(req.body?.token ?? "").trim();
  const tokenHash = token ? hashInviteToken(token) : "";
  const invite = tokenHash ? await prisma.invite.findFirst({ where: { tokenHash } }) : null;
  if (!invite || inviteIsExpired(invite) || normalizeInviteEmail(req.auth!.email) !== invite.email) {
    if (invite?.status === INVITE_STATUS.PENDING && invite.expiresAt && invite.expiresAt <= new Date()) {
      await prisma.invite.update({
        where: { id: invite.id },
        data: { status: INVITE_STATUS.EXPIRED, tokenHash: null },
      });
    }
    return res.status(404).json({ error: "That invitation is invalid or no longer available." });
  }

  let membership;
  try {
    membership = await prisma.$transaction(async (tx) => {
      const currentInvite = tokenHash
        ? await tx.invite.findFirst({
            where: {
              tokenHash,
              status: INVITE_STATUS.PENDING,
              expiresAt: { gt: new Date() },
              email: normalizeInviteEmail(req.auth!.email),
            },
          })
        : null;
      if (!currentInvite) throw new Error("INVITE_UNAVAILABLE");
      if (!isWorkspaceRole(currentInvite.role)) throw new Error("INVITE_UNAVAILABLE");
      const accepted = await tx.membership.upsert({
        where: {
          userId_workspaceId: {
            userId: req.auth!.userId,
            workspaceId: currentInvite.workspaceId,
          },
        },
        update: { role: currentInvite.role, state: "Active" },
        create: {
          userId: req.auth!.userId,
          workspaceId: currentInvite.workspaceId,
          role: currentInvite.role,
          state: "Active",
        },
      });
      await tx.invite.update({
        where: { id: currentInvite.id },
        data: {
          status: INVITE_STATUS.ACCEPTED,
          acceptedAt: new Date(),
          tokenHash: null,
        },
      });
      await tx.membershipAudit.create({
        data: {
          workspaceId: currentInvite.workspaceId,
          actorUserId: req.auth!.userId,
          targetUserId: req.auth!.userId,
          action: "invite.accepted",
          afterRole: currentInvite.role,
          detail: `Invitation ${currentInvite.id} accepted by the invited identity.`,
        },
      });
      return accepted;
    });
  } catch (error) {
    if (error instanceof Error && error.message === "INVITE_UNAVAILABLE") {
      return res.status(404).json({ error: "That invitation is invalid or no longer available." });
    }
    throw error;
  }

  return res.json({
    workspaceId: membership.workspaceId,
    role: membership.role,
  });
});

router.post("/access/invites/decline", async (req, res) => {
  if (!consumeInvitationRateLimit(`decline:${req.auth!.userId}`)) {
    return res.status(429).json({ error: "Too many invitation attempts. Try again later." });
  }
  const token = String(req.body?.token ?? "").trim();
  const declined = token ? await prisma.invite.updateMany({
    where: {
      tokenHash: hashInviteToken(token),
      status: INVITE_STATUS.PENDING,
      expiresAt: { gt: new Date() },
      email: normalizeInviteEmail(req.auth!.email),
    },
    data: {
      status: INVITE_STATUS.DECLINED,
      declinedAt: new Date(),
      tokenHash: null,
    },
  }) : { count: 0 };
  if (!declined.count) {
    return res.status(404).json({ error: "That invitation is invalid or no longer available." });
  }
  return res.status(204).end();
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
    prisma.invite.findMany({
      where: { workspaceId, status: { not: INVITE_STATUS.ACCEPTED } },
      orderBy: { createdAt: "asc" },
      take: 100,
    }),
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
    invites: invites.map((invite) => ({
      id: invite.id,
      email: invite.email,
      role: invite.role,
      status: invite.status,
      expiresAt: invite.expiresAt,
      createdAt: invite.createdAt,
      lastSentAt: invite.lastSentAt,
    })),
  });
});

const readRole = (value: unknown) => {
  if (typeof value !== "string" || !isWorkspaceRole(value)) {
    throw new Error("Invalid workspace role.");
  }
  return value;
};
const LAST_OWNER_ERROR = "A workshop must retain at least one Owner.";

router.post("/access/invites", requirePermission(PERMISSIONS.MEMBERS_MANAGE), async (req, res) => {
  if (!consumeInvitationRateLimit(`manage:${req.auth!.userId}`)) {
    return res.status(429).json({ error: "Too many invitation changes. Try again later." });
  }
  const email = normalizeInviteEmail(req.body?.email);
  if (!isValidInviteEmail(email)) return res.status(400).json({ error: "Enter a valid email address." });
  let role;
  try {
    role = readRole(req.body?.role);
  } catch {
    return res.status(400).json({ error: "Choose a valid workspace role." });
  }

  const existingUser = await prisma.user.findFirst({ where: { email }, include: { memberships: true } });
  if (existingUser?.memberships.some((entry) => entry.workspaceId === req.auth!.workspaceId && entry.state === "Active")) {
    return res.status(409).json({ error: "That person already has access." });
  }

  const token = createInviteToken();
  const expiresAt = inviteExpiry();
  const existingInvite = await prisma.invite.findUnique({
    where: { workspaceId_email: { workspaceId: req.auth!.workspaceId, email } },
  });
  const invite = await prisma.invite.upsert({
    where: { workspaceId_email: { workspaceId: req.auth!.workspaceId, email } },
    update: {
      role,
      status: INVITE_STATUS.PENDING,
      tokenHash: hashInviteToken(token),
      expiresAt,
      lastSentAt: new Date(),
      acceptedAt: null,
      cancelledAt: null,
      declinedAt: null,
      invitedByUserId: req.auth!.userId,
    },
    create: {
      email,
      role,
      workspaceId: req.auth!.workspaceId,
      status: INVITE_STATUS.PENDING,
      tokenHash: hashInviteToken(token),
      expiresAt,
      lastSentAt: new Date(),
      invitedByUserId: req.auth!.userId,
    },
  });
  const baseUrl = String(process.env.APP_BASE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
  return res.status(existingInvite ? 200 : 201).json({
    id: invite.id,
    email: invite.email,
    role: invite.role,
    status: invite.status,
    expiresAt: invite.expiresAt,
    invitationUrl: `${baseUrl}/#invite=${encodeURIComponent(token)}`,
  });
});

router.delete("/access/invites/:id", requirePermission(PERMISSIONS.MEMBERS_MANAGE), async (req, res) => {
  await prisma.invite.updateMany({
    where: {
      id: String(req.params.id),
      workspaceId: req.auth!.workspaceId,
      status: INVITE_STATUS.PENDING,
    },
    data: {
      status: INVITE_STATUS.CANCELLED,
      cancelledAt: new Date(),
      tokenHash: null,
    },
  });
  res.status(204).end();
});

router.post("/access/invites/:id/resend", requirePermission(PERMISSIONS.MEMBERS_MANAGE), async (req, res) => {
  if (!consumeInvitationRateLimit(`resend:${req.auth!.userId}`)) {
    return res.status(429).json({ error: "Too many invitation changes. Try again later." });
  }
  const invite = await prisma.invite.findFirst({
    where: {
      id: String(req.params.id),
      workspaceId: req.auth!.workspaceId,
      status: { in: [INVITE_STATUS.PENDING, INVITE_STATUS.EXPIRED, INVITE_STATUS.CANCELLED, INVITE_STATUS.DECLINED] },
    },
  });
  if (!invite) return res.status(404).json({ error: "Invitation not found." });
  const token = createInviteToken();
  const expiresAt = inviteExpiry();
  await prisma.invite.update({
    where: { id: invite.id },
    data: {
      status: INVITE_STATUS.PENDING,
      tokenHash: hashInviteToken(token),
      expiresAt,
      lastSentAt: new Date(),
      acceptedAt: null,
      cancelledAt: null,
      declinedAt: null,
      invitedByUserId: req.auth!.userId,
    },
  });
  const baseUrl = String(process.env.APP_BASE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
  return res.json({ invitationUrl: `${baseUrl}/#invite=${encodeURIComponent(token)}`, expiresAt });
});

router.post("/access/users/:id/approve", requirePermission(PERMISSIONS.MEMBERS_MANAGE), async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: String(req.params.id) } });
  if (!user) return res.status(404).json({ error: "User not found." });

  const workspaceId = req.auth!.workspaceId;
  let role;
  try {
    role = readRole(req.body?.role);
  } catch {
    return res.status(400).json({ error: "Choose a valid workspace role." });
  }
  let membership;
  try {
    membership = await prisma.$transaction(async (tx) => {
      const current = await tx.membership.findUnique({
        where: { userId_workspaceId: { userId: user.id, workspaceId } },
      });
      if (!current || current.state !== "Active") throw new Error("MEMBER_NOT_FOUND");
      if (current.role === "Owner" && role !== "Owner") {
        const ownerCount = await tx.membership.count({ where: { workspaceId, role: "Owner", state: "Active" } });
        if (ownerCount <= 1) throw new Error(LAST_OWNER_ERROR);
      }
      const membership = await tx.membership.upsert({
        where: { userId_workspaceId: { userId: user.id, workspaceId } },
        update: { role, state: "Active" },
        create: { userId: user.id, workspaceId, role, state: "Active" },
      });
      await tx.membershipAudit.create({
        data: {
          workspaceId,
          actorUserId: req.auth!.userId,
          targetUserId: user.id,
          action: "membership.role_changed",
          beforeRole: current.role,
          afterRole: role,
        },
      });
      return membership;
    });
  } catch (error) {
    if (error instanceof Error && error.message === "MEMBER_NOT_FOUND") {
      return res.status(404).json({ error: "Active workspace member not found." });
    }
    if (error instanceof Error && error.message === LAST_OWNER_ERROR) {
      return res.status(409).json({ error: LAST_OWNER_ERROR });
    }
    throw error;
  }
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
      if (!membership || membership.state !== "Active") throw new Error("MEMBER_NOT_FOUND");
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
      await tx.membershipAudit.create({
        data: {
          workspaceId: req.auth!.workspaceId,
          actorUserId: req.auth!.userId,
          targetUserId: user.id,
          action: "membership.removed",
          beforeRole: membership?.role,
        },
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message === LAST_OWNER_ERROR) {
      return res.status(409).json({ error: LAST_OWNER_ERROR });
    }
    if (error instanceof Error && error.message === "MEMBER_NOT_FOUND") {
      return res.status(404).json({ error: "Active workspace member not found." });
    }
    throw error;
  }
  return res.status(204).end();
});

export default router;
