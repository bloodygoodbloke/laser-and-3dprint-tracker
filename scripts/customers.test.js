import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import express from "../backend/node_modules/express/index.js";

const backend = fileURLToPath(new URL("../backend/", import.meta.url));

test("customer migration links only unambiguous same-workspace names", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE Customer (id TEXT PRIMARY KEY, name TEXT, workspaceId TEXT);
      CREATE TABLE Job (id TEXT PRIMARY KEY, customer TEXT, workspaceId TEXT);
      INSERT INTO Customer VALUES ('a', 'Alice', 'one'), ('b', 'Duplicate', 'one'),
        ('c', 'duplicate', 'one'), ('d', 'Alice', 'two');
      INSERT INTO Job VALUES ('j1', ' ALICE ', 'one'), ('j2', 'duplicate', 'one'),
        ('j3', 'Alice', 'two'), ('j4', 'Alice', NULL);
    `);
    db.exec(readFileSync(path.join(backend, "prisma/migrations/20261228183000_customer_management/migration.sql"), "utf8"));
    assert.deepEqual(db.prepare("SELECT id, customerId FROM Job ORDER BY id").all().map((row) => [row.id, row.customerId]), [
      ["j1", "a"], ["j2", null], ["j3", "d"], ["j4", null],
    ]);
  } finally {
    db.close();
  }
});

test("customer management retains workspace-scoped order history", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "customer-test-"));
  process.env.DATABASE_URL = `file:${path.join(dir, "test.db")}`;
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], {
    cwd: backend, env: process.env, stdio: "pipe",
  });
  const { default: prisma } = await import("../backend/src/prisma.ts");
  const { default: customers } = await import("../backend/src/routes/customers.ts");
  const { default: jobs } = await import("../backend/src/routes/jobs.ts");
  const { default: admin } = await import("../backend/src/routes/admin.ts");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.auth = { workspaceId: String(req.headers["x-workspace"]), userId: "test", role: "Owner", email: "", isSuperAdmin: false };
    next();
  });
  app.use("/customers", customers);
  app.use("/jobs", jobs);
  app.use("/admin", admin);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (url, method = "GET", body, workspace = "one") => {
    const response = await fetch(`${base}${url}`, {
      method,
      headers: { "content-type": "application/json", "x-workspace": workspace },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  };
  try {
    await prisma.workspace.createMany({ data: [{ id: "one", name: "One" }, { id: "two", name: "Two" }] });
    assert.equal((await request("/customers", "POST", { name: "   " })).status, 400);
    const created = await request("/customers", "POST", { name: " Alice ", companyName: " Workshop ", email: "a@example.test", phone: "123", address: "Somewhere", notes: "Note" });
    assert.equal(created.status, 201);
    assert.equal(created.body.companyName, "Workshop");
    const id = created.body.id;
    assert.equal((await request("/customers", "POST", { name: "alice" })).status, 409);
    assert.equal((await request("/customers", "GET", undefined, "two")).body.length, 0);
    assert.equal((await request(`/customers/${id}`, "PUT", { name: "Other" }, "two")).status, 404);
    assert.equal((await request(`/customers/${id}`, "DELETE", undefined, "two")).status, 404);
    assert.equal((await request(`/customers/${id}/orders`, "GET", undefined, "two")).status, 404);

    const job = await request("/jobs", "POST", { name: "Print", customer: "Alice", machineType: "Printer", estTimeMinutes: 10 });
    assert.equal(job.status, 201);
    assert.equal(job.body.customerId, id);
    assert.equal((await request(`/customers/${id}`, "PUT", { ...created.body, name: "Alice Smith" })).status, 200);
    const history = await request(`/customers/${id}/orders`);
    assert.equal(history.body.jobs.length, 1);
    assert.equal(history.body.jobs[0].customer, "Alice Smith");

    const unlinked = await request("/jobs", "POST", { name: "New print", customer: "New", machineType: "Printer", estTimeMinutes: 10 });
    const captured = await request("/customers", "POST", { name: "New", jobId: unlinked.body.id });
    assert.equal((await request(`/customers/${captured.body.id}/orders`)).body.jobs.length, 1);
    assert.equal((await request(`/customers/${id}`, "DELETE")).status, 204);
    assert.ok((await request("/customers")).body.find((customer) => customer.id === id).archivedAt);
    assert.equal((await request(`/customers/${id}/orders`)).body.jobs.length, 1);
    const afterArchive = await request("/jobs", "POST", { name: "Unlinked", customer: "Alice Smith", machineType: "Printer", estTimeMinutes: 10 });
    assert.equal(afterArchive.body.customerId, null);

    const backup = (await request("/admin/backup/full")).body;
    assert.equal((await request("/admin/backup/full", "POST", backup)).status, 200);
    const restored = (await request("/customers")).body.find((customer) => customer.name === "Alice Smith");
    assert.equal(restored.companyName, "Workshop");
    assert.ok(restored.archivedAt);
    assert.equal((await request(`/customers/${restored.id}/orders`)).body.jobs.length, 1);
    const customerBackup = (await request("/admin/backup/customers")).body;
    assert.equal((await request("/admin/backup/customers", "POST", customerBackup)).status, 200);
    const restoredAgain = (await request("/customers")).body.find((customer) => customer.name === "Alice Smith");
    assert.equal((await request(`/customers/${restoredAgain.id}/orders`)).body.jobs.length, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
    rmSync(dir, { recursive: true, force: true });
  }
});
