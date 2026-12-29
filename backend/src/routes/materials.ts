import { Router } from "express";
import prisma from "../prisma.js";
import { requirePermission } from "../authMiddleware.js";
import { PERMISSIONS } from "../permissions.js";

const router = Router();

router.get("/", async (req, res) => {
  const materials = await prisma.material.findMany({
    where: { workspaceId: req.auth!.workspaceId },
    include: { jobs: { where: { workspaceId: req.auth!.workspaceId } } },
  });
  res.json(materials);
});

router.post("/", async (req, res) => {
  const { name, type, unit, color, costPerUnit, stockLevel, reorderThreshold } = req.body;

  const material = await prisma.material.create({
    data: {
      workspaceId: req.auth!.workspaceId,
      name,
      type,
      unit,
      color: color || "",
      costPerUnit: Number(costPerUnit || 0),
      stockLevel: Number(stockLevel || 0),
      reorderThreshold: Number(reorderThreshold || 0),
    },
    include: { jobs: true },
  });

  res.status(201).json(material);
});

router.post("/import-csv", requirePermission(PERMISSIONS.BACKUPS_MANAGE), async (req, res) => {
  const payload = req.body || {};
  const importedMaterials = Array.isArray(payload.materials) ? payload.materials : [];

  let created = 0;
  let updated = 0;

  for (const rawMaterial of importedMaterials) {
    const name = String(rawMaterial?.name || "").trim();
    if (!name) continue;

    const type = String(rawMaterial?.type || "Other").trim() || "Other";
    const unit = String(rawMaterial?.unit || "g").trim() || "g";
    const color = String(rawMaterial?.color || "").trim();
    const costPerUnit = Number(rawMaterial?.costPerUnit || 0);
    const stockLevel = Number(rawMaterial?.stockLevel || 0);
    const reorderThreshold = Number(rawMaterial?.reorderThreshold || 0);

    const existing = await prisma.material.findFirst({
      where: { workspaceId: req.auth!.workspaceId, name, type, unit, color },
    });

    if (existing) {
      await prisma.material.update({
        where: { id: existing.id },
        data: { costPerUnit, stockLevel, reorderThreshold },
      });
      updated += 1;
      continue;
    }

    await prisma.material.create({
      data: {
        workspaceId: req.auth!.workspaceId,
        name,
        type,
        unit,
        color,
        costPerUnit,
        stockLevel,
        reorderThreshold,
      },
    });
    created += 1;
  }

  res.json({ imported: importedMaterials.length, created, updated });
});

router.get("/:id", async (req, res) => {
  const { id } = req.params;
  const material = await prisma.material.findFirst({
    where: { id, workspaceId: req.auth!.workspaceId },
    include: { jobs: { where: { workspaceId: req.auth!.workspaceId } } },
  });

  if (!material) {
    return res.status(404).json({ error: "Material not found" });
  }

  res.json(material);
});

router.put("/:id", async (req, res) => {
  const { id } = req.params;
  const { name, type, unit, color, costPerUnit, stockLevel, reorderThreshold } = req.body;

  try {
    const existing = await prisma.material.findFirst({ where: { id, workspaceId: req.auth!.workspaceId } });
    if (!existing) return res.status(404).json({ error: "Material not found" });
    const material = await prisma.material.update({
      where: { id: existing.id },
      data: {
        name,
        type,
        unit,
        color: color || "",
        costPerUnit: Number(costPerUnit || 0),
        stockLevel: Number(stockLevel || 0),
        reorderThreshold: Number(reorderThreshold || 0),
      },
      include: { jobs: true },
    });

    res.json(material);
  } catch (error) {
    res.status(404).json({ error: "Material not found" });
  }
});

router.delete("/:id", async (req, res) => {
  const { id } = req.params;

  try {
    const existing = await prisma.material.findFirst({ where: { id, workspaceId: req.auth!.workspaceId } });
    if (!existing) return res.status(404).json({ error: "Material not found" });
    await prisma.material.delete({ where: { id: existing.id } });
    res.status(204).send();
  } catch (error) {
    res.status(404).json({ error: "Material not found" });
  }
});

router.post("/backup", requirePermission(PERMISSIONS.BACKUPS_MANAGE), async (req, res) => {
  const { jobs = [], materials = [] } = req.body || {};

  const workspaceId = req.auth!.workspaceId;
  await prisma.jobMaterial.deleteMany({ where: { workspaceId } });
  await prisma.jobCost.deleteMany({ where: { workspaceId } });
  await prisma.bambuMachineStatus.updateMany({ where: { workspaceId, jobId: { not: null } }, data: { jobId: null } });
  await prisma.bambuEvent.updateMany({ where: { workspaceId, jobId: { not: null } }, data: { jobId: null } });
  await prisma.bambuUsageLog.updateMany({ where: { workspaceId, jobId: { not: null } }, data: { jobId: null } });
  await prisma.bambuFailureLog.updateMany({ where: { workspaceId, jobId: { not: null } }, data: { jobId: null } });
  await prisma.job.deleteMany({ where: { workspaceId } });
  await prisma.material.deleteMany({ where: { workspaceId } });

  for (const material of materials) {
    await prisma.material.create({
      data: {
        workspaceId: req.auth!.workspaceId,
        name: material.name,
        type: material.type,
        unit: material.unit,
        color: material.color || "",
        costPerUnit: Number(material.costPerUnit || 0),
        stockLevel: Number(material.stockLevel || 0),
        reorderThreshold: Number(material.reorderThreshold || 0),
      },
    });
  }

  for (const job of jobs) {
    await prisma.job.create({
      data: {
        workspaceId: req.auth!.workspaceId,
        jobNumber: job.jobNumber || `JOB-${String((jobs as Array<any>).indexOf(job) + 1).padStart(4, "0")}`,
        name: job.name,
        customer: job.customer,
        machineType: job.machineType,
        estTimeMinutes: Number(job.estTimeMinutes || 0),
        itemCount: Math.max(1, Math.floor(Number(job.itemCount) || 1)),
        status: job.status,
      },
    });
  }

  res.json({ restored: true });
});

router.post("/seed", requirePermission(PERMISSIONS.BACKUPS_MANAGE), async (req, res) => {
  const starterMaterials = [
    { name: "PLA", type: "Filament", unit: "g", color: "Red", costPerUnit: 0.025, stockLevel: 1000, reorderThreshold: 200 },
    { name: "PLA", type: "Filament", unit: "g", color: "Blue", costPerUnit: 0.025, stockLevel: 1000, reorderThreshold: 200 },
    { name: "PLA", type: "Filament", unit: "g", color: "White", costPerUnit: 0.025, stockLevel: 1000, reorderThreshold: 200 },
    { name: "PLA", type: "Filament", unit: "g", color: "Black", costPerUnit: 0.025, stockLevel: 1000, reorderThreshold: 200 },
    { name: "PETG", type: "Filament", unit: "g", color: "Red", costPerUnit: 0.03, stockLevel: 1000, reorderThreshold: 200 },
    { name: "PETG", type: "Filament", unit: "g", color: "Blue", costPerUnit: 0.03, stockLevel: 1000, reorderThreshold: 200 },
    { name: "PETG", type: "Filament", unit: "g", color: "White", costPerUnit: 0.03, stockLevel: 1000, reorderThreshold: 200 },
    { name: "PETG", type: "Filament", unit: "g", color: "Black", costPerUnit: 0.03, stockLevel: 1000, reorderThreshold: 200 },
  ];

  let createdCount = 0;
  for (const material of starterMaterials) {
    const existing = await prisma.material.findFirst({
      where: {
        workspaceId: req.auth!.workspaceId,
        name: material.name,
        type: material.type,
        unit: material.unit,
        color: material.color,
      },
    });
    if (existing) continue;
    await prisma.material.create({ data: { ...material, workspaceId: req.auth!.workspaceId } });
    createdCount += 1;
  }

  res.json({ created: createdCount });
});

export default router;
