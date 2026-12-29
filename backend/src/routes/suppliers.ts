import { Router } from "express";
import prisma from "../prisma.js";

const router = Router();

router.get("/", async (req, res) => {
  const suppliers = await prisma.supplier.findMany({
    where: { workspaceId: req.auth!.workspaceId },
    include: { purchases: { where: { workspaceId: req.auth!.workspaceId } } },
  });
  res.json(suppliers);
});

router.post("/", async (req, res) => {
  const { name, websiteUrl, contactEmail, contactPhone, notes } = req.body || {};

  const supplier = await prisma.supplier.create({
    data: {
      workspaceId: req.auth!.workspaceId,
      name: String(name || "").trim(),
      websiteUrl: String(websiteUrl || "").trim(),
      contactEmail: String(contactEmail || "").trim(),
      contactPhone: String(contactPhone || "").trim(),
      notes: String(notes || "").trim(),
    },
    include: { purchases: true },
  });

  res.status(201).json(supplier);
});

router.put("/:id", async (req, res) => {
  const { id } = req.params;
  const { name, websiteUrl, contactEmail, contactPhone, notes } = req.body || {};

  try {
    const existing = await prisma.supplier.findFirst({ where: { id, workspaceId: req.auth!.workspaceId } });
    if (!existing) return res.status(404).json({ error: "Supplier not found" });
    const supplier = await prisma.supplier.update({
      where: { id: existing.id },
      data: {
        name: String(name || "").trim(),
        websiteUrl: String(websiteUrl || "").trim(),
        contactEmail: String(contactEmail || "").trim(),
        contactPhone: String(contactPhone || "").trim(),
        notes: String(notes || "").trim(),
      },
      include: { purchases: true },
    });

    res.json(supplier);
  } catch (_error) {
    res.status(404).json({ error: "Supplier not found" });
  }
});

router.delete("/:id", async (req, res) => {
  const { id } = req.params;

  try {
    const existing = await prisma.supplier.findFirst({ where: { id, workspaceId: req.auth!.workspaceId } });
    if (!existing) return res.status(404).json({ error: "Supplier not found" });
    await prisma.$transaction(async (tx) => {
      await tx.materialPurchase.deleteMany({ where: { supplierId: id, workspaceId: req.auth!.workspaceId } });
      await tx.supplier.delete({ where: { id: existing.id } });
    });
    res.status(204).send();
  } catch (_error) {
    res.status(404).json({ error: "Supplier not found" });
  }
});

router.get("/:id/purchases", async (req, res) => {
  const { id } = req.params;
  const supplier = await prisma.supplier.findFirst({ where: { id, workspaceId: req.auth!.workspaceId } });
  if (!supplier) return res.status(404).json({ error: "Supplier not found" });
  const purchases = await prisma.materialPurchase.findMany({
    where: { supplierId: id, workspaceId: req.auth!.workspaceId },
    orderBy: { purchasedAt: "desc" },
  });
  res.json(purchases);
});

router.post("/:id/purchases", async (req, res) => {
  const { id } = req.params;
  const { materialName, quantityKg, totalCost, purchasedAt, notes } = req.body || {};

  try {
    const supplier = await prisma.supplier.findFirst({ where: { id, workspaceId: req.auth!.workspaceId } });
    if (!supplier) return res.status(404).json({ error: "Supplier not found" });
    const purchase = await prisma.materialPurchase.create({
      data: {
        workspaceId: req.auth!.workspaceId,
        supplierId: id,
        materialName: String(materialName || "").trim(),
        quantityKg: Number(quantityKg || 0),
        totalCost: Number(totalCost || 0),
        purchasedAt: purchasedAt ? new Date(String(purchasedAt)) : new Date(),
        notes: String(notes || "").trim(),
      },
    });

    res.status(201).json(purchase);
  } catch (_error) {
    res.status(404).json({ error: "Supplier not found" });
  }
});

export default router;
