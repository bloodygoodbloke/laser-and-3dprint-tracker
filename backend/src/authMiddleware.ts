import type { NextFunction, Request, RequestHandler, Response } from "express";
import { permissionsForRole, type WorkspacePermission } from "./permissions.js";

export interface AuthContext {
  userId: string;
  workspaceId: string;
  membershipId: string;
  role: string;
  permissions: readonly WorkspacePermission[];
  email: string;
  isSuperAdmin: boolean;
}

export interface TokenClaims {
  subject: string;
  email: string;
  name: string;
}

export type TokenVerifier = (token: string) => Promise<TokenClaims>;
export type MemberResolver = (
  claims: TokenClaims,
  workspaceSelector?: string,
  identityIntent?: "member" | "invite",
) => Promise<AuthContext | null>;

export class WorkspaceSelectionRequiredError extends Error {
  constructor(public readonly workspaces: Array<{ id: string; name: string; role: string }>) {
    super("Select a workspace to continue.");
    this.name = "WorkspaceSelectionRequiredError";
  }
}

export class WorkspaceCreationAvailableError extends Error {
  constructor(public readonly identity: Pick<AuthContext, "userId" | "email" | "isSuperAdmin">) {
    super("Create a workspace to continue.");
    this.name = "WorkspaceCreationAvailableError";
  }
}

declare module "express-serve-static-core" {
  interface Request {
    auth?: AuthContext;
  }
}

interface AuthOptions {
  verify: TokenVerifier | null;
  resolveMember: MemberResolver;
  // Paths (relative to the mount point) that stay public, such as health checks.
  publicPaths?: string[];
}

export const createAuthMiddleware = ({ verify, resolveMember, publicPaths = [] }: AuthOptions): RequestHandler => {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (req.method === "OPTIONS" || (req.method === "GET" && publicPaths.includes(req.path))) return next();

    if (!verify) {
      return res.status(503).json({ error: "Authentication is not configured on this server." });
    }

    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) return res.status(401).json({ error: "Sign in required." });

    let claims: TokenClaims;
    try {
      claims = await verify(token);
    } catch (error) {
      console.warn("Token rejected:", error instanceof Error ? error.message : "unknown error");
      return res.status(401).json({ error: "Invalid or expired sign-in." });
    }

    try {
      const selector = String(req.header("X-Workspace-Id") ?? "").trim() || undefined;
      const path = req.path.replace(/\/+$/, "");
      const isInviteAction = req.method === "POST" && (
        path === "/access/invites/accept"
        || path === "/access/invites/decline"
      );
      const context = await resolveMember(claims, selector, isInviteAction ? "invite" : "member");
      if (!context) {
        if (selector) {
          return res.status(403).json({
            error: "The selected workspace is no longer available to your account.",
            code: "WORKSPACE_ACCESS_DENIED",
          });
        }
        return res.status(403).json({ error: "Your account is awaiting approval or an invitation." });
      }
      if (context.role !== "Owner" && context.role !== "Staff" && context.role !== "Invitee") {
        return res.status(403).json({ error: "A valid workspace role is required." });
      }
      req.auth = context;
      return next();
    } catch (error) {
      if (error instanceof WorkspaceSelectionRequiredError) {
        return res.status(409).json({
          error: error.message,
          code: "WORKSPACE_SELECTION_REQUIRED",
          workspaces: error.workspaces,
        });
      }
      if (error instanceof WorkspaceCreationAvailableError) {
        if (req.method === "POST" && req.path.replace(/\/$/, "") === "/workspaces") {
          req.auth = {
            ...error.identity,
            workspaceId: "",
            membershipId: "",
            role: "WorkspaceCreator",
            permissions: [],
          };
          return next();
        }
        return res.status(403).json({
          error: error.message,
          code: "WORKSPACE_CREATION_AVAILABLE",
        });
      }
      console.error("Authorization lookup failed", error instanceof Error ? error.message : error);
      return res.status(500).json({ error: "Could not verify access." });
    }
  };
};

export const requirePermission = (permission: WorkspacePermission): RequestHandler => (req, res, next) => {
  const permissions = req.auth?.permissions ?? permissionsForRole(req.auth?.role ?? "");
  if (!permissions.includes(permission)) {
    return res.status(403).json({ error: "Workspace permission denied.", permission });
  }
  return next();
};
