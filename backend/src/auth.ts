import type { RequestHandler } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import prisma from "./prisma.js";
import {
  createAuthMiddleware,
  WorkspaceSelectionRequiredError,
  WorkspaceCreationAvailableError,
  type AuthContext,
  type MemberResolver,
  type TokenClaims,
  type TokenVerifier,
} from "./authMiddleware.js";
import { permissionsForRole } from "./permissions.js";

export { createAuthMiddleware };

const emailList = (value: string | undefined) => (value ?? "").split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean);

// The super admin is assigned by email in SUPER_ADMIN_EMAILS (server setting, not editable from the app).
export const isSuperAdminEmail = (email: string, env: NodeJS.ProcessEnv = process.env) =>
  !!email && emailList(env.SUPER_ADMIN_EMAILS).includes(email);

// Bootstrap access is compatible only with an unambiguous single workspace.
export const getBootstrapWorkspace = async () => {
  const workspaces = await prisma.workspace.findMany({ orderBy: { createdAt: "asc" }, take: 2 });
  if (workspaces.length > 1) throw new Error("Workspace bootstrap requires exactly one workspace.");
  return workspaces[0] ?? prisma.workspace.create({ data: { name: "My Workshop" } });
};

// Verifies Microsoft Entra External ID access/ID tokens against the tenant's published signing keys.
export const createEntraVerifier = (env: NodeJS.ProcessEnv = process.env): TokenVerifier | null => {
  const issuer = env.ENTRA_ISSUER;
  const jwksUri = env.ENTRA_JWKS_URI;
  const audience = env.ENTRA_CLIENT_ID;
  if (!issuer || !jwksUri || !audience) return null;

  const keys = createRemoteJWKSet(new URL(jwksUri));
  return async (token) => {
    const { payload } = await jwtVerify(token, keys, { issuer, audience });
    const email = String(payload.email ?? payload.preferred_username ?? "").trim().toLowerCase();
    return { subject: String(payload.sub ?? ""), email, name: String(payload.name ?? "") };
  };
};

// Access is by invitation or approval: unknown users are signed in but get no workspace until invited.
export const resolveMemberFromDatabase: MemberResolver = async (claims, workspaceSelector) => {
  if (!claims.subject) return null;

  const existingUser = await prisma.user.findUnique({ where: { subject: claims.subject } });
  const user = await prisma.user.upsert({
    where: { subject: claims.subject },
    update: { email: claims.email, name: claims.name },
    create: { subject: claims.subject, email: claims.email, name: claims.name },
  });

  const isSuperAdmin = isSuperAdminEmail(claims.email);
  const toContext = (membership: { id: string; workspaceId: string; role: string }): AuthContext => ({
    userId: user.id,
    workspaceId: membership.workspaceId,
    membershipId: membership.id,
    role: membership.role,
    permissions: permissionsForRole(membership.role),
    email: claims.email,
    isSuperAdmin,
  });

  if (claims.email) {
    const invite = await prisma.invite.findUnique({ where: { email: claims.email } });
    if (invite) {
      await prisma.$transaction([
        prisma.membership.upsert({
          where: { userId_workspaceId: { userId: user.id, workspaceId: invite.workspaceId } },
          update: { role: invite.role, state: "Active" },
          create: { userId: user.id, workspaceId: invite.workspaceId, role: invite.role, state: "Active" },
        }),
        prisma.invite.delete({ where: { id: invite.id } }),
      ]);
    }
  }

  const memberships = await prisma.membership.findMany({
    where: { userId: user.id, state: "Active" },
    include: { workspace: { select: { id: true, name: true } } },
    orderBy: { createdAt: "asc" },
  });
  if (workspaceSelector) {
    const selected = memberships.find((membership) => membership.workspaceId === workspaceSelector);
    return selected ? toContext(selected) : null;
  }
  if (memberships.length === 1) return toContext(memberships[0]);
  if (memberships.length > 1) {
    throw new WorkspaceSelectionRequiredError(
      memberships.map((membership) => ({
        id: membership.workspaceId,
        name: membership.workspace.name,
        role: membership.role,
      })),
    );
  }
  if (!claims.email) return null;

  // Configured owners are bootstrap identities, not permanent access grants.
  // Once the user row exists, removing its membership is authoritative.
  if (!existingUser && (isSuperAdmin || emailList(process.env.OWNER_EMAILS).includes(claims.email))) {
    const workspace = await getBootstrapWorkspace();
    const membership = await prisma.membership.create({ data: { userId: user.id, workspaceId: workspace.id, role: "Owner" } });
    return toContext(membership);
  }

  throw new WorkspaceCreationAvailableError({
    userId: user.id,
    email: claims.email,
    isSuperAdmin,
  });
};

export const isAuthDisabled = (env: NodeJS.ProcessEnv = process.env) =>
  env.AUTH_DISABLED === "true" && env.NODE_ENV !== "production";

export const authGate = (publicPaths: string[] = []): RequestHandler => {
  if (isAuthDisabled()) {
    console.warn("AUTH_DISABLED=true: all routes are unauthenticated. Never use this outside local development.");
    return async (req, res, next) => {
      try {
        const selector = String(req.header("X-Workspace-Id") ?? "").trim();
        const workspaces = await prisma.workspace.findMany({ orderBy: { createdAt: "asc" } });
        if (workspaces.length === 0 && !selector) {
          const created = await getBootstrapWorkspace();
          workspaces.push(created);
        }
        const localUser = await prisma.user.upsert({
          where: { subject: "local-dev" },
          update: {},
          create: { subject: "local-dev", email: "dev@localhost", name: "Local developer" },
        });
        await Promise.all(workspaces.map((candidate) => prisma.membership.upsert({
          where: { userId_workspaceId: { userId: localUser.id, workspaceId: candidate.id } },
          update: { state: "Active", role: "Owner" },
          create: { userId: localUser.id, workspaceId: candidate.id, state: "Active", role: "Owner" },
        })));
        const workspace = selector
          ? workspaces.find((candidate) => candidate.id === selector)
          : workspaces.length === 1 ? workspaces[0] : undefined;
        if (!workspace) {
          if (!selector && workspaces.length > 1) {
            throw new WorkspaceSelectionRequiredError(workspaces.map((candidate) => ({
              id: candidate.id,
              name: candidate.name,
              role: "Owner",
            })));
          }
          res.status(403).json({
            error: "The selected workspace is no longer available to your account.",
            code: "WORKSPACE_ACCESS_DENIED",
          });
          return;
        }
        req.auth = {
          userId: localUser.id,
          workspaceId: workspace.id,
          membershipId: "local-dev",
          role: "Owner",
          permissions: permissionsForRole("Owner"),
          email: "dev@localhost",
          isSuperAdmin: true,
        };
        next();
      } catch (error) {
        if (error instanceof WorkspaceSelectionRequiredError) {
          res.status(409).json({
            error: error.message,
            code: "WORKSPACE_SELECTION_REQUIRED",
            workspaces: error.workspaces,
          });
          return;
        }
        next(error);
      }
    };
  }
  return createAuthMiddleware({ verify: createEntraVerifier(), resolveMember: resolveMemberFromDatabase, publicPaths });
};
