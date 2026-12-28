import { Router } from "express";
import prisma from "../prisma.js";

const router = Router();

const fields = (payload: Record<string, unknown>) => ({
  name: String(payload.name || "").trim(),
  companyName: String(payload.companyName || "").trim(),
  address: String(payload.address || "").trim(),
  email: String(payload.email || "").trim(),
  phone: String(payload.phone || "").trim(),
  notes: String(payload.notes || "").trim(),
});

router.get("/", async (req, res) => {
  const customers = await prisma.customer.findMany({
    where: { workspaceId: req.auth!.workspaceId },
    orderBy: { name: "asc" },
  });
  res.json(customers);
});

router.post("/", async (req, res) => {
  const data = fields(req.body || {});
  if (!data.name) return res.status(400).json({ error: "Customer name is required" });
  const workspaceId = req.auth!.workspaceId;
  const existing = await prisma.customer.findMany({ where: { workspaceId }, select: { name: true } });
  if (existing.some((customer) => customer.name.trim().toLowerCase() === data.name.toLowerCase())) {
    return res.status(409).json({ error: "A customer with this name already exists" });
  }
  const customer = await prisma.$transaction(async (tx) => {
    const created = await tx.customer.create({ data: { ...data, workspaceId } });
    if (typeof req.body?.jobId === "string") {
      await tx.job.updateMany({
        where: { id: req.body.jobId, workspaceId, customerId: null },
        data: { customerId: created.id, customer: created.name },
      });
    }
    return created;
  });
  res.status(201).json(customer);
});

router.put("/:id", async (req, res) => {
  const workspaceId = req.auth!.workspaceId;
  const existing = await prisma.customer.findFirst({ where: { id: req.params.id, workspaceId } });
  if (!existing) return res.status(404).json({ error: "Customer not found" });
  const data = fields(req.body || {});
  if (!data.name) return res.status(400).json({ error: "Customer name is required" });
  const others = await prisma.customer.findMany({ where: { workspaceId, id: { not: existing.id } }, select: { name: true } });
  if (data.name.toLowerCase() !== existing.name.trim().toLowerCase() && others.some((customer) => customer.name.trim().toLowerCase() === data.name.toLowerCase())) {
    return res.status(409).json({ error: "A customer with this name already exists" });
  }
  const [customer] = await prisma.$transaction([
    prisma.customer.update({ where: { id: existing.id, workspaceId }, data }),
    prisma.job.updateMany({ where: { workspaceId, customerId: existing.id }, data: { customer: data.name } }),
  ]);
  res.json(customer);
});

router.delete("/:id", async (req, res) => {
  const result = await prisma.customer.updateMany({
    where: { id: req.params.id, workspaceId: req.auth!.workspaceId, archivedAt: null },
    data: { archivedAt: new Date() },
  });
  if (!result.count) return res.status(404).json({ error: "Customer not found" });
  res.status(204).send();
});

router.get("/:id/orders", async (req, res) => {
  const workspaceId = req.auth!.workspaceId;
  const customer = await prisma.customer.findFirst({ where: { id: req.params.id, workspaceId } });
  if (!customer) return res.status(404).json({ error: "Customer not found" });
  const jobs = await prisma.job.findMany({
    where: { workspaceId, customerId: customer.id },
    orderBy: { createdAt: "desc" },
    include: { cost: true, materials: true },
  });
  res.json({ customer, jobs });
});

export default router;
