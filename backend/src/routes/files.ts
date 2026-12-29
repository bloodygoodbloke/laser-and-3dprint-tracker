import path from "node:path";
import { Router } from "express";
import prisma from "../prisma.js";
import { fileAssetIdFromPath, storage } from "../storage/index.js";

const router = Router();

router.get("/:name", async (req, res) => {
  const name = String(req.params.name || "");
  const assetId = fileAssetIdFromPath(`/uploads/${name}`);
  if (!assetId) return res.status(404).json({ error: "File not found." });

  try {
    const asset = await prisma.fileAsset.findFirst({
      where: { id: assetId, workspaceId: req.auth!.workspaceId },
    });
    if (!asset) return res.status(404).json({ error: "File not found." });

    const file = await storage.get(asset.storageKey);
    if (!file) {
      console.warn(`[storage] missing file requested: ${asset.id} (${storage.provider}: ${storage.location})`);
      return res.status(404).json({ error: "File not found." });
    }

    res.setHeader("Content-Type", asset.contentType);
    if (file.size !== undefined) res.setHeader("Content-Length", String(file.size));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=3600");
    if (path.extname(name).toLowerCase() === ".svg") {
      res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'");
      res.setHeader("Content-Disposition", "attachment");
    }
    file.stream.on("error", (error) => {
      console.error(`[storage] stream error for ${asset.id}`, error);
      res.destroy(error);
    });
    return file.stream.pipe(res);
  } catch (error) {
    console.error(`[storage] could not read ${assetId}`, error);
    return res.status(502).json({ error: "File could not be read." });
  }
});

export default router;
