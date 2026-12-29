import prisma from "./prisma.js";

export class WorkspaceAccessError extends Error {
  constructor(message = "Workspace record not found.") {
    super(message);
    this.name = "WorkspaceAccessError";
  }
}

export const requireWorkspaceRecords = async (
  model: "material" | "job" | "customer" | "supplier" | "bambuDevice",
  ids: unknown[],
  workspaceId: string,
) => {
  const uniqueIds = [...new Set(ids.map((id) => String(id || "").trim()).filter(Boolean))];
  if (!uniqueIds.length) return;
  const where = { id: { in: uniqueIds }, workspaceId };
  const records = await (() => {
    if (model === "material") return prisma.material.findMany({ where, select: { id: true } });
    if (model === "job") return prisma.job.findMany({ where, select: { id: true } });
    if (model === "customer") return prisma.customer.findMany({ where, select: { id: true } });
    if (model === "supplier") return prisma.supplier.findMany({ where, select: { id: true } });
    return prisma.bambuDevice.findMany({ where, select: { id: true } });
  })();
  if (records.length !== uniqueIds.length) throw new WorkspaceAccessError();
};
