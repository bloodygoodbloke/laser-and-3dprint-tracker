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
const tokenFromUrl = (url) => new URLSearchParams(new URL(url).hash.replace(/^#/, "")).get("invite");

test("invitation migration scopes normalized emails by workspace", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "makerflow-invites-migration-"));
  const databasePath = path.join(directory, "test.db");
  const Database = require(require.resolve("better-sqlite3", { paths: [backend] }));
  const database = new Database(databasePath);
  try {
    const migrations = path.join(backend, "prisma/migrations");
    for (const entry of fs.readdirSync(migrations, { withFileTypes: true }).filter((item) => item.isDirectory()).sort()) {
      if (entry.name === "20261229090000_secure_workspace_invitations") {
        database.prepare('INSERT INTO "Workspace" ("id", "name") VALUES (?, ?)').run("second", "Second");
        database.prepare('INSERT INTO "Invite" ("id", "email", "workspaceId") VALUES (?, ?, ?)').run(
          "mixed-case",
          "Invitee@Example.com",
          "second",
        );
        database.exec(fs.readFileSync(path.join(migrations, entry.name, "migration.sql"), "utf8"));
        continue;
      }
      database.exec(fs.readFileSync(path.join(migrations, entry.name, "migration.sql"), "utf8"));
    }
    const legacy = database.prepare('SELECT "email", "status" FROM "Invite" WHERE "id" = ?').get("mixed-case");
    assert.equal(legacy.email, "invitee@example.com");
    assert.equal(legacy.status, "Pending");
  } finally {
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("secure workspace invitation lifecycle", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "makerflow-invitations-"));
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
  const { createAuthMiddleware } = await load("authMiddleware.ts");
  const { resolveMemberFromDatabase } = await load("auth.ts");
  const accessRouter = (await load("routes/access.ts")).default;
  const express = (await loadDep("express")).default;

  const owner = await prisma.user.create({ data: { subject: "invite-owner", email: "owner@example.com", name: "Owner" } });
  const staff = await prisma.user.create({ data: { subject: "invite-staff", email: "staff@example.com", name: "Staff" } });
  const invitee = await prisma.user.create({ data: { subject: "invitee", email: "invitee@example.com", name: "Invitee" } });
  const wrongUser = await prisma.user.create({ data: { subject: "wrong-user", email: "wrong@example.com", name: "Wrong" } });
  const workspaceA = await prisma.workspace.create({ data: { name: "A" } });
  const workspaceB = await prisma.workspace.create({ data: { name: "B" } });
  await prisma.membership.createMany({
    data: [
      { userId: owner.id, workspaceId: workspaceA.id, role: "Owner" },
      { userId: owner.id, workspaceId: workspaceB.id, role: "Owner" },
      { userId: staff.id, workspaceId: workspaceA.id, role: "Staff" },
    ],
  });

  const claims = {
    owner: { subject: owner.subject, email: owner.email, name: owner.name },
    staff: { subject: staff.subject, email: staff.email, name: staff.name },
    invitee: { subject: invitee.subject, email: invitee.email, name: invitee.name },
    wrong: { subject: wrongUser.subject, email: wrongUser.email, name: wrongUser.name },
  };
  const auth = createAuthMiddleware({
    verify: async (token) => {
      if (!claims[token]) throw new Error("bad token");
      return claims[token];
    },
    resolveMember: resolveMemberFromDatabase,
  });
  const app = express();
  app.use(express.json());
  app.use("/api", auth);
  app.use("/api", accessRouter);
  const server = await new Promise((resolve) => { const instance = app.listen(0, () => resolve(instance)); });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (method, route, identity, workspaceId, body) => fetch(base + route, {
    method,
    headers: {
      Authorization: `Bearer ${identity}`,
      ...(workspaceId ? { "X-Workspace-Id": workspaceId } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  assert.equal((await fetch(`${base}/api/access/invites/accept`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: "anything" }),
  })).status, 401);

  assert.equal((await request("POST", "/api/access/invites", "staff", workspaceA.id, {
    email: invitee.email,
    role: "Staff",
  })).status, 403);
  assert.equal((await request("POST", "/api/access/invites", "owner", workspaceA.id, {
    email: invitee.email,
    role: "PlatformAdmin",
  })).status, 400);

  const inviteAResponse = await request("POST", "/api/access/invites", "owner", workspaceA.id, {
    email: invitee.email,
    role: "Staff",
  });
  assert.equal(inviteAResponse.status, 201);
  const inviteA = await inviteAResponse.json();
  const tokenA = tokenFromUrl(inviteA.invitationUrl);
  assert.ok(tokenA);

  const inviteBResponse = await request("POST", "/api/access/invites", "owner", workspaceB.id, {
    email: invitee.email,
    role: "Owner",
  });
  assert.equal(inviteBResponse.status, 201);
  const inviteB = await inviteBResponse.json();
  const tokenB = tokenFromUrl(inviteB.invitationUrl);
  assert.ok(tokenB);

  const storedA = await prisma.invite.findUnique({
    where: { workspaceId_email: { workspaceId: workspaceA.id, email: invitee.email } },
  });
  assert.notEqual(storedA.tokenHash, tokenA);
  assert.equal(storedA.tokenHash.length, 64);

  const resentA = await request("POST", `/api/access/invites/${storedA.id}/resend`, "owner", workspaceA.id);
  assert.equal(resentA.status, 200);
  const tokenAResent = tokenFromUrl((await resentA.json()).invitationUrl);
  assert.equal((await request("POST", "/api/access/invites/accept", "wrong", null, { token: tokenA })).status, 404);
  assert.notEqual(tokenAResent, tokenA);
  assert.equal((await request("POST", "/api/access/invites/accept", "wrong", null, { token: tokenAResent })).status, 404);

  const acceptedA = await request("POST", "/api/access/invites/accept", "invitee", null, { token: tokenAResent });
  assert.equal(acceptedA.status, 200);
  assert.equal((await acceptedA.json()).workspaceId, workspaceA.id);
  assert.equal((await request("POST", "/api/access/invites/accept", "invitee", null, { token: tokenAResent })).status, 404);
  assert.equal((await prisma.membership.findUnique({
    where: { userId_workspaceId: { userId: invitee.id, workspaceId: workspaceA.id } },
  })).role, "Staff");

  const acceptedB = await request("POST", "/api/access/invites/accept", "invitee", null, { token: tokenB });
  assert.equal(acceptedB.status, 200);
  assert.equal((await prisma.membership.findUnique({
    where: { userId_workspaceId: { userId: invitee.id, workspaceId: workspaceB.id } },
  })).role, "Owner");
  assert.equal((await request("POST", `/api/access/users/${invitee.id}/approve`, "owner", workspaceB.id, {
    role: "Staff",
  })).status, 200);
  assert.equal((await prisma.membership.findUnique({
    where: { userId_workspaceId: { userId: invitee.id, workspaceId: workspaceB.id } },
  })).role, "Staff");

  const cancelledInviteResponse = await request("POST", "/api/access/invites", "owner", workspaceA.id, {
    email: "cancelled@example.com",
    role: "Staff",
  });
  const cancelledInvite = await cancelledInviteResponse.json();
  const cancelledToken = tokenFromUrl(cancelledInvite.invitationUrl);
  assert.equal((await request("DELETE", `/api/access/invites/${cancelledInvite.id}`, "owner", workspaceA.id)).status, 204);
  assert.equal((await request("POST", "/api/access/invites/accept", "invitee", null, { token: cancelledToken })).status, 404);

  const declinedInviteResponse = await request("POST", "/api/access/invites", "owner", workspaceA.id, {
    email: "declined@example.com",
    role: "Staff",
  });
  const declinedInvite = await declinedInviteResponse.json();
  const declinedToken = tokenFromUrl(declinedInvite.invitationUrl);
  const declinee = await prisma.user.create({
    data: { subject: "declinee", email: "declined@example.com", name: "Declinee" },
  });
  claims.declinee = { subject: declinee.subject, email: declinee.email, name: declinee.name };
  assert.equal((await request("POST", "/api/access/invites/decline", "declinee", null, { token: declinedToken })).status, 204);
  assert.equal((await request("POST", "/api/access/invites/accept", "declinee", null, { token: declinedToken })).status, 404);

  const expiredInviteResponse = await request("POST", "/api/access/invites", "owner", workspaceA.id, {
    email: "expired@example.com",
    role: "Staff",
  });
  const expiredInvite = await expiredInviteResponse.json();
  await prisma.invite.update({
    where: { id: expiredInvite.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  const expiredUser = await prisma.user.create({
    data: { subject: "expired", email: "expired@example.com", name: "Expired" },
  });
  claims.expired = { subject: expiredUser.subject, email: expiredUser.email, name: expiredUser.name };
  assert.equal((await request("POST", "/api/access/invites/accept", "expired", null, {
    token: tokenFromUrl(expiredInvite.invitationUrl),
  })).status, 404);

  const audits = await prisma.membershipAudit.findMany();
  assert.equal(audits.filter((entry) => entry.action === "invite.accepted").length, 2);
  assert.equal(audits.filter((entry) => entry.action === "membership.role_changed").length, 1);
  assert.equal(await prisma.invite.count({ where: { email: invitee.email } }), 2);

  for (let attempt = 0; attempt < 18; attempt += 1) {
    assert.equal((await request("POST", "/api/access/invites/accept", "wrong", null, {
      token: "invalid",
    })).status, 404);
  }
  assert.equal((await request("POST", "/api/access/invites/accept", "wrong", null, {
    token: "invalid",
  })).status, 429);
});
