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

test("workspace selection and role enforcement", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "makerflow-workspaces-"));
  const oldDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = `file:${path.join(directory, "test.db")}`;
  t.after(() => {
    if (oldDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDatabaseUrl;
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const Database = require(require.resolve("better-sqlite3", { paths: [backend] }));
  const database = new Database(path.join(directory, "test.db"));
  const migrations = path.join(backend, "prisma/migrations");
  try {
    for (const entry of fs.readdirSync(migrations, { withFileTypes: true }).filter((item) => item.isDirectory()).sort()) {
      database.exec(fs.readFileSync(path.join(migrations, entry.name, "migration.sql"), "utf8"));
    }
  } finally {
    database.close();
  }

  const prisma = (await load("prisma.ts")).default;
  const { resolveMemberFromDatabase } = await load("auth.ts");
  const { createAuthMiddleware } = await load("authMiddleware.ts");
  const accessRouter = (await load("routes/access.ts")).default;
  const workspaceRouter = (await load("routes/workspaces.ts")).default;
  const express = (await loadDep("express")).default;

  const user = await prisma.user.create({ data: { subject: "workspace-subject", email: "owner@example.com", name: "Owner" } });
  const staff = await prisma.user.create({ data: { subject: "staff-subject", email: "staff@example.com", name: "Staff" } });
  const alpha = await prisma.workspace.create({ data: { name: "Alpha" } });
  const beta = await prisma.workspace.create({ data: { name: "Beta" } });
  const alphaOwner = await prisma.membership.create({ data: { userId: user.id, workspaceId: alpha.id, role: "Owner" } });
  const betaOwner = await prisma.membership.create({ data: { userId: user.id, workspaceId: beta.id, role: "Owner" } });
  await prisma.membership.create({ data: { userId: staff.id, workspaceId: alpha.id, role: "Staff" } });

  await assert.rejects(
    resolveMemberFromDatabase({ subject: user.subject, email: user.email, name: user.name }),
    (error) => error?.name === "WorkspaceSelectionRequiredError"
      && error.workspaces.map((workspace) => workspace.id).sort().join(",") === [alpha.id, beta.id].sort().join(","),
  );
  assert.equal(
    (await resolveMemberFromDatabase({ subject: user.subject, email: user.email, name: user.name }, beta.id)).membershipId,
    betaOwner.id,
  );
  assert.equal(
    await resolveMemberFromDatabase({ subject: staff.subject, email: staff.email, name: staff.name }, beta.id),
    null,
  );

  const verify = async (token) => token === "owner"
    ? { subject: user.subject, email: user.email, name: user.name }
    : { subject: staff.subject, email: staff.email, name: staff.name };
  const auth = createAuthMiddleware({ verify, resolveMember: resolveMemberFromDatabase });
  const app = express();
  app.use(express.json());
  app.use("/api", auth);
  app.use("/api", accessRouter);
  app.use("/api/workspaces", workspaceRouter);
  const server = await new Promise((resolve) => { const instance = app.listen(0, () => resolve(instance)); });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (method, route, token, workspaceId, body) => fetch(base + route, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(workspaceId ? { "X-Workspace-Id": workspaceId } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  const ambiguous = await request("GET", "/api/workspaces", "owner");
  assert.equal(ambiguous.status, 409);
  assert.equal((await ambiguous.json()).code, "WORKSPACE_SELECTION_REQUIRED");
  assert.equal((await request("GET", "/api/workspaces", "staff", alpha.id)).status, 200);
  assert.equal((await request("PATCH", `/api/workspaces/${alpha.id}`, "staff", alpha.id, { name: "Nope" })).status, 403);
  assert.equal((await request("GET", "/api/access", "staff", alpha.id)).status, 403);
  assert.equal((await request("GET", "/api/access", "owner", alpha.id)).status, 200);

  const renamed = await request("PATCH", `/api/workspaces/${alpha.id}`, "owner", alpha.id, { name: "Alpha renamed" });
  assert.equal(renamed.status, 200);
  assert.equal((await renamed.json()).name, "Alpha renamed");

  const created = await request("POST", "/api/workspaces", "staff", alpha.id, { name: "Staff workspace" });
  assert.equal(created.status, 201);
  const createdBody = await created.json();
  assert.equal(createdBody.role, "Owner");
  const createdMembership = await prisma.membership.findUnique({
    where: { userId_workspaceId: { userId: staff.id, workspaceId: createdBody.id } },
  });
  assert.equal(createdMembership.role, "Owner");
  assert.equal(createdMembership.state, "Active");

  await prisma.membership.update({ where: { id: alphaOwner.id }, data: { state: "Suspended" } });
  assert.equal(await resolveMemberFromDatabase({ subject: user.subject, email: user.email, name: user.name }, alpha.id), null);
  await prisma.invite.create({ data: { email: user.email, workspaceId: alpha.id, role: "Staff" } });
  const reactivated = await resolveMemberFromDatabase(
    { subject: user.subject, email: user.email, name: user.name },
    alpha.id,
  );
  assert.equal(reactivated.role, "Staff");
  assert.equal((await prisma.membership.findUnique({ where: { id: alphaOwner.id } })).state, "Active");

  const newcomer = await prisma.user.create({
    data: { subject: "newcomer-subject", email: "newcomer@example.com", name: "Newcomer" },
  });
  const newcomerVerify = async () => ({
    subject: newcomer.subject,
    email: newcomer.email,
    name: newcomer.name,
  });
  const newcomerApp = express();
  newcomerApp.use(express.json());
  newcomerApp.use("/api", createAuthMiddleware({
    verify: newcomerVerify,
    resolveMember: resolveMemberFromDatabase,
  }));
  newcomerApp.use("/api/workspaces", workspaceRouter);
  const newcomerServer = await new Promise((resolve) => { const instance = newcomerApp.listen(0, () => resolve(instance)); });
  t.after(() => new Promise((resolve) => newcomerServer.close(resolve)));
  const newcomerBase = `http://127.0.0.1:${newcomerServer.address().port}`;
  const denied = await fetch(`${newcomerBase}/api/workspaces`, { headers: { Authorization: "Bearer newcomer" } });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).code, "WORKSPACE_CREATION_AVAILABLE");
  const firstWorkspace = await fetch(`${newcomerBase}/api/workspaces`, {
    method: "POST",
    headers: { Authorization: "Bearer newcomer", "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Newcomer workshop" }),
  });
  assert.equal(firstWorkspace.status, 201);
  const firstWorkspaceBody = await firstWorkspace.json();
  const ownerMembership = await prisma.membership.findUnique({
    where: { userId_workspaceId: { userId: newcomer.id, workspaceId: firstWorkspaceBody.id } },
  });
  assert.equal(ownerMembership.role, "Owner");
});
