import { createHash, randomBytes } from "node:crypto";

export const INVITE_STATUS = {
  PENDING: "Pending",
  ACCEPTED: "Accepted",
  CANCELLED: "Cancelled",
  DECLINED: "Declined",
  EXPIRED: "Expired",
} as const;

export const normalizeInviteEmail = (value: unknown) =>
  String(value ?? "").trim().toLowerCase();

export const isValidInviteEmail = (value: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

export const hashInviteToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export const createInviteToken = () => randomBytes(32).toString("base64url");

export const inviteExpiry = (now = new Date()) => {
  const configuredHours = Number(process.env.INVITE_TTL_HOURS || 168);
  const hours = Number.isFinite(configuredHours)
    ? Math.min(24 * 30, Math.max(1, Math.floor(configuredHours)))
    : 168;
  return new Date(now.getTime() + hours * 60 * 60 * 1000);
};

export const inviteIsExpired = (invite: { status: string; expiresAt: Date | null }, now = new Date()) =>
  invite.status !== INVITE_STATUS.PENDING
  || !invite.expiresAt
  || invite.expiresAt.getTime() <= now.getTime();
