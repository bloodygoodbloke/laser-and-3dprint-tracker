const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const repository = path.resolve(__dirname, "..");
const backend = path.join(repository, "backend");
const load = async (name) => import(pathToFileURL(path.join(backend, "src", name)).href);
const loadDep = async (name) => import(pathToFileURL(require.resolve(name, { paths: [backend] })).href);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

test("legacy job file references migrate to authorized asset metadata", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "makerflow-file-migration-"));
  const Database = require(require.resolve("better-sqlite3", { paths: [backend] }));
  const database = new Database(path.join(directory, "test.db"));
  try {
    const migrations = path.join(backend, "prisma/migrations");
    for (const entry of fs.readdirSync(migrations, { withFileTypes: true }).filter((item) => item.isDirectory()).sort()) {
      if (entry.name === "20261229101500_workspace_file_assets") {
        database.prepare('INSERT INTO "Job" ("id","workspaceId","jobNumber","name","filePath","machineType","estTimeMinutes","updatedAt") SELECT ?, "id", ?, ?, ?, ?, ?, CURRENT_TIMESTAMP FROM "Workspace"')
          .run("legacy-job", "JOB-0001", "Legacy", "/uploads/legacy.png", "Printer", 1);
      }
      database.exec(fs.readFileSync(path.join(migrations, entry.name, "migration.sql"), "utf8"));
    }
    const asset = database.prepare('SELECT * FROM "FileAsset" WHERE "jobId" = ?').get("legacy-job");
    assert.equal(asset.storageKey, "legacy.png");
    assert.equal(asset.contentType, "image/png");
    const job = database.prepare('SELECT "filePath" FROM "Job" WHERE "id" = ?').get("legacy-job");
    assert.match(job.filePath, new RegExp(`^/uploads/${asset.id}\\.png$`));
  } finally {
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("uploaded files are workspace-owned and opaque-ID protected", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "makerflow-files-"));
  const uploadDirectory = path.join(directory, "uploads");
  const oldDatabaseUrl = process.env.DATABASE_URL;
  const oldUploadPath = process.env.UPLOAD_PATH;
  process.env.DATABASE_URL = `file:${path.join(directory, "test.db")}`;
  process.env.UPLOAD_PATH = uploadDirectory;
  t.after(() => {
    if (oldDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDatabaseUrl;
    if (oldUploadPath === undefined) delete process.env.UPLOAD_PATH;
    else process.env.UPLOAD_PATH = oldUploadPath;
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const Database = require(require.resolve("better-sqlite3", { paths: [backend] }));
  const database = new Database(path.join(directory, "test.db"));
  try {
    const migrations = path.join(backend, "prisma/migrations");
    for (const entry of fs.readdirSync(migrations, { withFileTypes: true }).filter((item) => item.isDirectory()).sort()) {
      database.exec(fs.readFileSync(path.join(migrations, entry.name, "migration.sql"), "utf8"));
    }
  } finally {
    database.close();
  }

  const prisma = (await load("prisma.ts")).default;
  const storage = (await load("storage/index.ts")).storage;
  const { createAuthMiddleware } = await load("authMiddleware.ts");
  const jobsRouter = (await load("routes/jobs.ts")).default;
  const filesRouter = (await load("routes/files.ts")).default;
  const adminRouter = (await load("routes/admin.ts")).default;
  const express = (await loadDep("express")).default;
  const { permissionsForRole } = await load("permissions.ts");

  const [workspaceA, workspaceB] = await Promise.all([
    prisma.workspace.create({ data: { name: "A" } }),
    prisma.workspace.create({ data: { name: "B" } }),
  ]);
  const [jobA, jobB] = await Promise.all([
    prisma.job.create({ data: { workspaceId: workspaceA.id, jobNumber: "JOB-0001", name: "A", machineType: "Printer", estTimeMinutes: 1 } }),
    prisma.job.create({ data: { workspaceId: workspaceB.id, jobNumber: "JOB-0001", name: "B", machineType: "Printer", estTimeMinutes: 1 } }),
  ]);
  const contexts = {
    a: { userId: "a", workspaceId: workspaceA.id, membershipId: "a", role: "Owner", permissions: permissionsForRole("Owner"), email: "a@example.com", isSuperAdmin: false },
    b: { userId: "b", workspaceId: workspaceB.id, membershipId: "b", role: "Owner", permissions: permissionsForRole("Owner"), email: "b@example.com", isSuperAdmin: false },
  };
  const auth = createAuthMiddleware({
    verify: async (token) => {
      if (!contexts[token]) throw new Error("bad token");
      return { subject: token, email: contexts[token].email, name: token };
    },
    resolveMember: async (claims) => contexts[claims.subject],
  });
  const app = express();
  app.use(express.json());
  app.use("/api", auth);
  app.use("/api/jobs", jobsRouter);
  app.use("/uploads", auth);
  app.use("/uploads", filesRouter);
  app.use("/api/admin", adminRouter);
  const server = await new Promise((resolve) => { const instance = app.listen(0, () => resolve(instance)); });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const upload = async (identity, jobId, bytes = png) => {
    const form = new FormData();
    form.append("file", new Blob([bytes], { type: "image/png" }), "part.png");
    return fetch(`${base}/api/jobs/${jobId}/upload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${identity}` },
      body: form,
    });
  };

  assert.equal((await upload("a", jobB.id)).status, 404);
  const uploadedAResponse = await upload("a", jobA.id);
  assert.equal(uploadedAResponse.status, 200);
  const uploadedA = await uploadedAResponse.json();
  const assetA = await prisma.fileAsset.findUnique({ where: { jobId: jobA.id } });
  assert.match(assetA.storageKey, new RegExp(`^workspaces/${workspaceA.id}/files/${assetA.id}/`));
  assert.equal(uploadedA.filePath.endsWith(".png"), true);

  assert.equal((await fetch(`${base}${uploadedA.filePath}`, {
    headers: { Authorization: "Bearer a" },
  })).status, 200);
  assert.equal((await fetch(`${base}${uploadedA.filePath}`, {
    headers: { Authorization: "Bearer b" },
  })).status, 404);
  assert.equal((await fetch(`${base}/uploads/aaaaaaaaaaaaaaaa.png`, {
    headers: { Authorization: "Bearer a" },
  })).status, 404);

  const uploadedB = await upload("b", jobB.id);
  assert.equal(uploadedB.status, 200);
  const assetB = await prisma.fileAsset.findUnique({ where: { jobId: jobB.id } });

  const backupResponse = await fetch(`${base}/api/admin/backup/full`, {
    headers: { Authorization: "Bearer a" },
  });
  const backup = await backupResponse.json();
  assert.equal(backup.fileAssets.length, 1);
  assert.equal(backup.fileAssets[0].workspaceId, workspaceA.id);

  const hostileBackup = {
    ...backup,
    fileAssets: backup.fileAssets.map((asset) => ({
      ...asset,
      storageKey: assetB.storageKey,
    })),
  };
  const hostileRestore = await fetch(`${base}/api/admin/backup/full`, {
    method: "POST",
    headers: { Authorization: "Bearer a", "Content-Type": "application/json" },
    body: JSON.stringify(hostileBackup),
  });
  assert.equal(hostileRestore.status, 400);
  assert.equal(await storage.exists(assetB.storageKey), true);

  const orphanKey = `workspaces/${workspaceA.id}/files/orphan/orphan.png`;
  await storage.put(orphanKey, png);
  const storageCheckResponse = await fetch(`${base}/api/admin/storage/check`, {
    headers: { Authorization: "Bearer a" },
  });
  const storageCheck = await storageCheckResponse.json();
  assert.equal(storageCheck.orphaned.includes(orphanKey), true);
  assert.equal(storageCheck.orphaned.some((key) => key.startsWith(`workspaces/${workspaceB.id}/`)), false);

  const originalKey = assetA.storageKey;
  const replaced = await upload("a", jobA.id, Buffer.concat([png, Buffer.from([4, 5])]));
  assert.equal(replaced.status, 200);
  const replacedAsset = await prisma.fileAsset.findUnique({ where: { jobId: jobA.id } });
  assert.equal(replacedAsset.id, assetA.id);
  assert.notEqual(replacedAsset.storageKey, originalKey);
  assert.equal(await storage.exists(originalKey), false);
  assert.equal(await storage.exists(replacedAsset.storageKey), true);

  const deleted = await fetch(`${base}/api/jobs/${jobA.id}`, {
    method: "DELETE",
    headers: { Authorization: "Bearer a" },
  });
  assert.equal(deleted.status, 204);
  assert.equal(await storage.exists(replacedAsset.storageKey), false);
  assert.equal(await prisma.fileAsset.findUnique({ where: { id: assetA.id } }), null);
});
