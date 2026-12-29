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

test("tenant-owned routes reject cross-workspace access", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "makerflow-isolation-"));
  const oldDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = `file:${path.join(directory, "test.db")}`;
  t.after(() => {
    if (oldDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDatabaseUrl;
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
  const { permissionsForRole } = await load("permissions.ts");
  const { createAuthMiddleware } = await load("authMiddleware.ts");
  const routers = {
    jobs: (await load("routes/jobs.ts")).default,
    materials: (await load("routes/materials.ts")).default,
    suppliers: (await load("routes/suppliers.ts")).default,
    billing: (await load("routes/billing.ts")).default,
    billingAudit: (await load("routes/billing-audit.ts")).default,
    estimates: (await load("routes/estimates.ts")).default,
    bambu: (await load("routes/bambu.ts")).default,
    admin: (await load("routes/admin.ts")).default,
  };
  const express = (await loadDep("express")).default;

  const [workspaceA, workspaceB] = await Promise.all([
    prisma.workspace.create({ data: { name: "A" } }),
    prisma.workspace.create({ data: { name: "B" } }),
  ]);
  const [materialA, materialB] = await Promise.all([
    prisma.material.create({ data: { workspaceId: workspaceA.id, name: "A material", type: "Filament", unit: "g", costPerUnit: 1, stockLevel: 10, reorderThreshold: 2 } }),
    prisma.material.create({ data: { workspaceId: workspaceB.id, name: "B material", type: "Filament", unit: "g", costPerUnit: 2, stockLevel: 20, reorderThreshold: 2 } }),
  ]);
  const [customerA, customerB] = await Promise.all([
    prisma.customer.create({ data: { workspaceId: workspaceA.id, name: "A customer" } }),
    prisma.customer.create({ data: { workspaceId: workspaceB.id, name: "B customer" } }),
  ]);
  const [jobA, jobB] = await Promise.all([
    prisma.job.create({ data: { workspaceId: workspaceA.id, jobNumber: "JOB-0001", name: "A job", machineType: "Printer", estTimeMinutes: 10 } }),
    prisma.job.create({ data: { workspaceId: workspaceB.id, jobNumber: "JOB-0001", name: "B job", machineType: "Printer", estTimeMinutes: 10 } }),
  ]);
  await prisma.jobMaterial.createMany({
    data: [
      { workspaceId: workspaceA.id, jobId: jobA.id, materialId: materialA.id },
      { workspaceId: workspaceB.id, jobId: jobB.id, materialId: materialB.id },
    ],
  });
  const [supplierA, supplierB] = await Promise.all([
    prisma.supplier.create({ data: { workspaceId: workspaceA.id, name: "A supplier" } }),
    prisma.supplier.create({ data: { workspaceId: workspaceB.id, name: "B supplier" } }),
  ]);
  await Promise.all([
    prisma.materialPurchase.create({ data: { workspaceId: workspaceA.id, supplierId: supplierA.id, materialName: "A stock" } }),
    prisma.materialPurchase.create({ data: { workspaceId: workspaceB.id, supplierId: supplierB.id, materialName: "B stock" } }),
  ]);
  await Promise.all([
    prisma.billingSetting.create({ data: { workspaceId: workspaceA.id, businessName: "A business" } }),
    prisma.billingSetting.create({ data: { workspaceId: workspaceB.id, businessName: "B business" } }),
  ]);
  await Promise.all([
    prisma.estimateTemplate.create({ data: { workspaceId: workspaceA.id, name: "A template", machineType: "Printer" } }),
    prisma.estimateTemplate.create({ data: { workspaceId: workspaceB.id, name: "B template", machineType: "Printer" } }),
  ]);
  await Promise.all([
    prisma.bambuDevice.create({ data: { workspaceId: workspaceA.id, name: "A device", serial: "SAME-SERIAL" } }),
    prisma.bambuDevice.create({ data: { workspaceId: workspaceB.id, name: "B device", serial: "SAME-SERIAL" } }),
  ]);

  const contexts = {
    a: { userId: "user-a", workspaceId: workspaceA.id, membershipId: "member-a", role: "Owner", permissions: permissionsForRole("Owner"), email: "a@example.com", isSuperAdmin: false },
    b: { userId: "user-b", workspaceId: workspaceB.id, membershipId: "member-b", role: "Owner", permissions: permissionsForRole("Owner"), email: "b@example.com", isSuperAdmin: false },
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
  app.use("/api/jobs", routers.jobs);
  app.use("/api/materials", routers.materials);
  app.use("/api/suppliers", routers.suppliers);
  app.use("/api/billing-settings", routers.billing);
  app.use("/api/billing-audit", routers.billingAudit);
  app.use("/api/estimates", routers.estimates);
  app.use("/api/bambu", routers.bambu);
  app.use("/api/admin", routers.admin);
  const server = await new Promise((resolve) => { const instance = app.listen(0, () => resolve(instance)); });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (method, route, identity = "a", body) => fetch(base + route, {
    method,
    headers: { Authorization: `Bearer ${identity}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  assert.deepEqual((await (await request("GET", "/api/jobs")).json()).map((entry) => entry.id), [jobA.id]);
  assert.deepEqual((await (await request("GET", "/api/materials")).json()).map((entry) => entry.id), [materialA.id]);
  assert.deepEqual((await (await request("GET", "/api/suppliers")).json()).map((entry) => entry.id), [supplierA.id]);
  assert.deepEqual((await (await request("GET", "/api/estimates/templates")).json()).map((entry) => entry.id), [await prisma.estimateTemplate.findFirst({ where: { workspaceId: workspaceA.id } }).then((entry) => entry.id)]);
  assert.equal((await (await request("GET", "/api/billing-settings")).json()).businessName, "A business");

  assert.equal((await request("GET", `/api/jobs/${jobB.id}`)).status, 404);
  assert.equal((await request("GET", `/api/materials/${materialB.id}`)).status, 404);
  assert.equal((await request("PUT", `/api/materials/${materialB.id}`, "a", { name: "stolen" })).status, 404);
  assert.equal((await request("DELETE", `/api/materials/${materialB.id}`)).status, 404);
  assert.equal((await request("GET", `/api/suppliers/${supplierB.id}/purchases`)).status, 404);
  assert.equal((await request("POST", `/api/suppliers/${supplierB.id}/purchases`, "a", { materialName: "stolen" })).status, 404);

  const foreignJob = await request("POST", "/api/jobs", "a", {
    name: "Foreign material attempt",
    machineType: "Printer",
    estTimeMinutes: 10,
    machineRunTimeMinutes: 10,
    materials: [{ materialId: materialB.id, usageQuantity: 1, usageUnitCost: 1 }],
  });
  assert.equal(foreignJob.status, 400);

  const backup = await (await request("GET", "/api/admin/backup/full")).json();
  assert.equal(backup.workspaceId, workspaceA.id);
  assert.equal(backup.jobs.some((entry) => entry.id === jobA.id), true);
  assert.equal(backup.jobs.some((entry) => entry.id === jobB.id), false);
  assert.equal(backup.materials.some((entry) => entry.id === materialB.id), false);
  assert.equal(backup.suppliers.some((entry) => entry.id === supplierB.id), false);

  await request("POST", "/api/admin/backup/customers", "a", { customers: [customerA] });
  assert.equal(await prisma.customer.count({ where: { workspaceId: workspaceB.id, id: customerB.id } }), 1);

  const dashboard = await (await request("GET", "/api/bambu/dashboard")).json();
  assert.deepEqual(dashboard.devices.map((entry) => entry.name), ["A device"]);
  const foreignEvent = await request("POST", "/api/bambu/ingest/event", "a", {
    serial: "A-EVENT",
    eventType: "PRINT_FINISHED",
    jobId: jobB.id,
  });
  assert.equal(foreignEvent.status, 201);
  assert.equal((await foreignEvent.json()).jobId, null);

  await assert.rejects(prisma.jobMaterial.create({
    data: { workspaceId: workspaceA.id, jobId: jobA.id, materialId: materialB.id },
  }));
  await assert.rejects(prisma.materialPurchase.create({
    data: { workspaceId: workspaceA.id, supplierId: supplierB.id, materialName: "cross" },
  }));
  await assert.rejects(prisma.job.create({
    data: { workspaceId: workspaceA.id, customerId: customerB.id, jobNumber: "JOB-X", name: "Cross customer", machineType: "Printer", estTimeMinutes: 1 },
  }));
  await assert.rejects(prisma.material.update({
    where: { id: materialA.id },
    data: { workspaceId: workspaceB.id },
  }));
  await assert.rejects(prisma.billingSetting.create({
    data: { workspaceId: workspaceA.id, businessName: "duplicate" },
  }));
});
