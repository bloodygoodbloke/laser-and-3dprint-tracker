/*
 * Auth middleware tests (backend/src/auth.ts) using a local signing key instead of Entra.
 * Run: node --import tsx --test scripts/auth.test.js
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs");
const os = require("node:os");

const backend = path.resolve(__dirname, "..", "backend");
const load = async (name) => import(pathToFileURL(path.join(backend, "src", name)).href);
const loadDep = async (name) => import(pathToFileURL(require.resolve(name, { paths: [backend] })).href);

const startApp = async (verify, resolveMember) => {
  const { createAuthMiddleware } = await load("authMiddleware.ts");
  const express = (await loadDep("express")).default;
  const app = express();
  app.use("/api", createAuthMiddleware({ verify, resolveMember, publicPaths: ["/health"] }));
  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.get("/api/jobs", (req, res) => res.json({ workspaceId: req.auth.workspaceId }));
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  return { server, base: `http://127.0.0.1:${server.address().port}` };
};

const verify = async (token) => {
  if (token === "owner") return { subject: "s1", email: "owner@example.com", name: "Owner" };
  if (token === "stranger") return { subject: "s2", email: "stranger@example.com", name: "Stranger" };
  throw new Error("bad token");
};
const resolveMember = async (claims) =>
  claims.email === "owner@example.com" ? { userId: "u1", workspaceId: "default", role: "Owner", email: claims.email, isSuperAdmin: false } : null;

test("auth middleware", async (t) => {
  const { server, base } = await startApp(verify, resolveMember);
  t.after(() => server.close());
  const get = (url, token) => fetch(base + url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

  await t.test("anonymous requests are rejected", async () => assert.equal((await get("/api/jobs")).status, 401));
  await t.test("invalid tokens are rejected", async () => assert.equal((await get("/api/jobs", "junk")).status, 401));
  await t.test("signed-in users without an invitation get 403", async () => assert.equal((await get("/api/jobs", "stranger")).status, 403));
  await t.test("an authorised owner can use the API", async () => {
    const res = await get("/api/jobs", "owner");
    assert.equal(res.status, 200);
    assert.equal((await res.json()).workspaceId, "default");
  });
  await t.test("health stays public", async () => assert.equal((await get("/api/health")).status, 200));
});

test("fails closed when no verifier is configured", async (t) => {
  const { server, base } = await startApp(null, resolveMember);
  t.after(() => server.close());
  assert.equal((await fetch(base + "/api/jobs", { headers: { Authorization: "Bearer owner" } })).status, 503);
});

test("privileged routes enforce effective membership roles", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "makerflow-auth-"));
  const oldDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = `file:${path.join(dir, "test.db")}`;
  t.after(() => {
    if (oldDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDatabaseUrl;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const Database = require(require.resolve("better-sqlite3", { paths: [backend] }));
  const db = new Database(path.join(dir, "test.db"));
  try {
    const migrations = path.join(backend, "prisma/migrations");
    for (const entry of fs.readdirSync(migrations, { withFileTypes: true }).filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      db.exec(fs.readFileSync(path.join(migrations, entry.name, "migration.sql"), "utf8"));
    }
  } finally {
    db.close();
  }

  const express = (await loadDep("express")).default;
  const { createAuthMiddleware } = await load("authMiddleware.ts");
  const prisma = (await load("prisma.ts")).default;
  const admin = (await load("routes/admin.ts")).default;
  const materials = (await load("routes/materials.ts")).default;
  const access = (await load("routes/access.ts")).default;
  const customers = (await load("routes/customers.ts")).default;
  const billing = (await load("routes/billing.ts")).default;
  const billingAudit = (await load("routes/billing-audit.ts")).default;
  const bambu = (await load("routes/bambu.ts")).default;
  const { resolveMemberFromDatabase } = await load("auth.ts");
  const previousOwnerEmails = process.env.OWNER_EMAILS;
  process.env.OWNER_EMAILS = "bootstrap@example.com";
  const bootstrapClaims = { subject: "bootstrap-subject", email: "bootstrap@example.com", name: "Bootstrap Owner" };
  const bootstrapContext = await resolveMemberFromDatabase(bootstrapClaims);
  assert.equal(bootstrapContext.role, "Owner");
  await prisma.membership.deleteMany({ where: { userId: bootstrapContext.userId } });
  await assert.rejects(
    resolveMemberFromDatabase(bootstrapClaims),
    (error) => error?.name === "WorkspaceCreationAvailableError",
  );
  const removedMemberApp = (await loadDep("express")).default();
  removedMemberApp.use("/api", createAuthMiddleware({
    verify: async () => bootstrapClaims,
    resolveMember: resolveMemberFromDatabase,
  }));
  removedMemberApp.get("/api/data", (_req, res) => res.json({ allowed: true }));
  removedMemberApp.use("/uploads", createAuthMiddleware({
    verify: async () => bootstrapClaims,
    resolveMember: resolveMemberFromDatabase,
  }));
  removedMemberApp.get("/uploads/file.stl", (_req, res) => res.send("file"));
  const removedServer = await new Promise((resolve) => {
    const server = removedMemberApp.listen(0, () => resolve(server));
  });
  const removedBase = `http://127.0.0.1:${removedServer.address().port}`;
  assert.equal((await fetch(`${removedBase}/api/data`, { headers: { Authorization: "Bearer removed" } })).status, 403);
  assert.equal((await fetch(`${removedBase}/uploads/file.stl`, { headers: { Authorization: "Bearer removed" } })).status, 403);
  await new Promise((resolve) => removedServer.close(resolve));
  if (previousOwnerEmails === undefined) delete process.env.OWNER_EMAILS;
  else process.env.OWNER_EMAILS = previousOwnerEmails;

  const workspace = await prisma.workspace.create({ data: { name: "Test workshop" } });
  await prisma.material.create({ data: { workspaceId: workspace.id, name: "Keep", type: "Filament", unit: "g", costPerUnit: 1, stockLevel: 1, reorderThreshold: 0 } });

  const roles = {
    owner: { role: "Owner", isSuperAdmin: false },
    admin: { role: "Owner", isSuperAdmin: true },
    staff: { role: "Staff", isSuperAdmin: false },
    "staff-admin": { role: "Staff", isSuperAdmin: true },
    unknown: { role: "Unknown", isSuperAdmin: true },
  };
  const auth = createAuthMiddleware({
    verify: async (token) => {
      if (!roles[token]) throw new Error("bad token");
      return { subject: token, email: `${token}@example.com`, name: token };
    },
    resolveMember: async (claims) => ({
      userId: claims.subject,
      workspaceId: workspace.id,
      membershipId: `membership-${claims.subject}`,
      email: claims.email,
      ...roles[claims.subject],
    }),
    publicPaths: ["/health", "/version"],
  });
  const app = express();
  app.use(express.json());
  app.use("/api", auth);
  app.use("/uploads", createAuthMiddleware({
    verify: async () => { throw new Error("bad token"); }, resolveMember: async () => null,
  }));
  app.get("/uploads/:name", (_req, res) => res.send("file"));
  app.use("/api", access);
  app.use("/api/admin", admin);
  app.use("/api/materials", materials);
  app.use("/api/customers", customers);
  app.use("/api/billing-settings", billing);
  app.use("/api/billing-audit", billingAudit);
  app.use("/api/bambu", bambu);
  // The admin router must also fail closed if mounted without the authentication gate.
  app.use("/unguarded-admin", admin);
  const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (method, url, token, body) => fetch(base + url, {
    method,
    headers: { ...(token ? { Authorization: "Bearer " + token } : {}), ...(body && method !== "GET" ? { "Content-Type": "application/json" } : {}) },
    ...(body && method !== "GET" ? { body: JSON.stringify(body) } : {}),
  });

  for (const [method, url] of [
    ["GET", "/api/customers"], ["POST", "/api/customers"], ["POST", "/api/jobs/1/upload"],
    ["GET", "/uploads/health"], ["GET", "/api/admin/backup"], ["POST", "/api/admin/backup/full"],
  ]) {
    assert.equal((await request(method, url)).status, 401, `${method} ${url}`);
  }
  assert.equal((await request("POST", "/api/health")).status, 401);
  assert.equal((await request("GET", "/unguarded-admin/backup")).status, 403);
  assert.equal((await request("GET", "/api/customers", "unknown")).status, 403);
  assert.equal((await request("GET", "/api/customers", "staff")).status, 200);
  const staffCustomer = await request("POST", "/api/customers", "staff", { name: "Staff customer" });
  assert.equal(staffCustomer.status, 201);
  assert.equal((await staffCustomer.json()).workspaceId, workspace.id);

  for (const [method, url] of [
    ...["/backup", "/backup/full", "/backup/customers", "/backup/suppliers", "/backup/machines", "/backup/billing"]
      .flatMap((route) => [["GET", `/api/admin${route}`], ["POST", `/api/admin${route}`]]),
    ["GET", "/api/admin/storage/check"],
    ["POST", "/api/materials/backup"], ["POST", "/api/materials/import-csv"], ["POST", "/api/materials/seed"],
    ["POST", "/api/billing-settings"], ["GET", "/api/billing-audit"],
    ["POST", "/api/bambu/ingest/status"], ["POST", "/api/bambu/ingest/event"], ["POST", "/api/bambu/simulate/tick"],
    ["GET", "/api/access"], ["POST", "/api/access/invites"],
    ["DELETE", "/api/access/invites/id"], ["POST", "/api/access/users/id/approve"],
    ["DELETE", "/api/access/users/id/membership"],
  ]) {
    for (const token of ["staff", "staff-admin"]) {
      assert.equal((await request(method, url, token, {})).status, 403, `${token}: ${method} ${url}`);
    }
  }
  assert.equal((await prisma.material.findFirst({ where: { name: "Keep" } })).name, "Keep");
  assert.equal((await request("GET", "/api/access", "owner")).status, 200);
  assert.equal((await request("GET", "/api/access", "admin")).status, 200);
  assert.equal((await request("POST", "/api/access/invites", "admin", { email: "new@example.com", role: "Staff" })).status, 201);
  const finalOwner = await prisma.user.create({
    data: {
      subject: "final-owner-subject",
      email: "final-owner@example.com",
      memberships: { create: { workspaceId: workspace.id, role: "Owner" } },
    },
  });
  assert.equal((await request("POST", `/api/access/users/${finalOwner.id}/approve`, "admin", { role: "Staff" })).status, 409);
  assert.equal((await request("DELETE", `/api/access/users/${finalOwner.id}/membership`, "admin")).status, 409);
  assert.equal((await prisma.membership.findUnique({
    where: { userId_workspaceId: { userId: finalOwner.id, workspaceId: workspace.id } },
  })).role, "Owner");
  const secondOwner = await prisma.user.create({
    data: {
      subject: "second-owner-subject",
      email: "second-owner@example.com",
      memberships: { create: { workspaceId: workspace.id, role: "Owner" } },
    },
  });
  assert.equal((await request("DELETE", `/api/access/users/${finalOwner.id}/membership`, "admin")).status, 204);
  assert.equal(await prisma.membership.count({ where: { workspaceId: workspace.id, role: "Owner", state: "Active" } }), 1);
  assert.equal(secondOwner.id.length > 0, true);
  assert.equal((await request("GET", "/api/billing-audit", "owner")).status, 200);
  const exported = await request("GET", "/api/admin/backup/full", "owner");
  assert.equal(exported.status, 200);
  const backup = await exported.json();
  assert.equal((await request("POST", "/api/admin/backup/full", "owner", backup)).status, 200);
  assert.equal((await prisma.material.findFirst({ where: { name: "Keep" } })).name, "Keep");
  assert.equal(await prisma.material.count({ where: { workspaceId: workspace.id } }), 1);
  assert.equal(await prisma.job.count({ where: { workspaceId: workspace.id } }), 0);
  assert.equal((await request("POST", "/api/materials/import-csv", "owner", { materials: [] })).status, 200);
});
