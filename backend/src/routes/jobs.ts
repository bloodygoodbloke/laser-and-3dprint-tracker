import { Router } from "express";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import prisma from "../prisma.js";
import { uploadSingleFile } from "../upload.js";
import { storage, contentTypeForName, STORED_FILE_URL_PREFIX } from "../storage/index.js";
import { UploadValidationError, validateUploadedFile } from "../uploadValidation.js";
import { normalizeStoredMinutes } from "../printTime.js";
import { parseSupportedModelUrl, resolveSourceImageUrl } from "./model-metadata.js";
import { requireWorkspaceRecords, WorkspaceAccessError } from "../workspaceScope.js";

const router = Router();
const findCustomerId = async (workspaceId: string, value: unknown) => {
  const name = String(value || "").trim().toLowerCase();
  if (!name) return null;
  const customers = await prisma.customer.findMany({
    where: { workspaceId, archivedAt: null },
    select: { id: true, name: true },
  });
  const matches = customers.filter((customer) => customer.name.trim().toLowerCase() === name);
  return matches.length === 1 ? matches[0].id : null;
};
const normalizeItemCount = (value: unknown) => {
  const count = Number(value);
  return Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 1;
};

const toRecord = (value: unknown): Record<string, any> => {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, any> : {};
    } catch (_error) {
      return {};
    }
  }
  if (typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, any>;
  }
  return {};
};

const JOB_NUMBER_PATTERN = /^JOB-(\d+)$/;
const formatJobNumber = (n: number) => `JOB-${String(n).padStart(4, "0")}`;

// Next number is one above the highest existing JOB-####, so deleting jobs never causes a collision.
const getNextJobSequence = async (workspaceId: string) => {
  const existing = await prisma.job.findMany({ where: { workspaceId, jobNumber: { startsWith: "JOB-" } }, select: { jobNumber: true } });
  return existing.reduce((max, row) => {
    const match = JOB_NUMBER_PATTERN.exec(row.jobNumber);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0) + 1;
};

const isUniqueConstraintError = (error: unknown) => (error as { code?: string } | null)?.code === "P2002";

const isSourceUrlCompatibilityError = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error || "");
  return message.includes("sourceUrl") && (
    message.includes("Unknown arg")
    || message.includes("Unknown argument")
    || message.includes("no such column")
    || message.includes("has no column")
  );
};

const isBillingSettingsCompatibilityError = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error || "");
  return message.includes("BillingSetting") && (
    message.includes("no such column")
    || message.includes("does not exist")
    || message.includes("Unknown arg")
    || message.includes("Unknown argument")
  );
};

router.get("/", async (req, res) => {
  const jobs = await prisma.job.findMany({
    where: { workspaceId: req.auth!.workspaceId },
    include: {
      materials: { where: { workspaceId: req.auth!.workspaceId }, include: { material: true } },
      cost: true,
    },
  });
  res.json(jobs);
});

router.post("/", async (req, res) => {
  const workspaceId = req.auth!.workspaceId;
  const { name, customer, machineType, estTimeMinutes, machineRunTimeMinutes, setupTimeMinutes, postProcessingMinutes, labourTimeMinutes, itemCount, status, jobNumber, materials = [] } = req.body;
  const customerId = await findCustomerId(workspaceId, customer);
  const { isRush, isSetupFee, isDelivery, setupFee, deliveryCharge, paymentStatus, depositPaidAmount, dueDate, queuePosition, qaChecklist, qaPassed, reworkCost, reworkNotes, failureReason, failureWasteGrams, failureCost, sourceUrl } = req.body;
  try {
    await requireWorkspaceRecords("material", materials.map((entry: any) => entry.materialId), workspaceId);
  } catch (error) {
    if (error instanceof WorkspaceAccessError) return res.status(400).json({ error: "One or more materials are invalid for this workspace." });
    throw error;
  }

  let normalizedEstTime: number;
  let normalizedRunTime: number;
  try {
    normalizedEstTime = normalizeStoredMinutes(estTimeMinutes);
    normalizedRunTime = normalizeStoredMinutes(machineRunTimeMinutes ?? estTimeMinutes);
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Invalid print time" });
  }

  const suppliedJobNumber = String(jobNumber || "").trim();

  const normalizedSetup = Number(setupTimeMinutes ?? 0);
  const normalizedPost = Number(postProcessingMinutes ?? 0);
  const normalizedLabour = Number(labourTimeMinutes ?? normalizedSetup) + normalizedPost;

  const buildBaseData = (generatedNumber: string) => ({
    workspaceId,
    jobNumber: generatedNumber,
    name,
    customer,
    customerId,
    sourceUrl: String(sourceUrl || ""),
    machineType,
    estTimeMinutes: normalizedEstTime,
    machineRunTimeMinutes: normalizedRunTime,
    setupTimeMinutes: normalizedSetup,
    postProcessingMinutes: normalizedPost,
    labourTimeMinutes: normalizedLabour,
    itemCount: normalizeItemCount(itemCount),
    dueDate: dueDate ? new Date(String(dueDate)) : null,
    queuePosition: Number(queuePosition || 0),
    qaChecklist: JSON.stringify(Array.isArray(qaChecklist) ? qaChecklist : []),
    qaPassed: Boolean(qaPassed),
    reworkCost: Number(reworkCost || 0),
    reworkNotes: String(reworkNotes || ""),
    setupFee: Math.max(0, Number(setupFee || 0)),
    deliveryCharge: Math.max(0, Number(deliveryCharge || 0)),
    failureReason: String(failureReason || ""),
    failureWasteGrams: Number(failureWasteGrams || 0),
    failureCost: Number(failureCost || 0),
    isRush: Boolean(isRush),
    isSetupFee: Boolean(isSetupFee),
    isDelivery: Boolean(isDelivery),
    paymentStatus: String(paymentStatus || "Unpaid"),
    depositPaidAmount: Number(depositPaidAmount || 0),
    status: status || "Pending",
    materials: {
      create: materials.map((entry: any) => ({
        workspaceId,
        materialId: entry.materialId,
        usageQuantity: Number(entry.usageQuantity || 0),
        usageUnit: entry.usageUnit || entry.material?.unit || "g",
        usageUnitCost: Number(entry.usageUnitCost || 0),
      })),
    },
  });

  const createWithData = async (data: ReturnType<typeof buildBaseData>) => {
    try {
      return await prisma.job.create({
        data,
        include: { materials: { include: { material: true } }, cost: true },
      });
    } catch (error) {
      if (!isSourceUrlCompatibilityError(error)) {
        throw error;
      }
      const fallbackNotes = [String(reworkNotes || ""), sourceUrl ? `Source URL: ${String(sourceUrl)}` : ""].filter(Boolean).join("\n");
      return await prisma.job.create({
        data: { ...data, reworkNotes: fallbackNotes } as any,
        include: { materials: { include: { material: true } }, cost: true },
      });
    }
  };

  let job;
  try {
    if (suppliedJobNumber) {
      job = await createWithData(buildBaseData(suppliedJobNumber));
    } else {
      let sequence = await getNextJobSequence(workspaceId);
      for (let attempt = 0; !job; attempt += 1) {
        try {
          job = await createWithData(buildBaseData(formatJobNumber(sequence)));
        } catch (error) {
          // Another request took this number between lookup and insert; try the next one.
          if (!isUniqueConstraintError(error) || attempt >= 4) throw error;
          sequence += 1;
        }
      }
    }
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return res.status(409).json({ error: `Job number ${suppliedJobNumber || ""} already exists.`.replace("  ", " ") });
    }
    console.error("Failed to create job", error);
    return res.status(500).json({ error: "Failed to create job" });
  }

  res.status(201).json(job);
});

router.post('/:id/upload', uploadSingleFile, async (req, res) => {
  const id = String(req.params.id || "");
  const workspaceId = req.auth!.workspaceId;
  if (!req.file) return res.status(400).json({ error: "Choose a file to upload." });

  let extension: string;
  try {
    extension = validateUploadedFile(req.file.originalname, req.file.buffer);
  } catch (error) {
    if (error instanceof UploadValidationError) return res.status(400).json({ error: error.message });
    throw error;
  }

  const existingJob = await prisma.job.findFirst({
    where: { id, workspaceId },
    select: { id: true, fileAsset: true },
  });
  if (!existingJob) return res.status(404).json({ error: "Job not found." });

  const assetId = existingJob.fileAsset?.id || randomUUID();
  const storageKey = `workspaces/${workspaceId}/files/${assetId}/${randomUUID()}${extension}`;
  const publicPath = `${STORED_FILE_URL_PREFIX}${assetId}${extension}`;
  const checksum = createHash("sha256").update(req.file.buffer).digest("hex");
  const oldStorageKey = existingJob.fileAsset?.storageKey;

  try {
    await storage.put(storageKey, req.file.buffer, contentTypeForName(storageKey));
  } catch (error) {
    console.error(`[storage] upload to ${storage.provider} (${storage.location}) failed`, error);
    return res.status(502).json({ error: "The file could not be saved to storage." });
  }
  try {
    const job = await prisma.$transaction(async (tx) => {
      await tx.fileAsset.upsert({
        where: { jobId: existingJob.id },
        update: {
          storageKey,
          originalName: req.file!.originalname,
          contentType: contentTypeForName(storageKey),
          sizeBytes: req.file!.size,
          checksum,
        },
        create: {
          id: assetId,
          workspaceId,
          jobId: existingJob.id,
          storageKey,
          originalName: req.file!.originalname,
          contentType: contentTypeForName(storageKey),
          sizeBytes: req.file!.size,
          checksum,
        },
      });
      return tx.job.update({ where: { id: existingJob.id }, data: { filePath: publicPath } });
    });
    if (oldStorageKey && oldStorageKey !== storageKey) {
      await storage.delete(oldStorageKey).catch((cleanupError) => console.error("[storage] old file cleanup failed", cleanupError));
    }
    console.log(`[storage] job ${id} now references ${publicPath}`);
    return res.json(job);
  } catch (error) {
    await storage.delete(storageKey).catch((cleanupError) => console.error("[storage] cleanup failed", cleanupError));
    if ((error as { code?: string } | null)?.code === "P2025") {
      return res.status(404).json({ error: "Job not found." });
    }
    throw error;
  }
});

// Source-image cache: only a CDN thumbnail URL is stored (never image bytes). Refreshed from the source when stale.
const dayMs = 24 * 60 * 60 * 1000;
const cacheDays = () => Math.max(Number(process.env.SOURCE_IMAGE_CACHE_DAYS) || 7, 0);
const missCacheDays = () => Math.max(Number(process.env.SOURCE_IMAGE_MISS_CACHE_DAYS) || 1, 0);

router.post("/:id/source-image", async (req, res) => {
  const id = String(req.params.id);
  const job = await prisma.job.findFirst({ where: { id, workspaceId: req.auth!.workspaceId } });
  if (!job) return res.status(404).json({ error: "Job not found" });

  const sourceUrl = String(job.sourceUrl || "").trim();
  const result = (imageUrl: string, refreshed: boolean) => res.json({ imageUrl: imageUrl || null, refreshed, checkedAt: job.sourceImageCheckedAt });
  if (!sourceUrl) return result("", false);

  const modelUrl = parseSupportedModelUrl(sourceUrl);
  if (!modelUrl) return result("", false);

  const sameSource = job.sourceImageForUrl === sourceUrl;
  const ttlDays = job.sourceImageUrl ? cacheDays() : missCacheDays();
  const fresh = Boolean(job.sourceImageCheckedAt) && Date.now() - new Date(job.sourceImageCheckedAt as Date).getTime() < ttlDays * dayMs;
  if (sameSource && fresh && !req.body?.force) return result(job.sourceImageUrl, false);

  let imageUrl = "";
  try {
    imageUrl = (await resolveSourceImageUrl(modelUrl)) || "";
    console.log(`[source-image] job ${id} ${modelUrl.hostname}: ${imageUrl ? `resolved ${imageUrl}` : "no image found on page"}`);
  } catch (error) {
    // Source unreachable (e.g. blocked from the hosting IP): log it and do not cache the failure,
    // so the next view retries instead of showing "no image" for the miss TTL.
    console.error(`[source-image] job ${id} ${modelUrl.hostname} lookup failed: ${error instanceof Error ? error.message : error}`);
    return result(sameSource ? job.sourceImageUrl : "", false);
  }

  const updated = await prisma.job.update({
    where: { id: job.id },
    data: { sourceImageUrl: imageUrl, sourceImageCheckedAt: new Date(), sourceImageForUrl: sourceUrl },
  });
  return res.json({ imageUrl: updated.sourceImageUrl || null, refreshed: true, checkedAt: updated.sourceImageCheckedAt });
});

router.get("/:id", async (req, res) => {
  const { id } = req.params;
  const job = await prisma.job.findFirst({
    where: { id, workspaceId: req.auth!.workspaceId },
    include: { materials: { include: { material: true } }, cost: true },
  });

  if (!job) {
    return res.status(404).json({ error: "Job not found" });
  }

  res.json(job);
});

router.put("/:id", async (req, res) => {
  const { id } = req.params;
  const { name, customer, machineType, estTimeMinutes, machineRunTimeMinutes, setupTimeMinutes, postProcessingMinutes, labourTimeMinutes, itemCount, status, jobNumber, materials = [] } = req.body;
  const { isRush, isSetupFee, isDelivery, setupFee, deliveryCharge, paymentStatus, depositPaidAmount, dueDate, queuePosition, qaChecklist, qaPassed, reworkCost, reworkNotes, failureReason, failureWasteGrams, failureCost, sourceUrl } = req.body;

  let normalizedEstTime: number;
  let normalizedRunTime: number;
  try {
    normalizedEstTime = normalizeStoredMinutes(estTimeMinutes);
    normalizedRunTime = normalizeStoredMinutes(machineRunTimeMinutes ?? estTimeMinutes);
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Invalid print time" });
  }

  try {
    const previousJob = await prisma.job.findFirst({ where: { id, workspaceId: req.auth!.workspaceId } });
    if (!previousJob) {
      return res.status(404).json({ error: "Job not found" });
    }
    const customerId = customer === undefined || customer === previousJob.customer
      ? previousJob.customerId
      : await findCustomerId(req.auth!.workspaceId, customer);

    await requireWorkspaceRecords("material", materials.map((entry: any) => entry.materialId), req.auth!.workspaceId);
    await prisma.jobMaterial.deleteMany({ where: { jobId: id, workspaceId: req.auth!.workspaceId } });

    const normalizedSetup = Number(setupTimeMinutes ?? 0);
    const normalizedPost = Number(postProcessingMinutes ?? 0);
    const normalizedLabour = Number(labourTimeMinutes ?? normalizedSetup) + normalizedPost;

    const baseData = {
      jobNumber: jobNumber || undefined,
      name,
      customer,
      customerId,
      sourceUrl: String(sourceUrl || ""),
      machineType,
      estTimeMinutes: normalizedEstTime,
      machineRunTimeMinutes: normalizedRunTime,
      setupTimeMinutes: normalizedSetup,
      postProcessingMinutes: normalizedPost,
      labourTimeMinutes: normalizedLabour,
      itemCount: normalizeItemCount(itemCount ?? previousJob.itemCount),
      dueDate: dueDate ? new Date(String(dueDate)) : null,
      queuePosition: Number(queuePosition || 0),
      qaChecklist: JSON.stringify(Array.isArray(qaChecklist) ? qaChecklist : []),
      qaPassed: Boolean(qaPassed),
      reworkCost: Number(reworkCost || 0),
      reworkNotes: String(reworkNotes || ""),
      setupFee: Math.max(0, Number(setupFee || 0)),
      deliveryCharge: Math.max(0, Number(deliveryCharge || 0)),
      failureReason: String(failureReason || ""),
      failureWasteGrams: Number(failureWasteGrams || 0),
      failureCost: Number(failureCost || 0),
      isRush: Boolean(isRush),
      isSetupFee: Boolean(isSetupFee),
      isDelivery: Boolean(isDelivery),
      paymentStatus: String(paymentStatus || "Unpaid"),
      depositPaidAmount: Number(depositPaidAmount || 0),
      status,
      materials: {
        create: materials.map((entry: any) => ({
          workspaceId: req.auth!.workspaceId,
          materialId: entry.materialId,
          usageQuantity: Number(entry.usageQuantity || 0),
          usageUnit: entry.usageUnit || entry.material?.unit || "g",
          usageUnitCost: Number(entry.usageUnitCost || 0),
        })),
      },
    };

    let job;
    try {
      job = await prisma.job.update({
        where: { id: previousJob.id },
        data: baseData,
        include: { materials: { include: { material: true } }, cost: true },
      });
    } catch (error) {
      if (!isSourceUrlCompatibilityError(error)) {
        throw error;
      }
      const fallbackNotes = [String(reworkNotes || ""), sourceUrl ? `Source URL: ${String(sourceUrl)}` : ""].filter(Boolean).join("\n");
      job = await prisma.job.update({
        where: { id: previousJob.id },
        data: { ...baseData, reworkNotes: fallbackNotes } as any,
        include: { materials: { include: { material: true } }, cost: true },
      });
    }

    const auditFields: Array<{ field: string; before: string; after: string }> = [];
    const pushAuditField = (field: string, beforeValue: unknown, afterValue: unknown) => {
      const before = String(beforeValue ?? "");
      const after = String(afterValue ?? "");
      if (before !== after) {
        auditFields.push({ field, before, after });
      }
    };

    pushAuditField("paymentStatus", previousJob.paymentStatus, job.paymentStatus);
    pushAuditField("depositPaidAmount", previousJob.depositPaidAmount, job.depositPaidAmount);
    pushAuditField("isRush", previousJob.isRush, job.isRush);
    pushAuditField("status", previousJob.status, job.status);
    pushAuditField("machineRunTimeMinutes", previousJob.machineRunTimeMinutes, job.machineRunTimeMinutes);
    pushAuditField("setupTimeMinutes", previousJob.setupTimeMinutes, job.setupTimeMinutes);
    pushAuditField("postProcessingMinutes", previousJob.postProcessingMinutes, job.postProcessingMinutes);
    pushAuditField("labourTimeMinutes", previousJob.labourTimeMinutes, job.labourTimeMinutes);
    pushAuditField("failureReason", previousJob.failureReason, job.failureReason);
    pushAuditField("failureWasteGrams", previousJob.failureWasteGrams, job.failureWasteGrams);
    pushAuditField("failureCost", previousJob.failureCost, job.failureCost);

    if (auditFields.length) {
      await prisma.billingAuditLog.create({
        data: {
          workspaceId: req.auth!.workspaceId,
          entityType: "job",
          entityId: job.id,
          action: "invoice-update",
          fieldChanges: JSON.stringify(auditFields),
          summary: `Updated ${auditFields.length} invoice/billing field(s) on job ${job.jobNumber || job.id}.`,
        },
      });
    }

    res.json(job);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Job update failed";
    const notFound = String(message).toLowerCase().includes("record to update not found") || String(message).toLowerCase().includes("job not found");
    res.status(notFound ? 404 : 400).json({ error: notFound ? "Job not found" : message });
  }
});

router.delete("/:id", async (req, res) => {
  const { id } = req.params;

  try {
    const existing = await prisma.job.findFirst({
      where: { id, workspaceId: req.auth!.workspaceId },
      include: { fileAsset: true },
    });
    if (!existing) return res.status(404).json({ error: "Job not found or could not be deleted" });
    // Delete dependent records first because JobMaterial and JobCost relations are restrictive.
    await prisma.$transaction(async (tx) => {
      await tx.jobMaterial.deleteMany({ where: { jobId: id, workspaceId: req.auth!.workspaceId } });
      await tx.jobCost.deleteMany({ where: { jobId: id, workspaceId: req.auth!.workspaceId } });
      await tx.job.delete({ where: { id: existing.id } });
    });
    if (existing.fileAsset) {
      await storage.delete(existing.fileAsset.storageKey).catch((cleanupError) => {
        console.error("[storage] deleted job file cleanup failed", cleanupError);
      });
    }
    res.status(204).send();
  } catch (error) {
    res.status(404).json({ error: "Job not found or could not be deleted" });
  }
});

router.post('/:id/calculate-cost', async (req, res) => {
  const { id } = req.params;
  const payload = req.body || {};

  let settings: any = null;
  try {
    const billingSettings = await prisma.billingSetting.findMany({
      where: { workspaceId: req.auth!.workspaceId },
      take: 1,
    });
    settings = billingSettings[0] || null;
  } catch (error) {
    if (!isBillingSettingsCompatibilityError(error)) {
      throw error;
    }
    settings = null;
  }
  const KWH_RATE = settings?.electricityCostPerKwh ?? parseFloat(process.env.KWH_RATE || '0.20');
  const LABOUR_RATE = settings?.labourRate ?? parseFloat(process.env.LABOUR_RATE || '20');
  const WORKSHOP_HOURLY_RATE = settings?.workshopHourlyRate ?? 0;
  const MINIMUM_CHARGE = Number(settings?.minimumCharge ?? 0);
  const RUSH_FEE_PERCENT = Number(settings?.rushFeePercent ?? 0);
  const WASTE_FACTOR_PERCENT = Number(settings?.wasteFactorPercent ?? 0);
  // An explicit 0 is respected; the 25% default only applies when no settings exist yet.
  const markupOrDefault = (value: unknown, fallback: number) => {
    const parsed = Number(value);
    return value !== null && value !== undefined && Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  };
  const MATERIAL_MARKUP_PERCENT = markupOrDefault(settings?.materialMarkupPercent, 25);
  const ELECTRICITY_MARKUP_PERCENT = markupOrDefault(settings?.electricityMarkupPercent, 25);
  const DEPRECIATION_MARKUP_PERCENT = Number(settings?.depreciationMarkupPercent) > 0 ? Number(settings?.depreciationMarkupPercent) : 0;
  const DEPRECIATION_COST = settings?.depreciationCost ?? 0;
  const DEPRECIATION_HOURS = settings?.depreciationHours ?? 0;

  try {
    const job = await prisma.job.findFirst({
      where: { id, workspaceId: req.auth!.workspaceId },
      include: { materials: { where: { workspaceId: req.auth!.workspaceId }, include: { material: true } } },
    });
    if (!job) return res.status(404).json({ error: 'Job not found' });

    const mode = payload.mode || '3d';
    const machineName = String(payload.machineName || job.machineType || 'Other');
    const machineSettings = toRecord(settings?.machineElectricitySettings);
    const normalizeMachineName = (value: unknown) => String(value || '').trim().toLowerCase();
    const normalizedMachineName = normalizeMachineName(machineName);
    const selectedMachineEntry = Object.entries(machineSettings).find(([savedName]) => normalizeMachineName(savedName) === normalizedMachineName);
    const selectedMachine = machineSettings[machineName] || selectedMachineEntry?.[1] || {};
    const machineWattage = Number(selectedMachine?.wattage ?? payload.wattage ?? process.env.PRINTER_WATTAGE ?? (mode === 'laser' ? process.env.LASER_WATTAGE : process.env.PRINTER_WATTAGE) ?? 120);
    const machineDepreciationCost = Number(selectedMachine?.depreciationCost ?? DEPRECIATION_COST ?? 0);
    const machineReplacementRunHours = Number(selectedMachine?.replacementRunHours ?? DEPRECIATION_HOURS ?? 0);
    const materialTypeMarkups = toRecord(settings?.materialTypeMarkups);
    const normalizedMaterialTypeMarkups = new Map(
      Object.entries(materialTypeMarkups || {}).map(([typeName, rule]) => [
        String(typeName || '').trim().toLowerCase(),
        rule,
      ]),
    );
    const materialTypeById = new Map(job.materials.map((entry) => [entry.materialId, entry.material?.type || 'Other']));

    let materialCost = 0;
    let electricityCost = 0;
    let labourCost = 0;

    const machineRunTimeMinutes = Number(payload.machineRunTimeMinutes ?? payload.printTimeMinutes ?? payload.laserMinutes ?? job.machineRunTimeMinutes ?? job.estTimeMinutes ?? 0);
    const setupTimeMinutes = Number(payload.setupTimeMinutes ?? job.setupTimeMinutes ?? 0);
    const postProcessingMinutes = Number(payload.postProcessingMinutes ?? job.postProcessingMinutes ?? 0);
    const labourTimeMinutes = Number(payload.labourTimeMinutes ?? setupTimeMinutes) + postProcessingMinutes;
    const isRushJob = Boolean(payload.isRush ?? job.isRush);
    const jobSetupFee = Math.max(0, Number(payload.setupFee ?? job.setupFee ?? 0));
    const jobDeliveryCharge = Math.max(0, Number(payload.deliveryCharge ?? job.deliveryCharge ?? 0));
    const isSetupFeeJob = jobSetupFee > 0;
    const isDeliveryJob = jobDeliveryCharge > 0;
    const wasteFactorMultiplier = 1 + (Math.max(0, WASTE_FACTOR_PERCENT) / 100);
    const depreciationCost = machineReplacementRunHours > 0 ? (machineRunTimeMinutes / 60) * (machineDepreciationCost / machineReplacementRunHours) : 0;
    let materialTypeMarkupCharge = 0;

    if (mode === '3d') {
      const materialEntries = Array.isArray(payload.materials) ? payload.materials : [];

      if (materialEntries.length) {
        materialCost = materialEntries.reduce((sum: number, entry: any) => sum + ((Number(entry.usageQuantity || 0) * Number(entry.usageUnitCost || 0)) * wasteFactorMultiplier), 0);
        materialTypeMarkupCharge = materialEntries.reduce((sum: number, entry: any) => {
          const materialType = String(entry?.material?.type || entry?.type || materialTypeById.get(String(entry.materialId || '')) || 'Other');
          const normalizedMaterialType = materialType.trim().toLowerCase();
          const typeRule = (normalizedMaterialTypeMarkups.get(normalizedMaterialType) as { percent?: number } | undefined) || { percent: 0 };
          const lineBase = (Number(entry.usageQuantity || 0) * Number(entry.usageUnitCost || 0)) * wasteFactorMultiplier;
          const typeMarkupPercent = Number(typeRule.percent) > 0 ? Number(typeRule.percent) : 0;
          return sum + (lineBase * (typeMarkupPercent / 100));
        }, 0);
      } else {
        const gramsUsed = Number(payload.gramsUsed || 0);
        const costPerGram = Number(payload.costPerGram ?? (job.materials[0]?.material?.costPerUnit || 0));
        materialCost = gramsUsed * costPerGram * wasteFactorMultiplier;
      }
      const electricityOnlyCost = (machineRunTimeMinutes / 60) * KWH_RATE * (machineWattage / 1000);
      electricityCost = electricityOnlyCost + depreciationCost;
      labourCost = (labourTimeMinutes / 60) * LABOUR_RATE;
    } else if (mode === 'laser') {
      const materialEntries = Array.isArray(payload.materials) ? payload.materials : [];

      if (materialEntries.length) {
        materialCost = materialEntries.reduce((sum: number, entry: any) => sum + ((Number(entry.usageQuantity || 0) * Number(entry.usageUnitCost || 0)) * wasteFactorMultiplier), 0);
        materialTypeMarkupCharge = materialEntries.reduce((sum: number, entry: any) => {
          const materialType = String(entry?.material?.type || entry?.type || materialTypeById.get(String(entry.materialId || '')) || 'Other');
          const normalizedMaterialType = materialType.trim().toLowerCase();
          const typeRule = (normalizedMaterialTypeMarkups.get(normalizedMaterialType) as { percent?: number } | undefined) || { percent: 0 };
          const lineBase = (Number(entry.usageQuantity || 0) * Number(entry.usageUnitCost || 0)) * wasteFactorMultiplier;
          const typeMarkupPercent = Number(typeRule.percent) > 0 ? Number(typeRule.percent) : 0;
          return sum + (lineBase * (typeMarkupPercent / 100));
        }, 0);
      } else {
        const areaUsed = Number(payload.areaUsed || 0);
        const costPerArea = Number(payload.costPerArea || 0);
        const sheetCost = Number(payload.sheetCost || 0);
        materialCost = (sheetCost > 0 ? sheetCost : areaUsed * costPerArea) * wasteFactorMultiplier;
      }
      const electricityOnlyCost = (machineRunTimeMinutes / 60) * (machineWattage / 1000) * KWH_RATE;
      electricityCost = electricityOnlyCost + depreciationCost;
      labourCost = (labourTimeMinutes / 60) * LABOUR_RATE;
    }

    const subtotal = materialCost + electricityCost + labourCost;
    const overheadCost = (machineRunTimeMinutes / 60) * WORKSHOP_HOURLY_RATE;
    const qaReworkCost = Number(job.reworkCost || 0);
    const failureCostAmount = Number(job.failureCost || 0);
    const totalCost = subtotal + overheadCost + qaReworkCost + failureCostAmount;
    const electricityOnlyCost = Math.max(0, electricityCost - depreciationCost);

    const materialCharge = materialCost + materialTypeMarkupCharge + (materialCost * (MATERIAL_MARKUP_PERCENT / 100));
    const electricityCharge = electricityOnlyCost + (electricityOnlyCost * (ELECTRICITY_MARKUP_PERCENT / 100));
    const depreciationCharge = depreciationCost + (depreciationCost * (DEPRECIATION_MARKUP_PERCENT / 100));
    const labourCharge = labourCost;
    const overheadCharge = overheadCost;
    const preGuardrailCustomerCharge = materialCharge + electricityCharge + depreciationCharge + labourCharge + overheadCharge;
    const setupFeeAmount = isSetupFeeJob ? jobSetupFee : 0;
    const rushFeeAmount = isRushJob ? (preGuardrailCustomerCharge + setupFeeAmount) * (Math.max(0, RUSH_FEE_PERCENT) / 100) : 0;
    const deliveryFeeAmount = isDeliveryJob ? jobDeliveryCharge : 0;
    const customerSubtotalBeforeMinimum = preGuardrailCustomerCharge + setupFeeAmount + rushFeeAmount + deliveryFeeAmount + qaReworkCost;
    const minimumChargeTarget = Math.max(0, MINIMUM_CHARGE);
    const minimumChargeApplied = Math.max(0, minimumChargeTarget - customerSubtotalBeforeMinimum);
    const subtotalWithMinimum = customerSubtotalBeforeMinimum + minimumChargeApplied;
    const roundingIncrement = Math.max(0, Number(settings?.quoteRoundingIncrement || 0));
    const quoteRoundingAmount = roundingIncrement > 0
      ? Math.max(0, (Math.ceil((subtotalWithMinimum - 1e-9) / roundingIncrement) * roundingIncrement) - subtotalWithMinimum)
      : 0;
    const customerCharge = subtotalWithMinimum + quoteRoundingAmount;

    const existing = await prisma.jobCost.findFirst({ where: { jobId: id, workspaceId: req.auth!.workspaceId } });

    if (existing) {
      await prisma.jobCost.update({
        where: { jobId: id },
        data: { materialCost, electricityCost, labourCost, overheadCost, totalCost, customerCharge },
      });
    } else {
      await prisma.jobCost.create({
        data: { workspaceId: req.auth!.workspaceId, jobId: id, materialCost, electricityCost, labourCost, overheadCost, totalCost, customerCharge },
      });
    }

    res.json({
      materialCost,
      electricityCost,
      labourCost,
      overheadCost,
      totalCost,
      customerCharge,
      quoteRoundingAmount,
      materialCharge,
      electricityCharge,
      depreciationCharge,
      labourCharge,
      overheadCharge,
      qaReworkCost,
      failureCostAmount,
      setupFeeAmount,
      rushFeeAmount,
      deliveryFeeAmount,
      minimumChargeApplied,
      wasteFactorPercent: Math.max(0, WASTE_FACTOR_PERCENT),
      machineRunTimeMinutes,
      setupTimeMinutes,
      labourTimeMinutes,
      isRush: isRushJob,
      isSetupFee: isSetupFeeJob,
      isDelivery: isDeliveryJob,
    });
  } catch (error) {
    console.error('calculate-cost error', error);
    res.status(500).json({ error: 'Calculation failed' });
  }
});

export default router;
