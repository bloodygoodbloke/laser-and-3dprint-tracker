import { useCallback, useEffect, useState, type FormEvent } from "react";

interface AccessUser {
  id: string;
  email: string;
  name: string;
  status: "active" | "pending";
  role: string | null;
  isSuperAdmin: boolean;
}

interface AccessInvite {
  id: string;
  email: string;
  role: string;
  status: string;
  expiresAt: string | null;
  lastSentAt: string | null;
}

interface AccessData {
  users: AccessUser[];
  invites: AccessInvite[];
}

const request = async (method: string, url: string, body?: unknown) => {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const payload = await res.json().catch(() => null);
    throw new Error(String(payload?.error || "Request failed"));
  }
  return res.status === 204 ? null : res.json();
};

const buttonClass = "rounded-full border px-3 py-1 text-xs";

export default function UserAccessCard() {
  const [data, setData] = useState<AccessData | null>(null);
  const [message, setMessage] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("Staff");
  const [invitationUrl, setInvitationUrl] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await request("GET", "/api/access"));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Failed to load users");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<unknown>, success: string) => {
    try {
      await action();
      setMessage(success);
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Request failed");
    }
  };

  const invite = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const result = await request("POST", "/api/access/invites", { email: inviteEmail, role: inviteRole });
      setInvitationUrl(String(result.invitationUrl || ""));
      setMessage(`Invitation created for ${inviteEmail.trim().toLowerCase()}. Copy and share the link below.`);
      setInviteEmail("");
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Request failed");
    }
  };

  const active = data?.users.filter((user) => user.status === "active") ?? [];

  return (
    <section className="rounded-3xl border border-cyan-700/40 bg-slate-900 p-6">
      <h2 className="text-xl font-semibold">Workspace access</h2>
      <p className="mt-2 text-sm text-slate-400">Invite people by email and manage active members in this workspace.</p>
      {message ? <p className="mt-3 text-sm text-cyan-300" role="status">{message}</p> : null}

      <form onSubmit={invite} className="mt-4 flex flex-wrap items-end gap-3">
        <label className="block text-xs text-slate-400">
          Email to invite
          <input type="email" required value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} className="mt-1 block w-72 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100" placeholder="name@example.com" />
        </label>
        <label className="block text-xs text-slate-400">
          Role
          <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} className="mt-1 block rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100">
            <option>Staff</option>
            <option>Owner</option>
          </select>
        </label>
        <button className="rounded-full border border-cyan-700 px-4 py-2 text-sm text-cyan-300">Send invite</button>
      </form>

      {invitationUrl ? (
        <div className="mt-4 rounded-xl border border-cyan-800 bg-slate-950 p-3">
          <p className="text-xs text-slate-400">Invitation link — available only now. Share it with the intended recipient.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input readOnly value={invitationUrl} aria-label="Invitation link" className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200" />
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(invitationUrl).then(() => setMessage("Invitation link copied."))}
              className={`${buttonClass} border-cyan-700 text-cyan-300`}
            >
              Copy link
            </button>
          </div>
        </div>
      ) : null}

      <h3 className="mt-6 text-sm font-semibold text-white">Invitation history ({data?.invites.length ?? 0})</h3>
      <div className="mt-2 space-y-2">
        {data?.invites.length === 0 ? <p className="text-sm text-slate-500">No open invitations.</p> : null}
        {data?.invites.map((entry) => (
          <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-4 py-2 text-sm">
            <span>
              {entry.email} • {entry.role} • {entry.status}
              {entry.expiresAt ? ` • expires ${new Date(entry.expiresAt).toLocaleString()}` : ""}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const result = await request("POST", `/api/access/invites/${entry.id}/resend`);
                    setInvitationUrl(String(result.invitationUrl || ""));
                    setMessage("Invitation refreshed. Copy and share the new link.");
                    await load();
                  } catch (error) {
                    setMessage(error instanceof Error ? error.message : "Request failed");
                  }
                }}
                className={`${buttonClass} border-cyan-700 text-cyan-300`}
              >
                Resend
              </button>
              {entry.status === "Pending" ? (
                <button type="button" onClick={() => run(() => request("DELETE", `/api/access/invites/${entry.id}`), "Invitation cancelled.")} className={`${buttonClass} border-rose-700 text-rose-300`}>Cancel</button>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      <h3 className="mt-6 text-sm font-semibold text-white">Users with access ({active.length})</h3>
      <div className="mt-2 space-y-2">
        {active.map((user) => (
          <div key={user.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 px-4 py-2 text-sm">
            <span>{user.email || "(no email)"} • {user.role}</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => run(
                  () => request("POST", `/api/access/users/${user.id}/approve`, { role: user.role === "Owner" ? "Staff" : "Owner" }),
                  `Changed ${user.email} to ${user.role === "Owner" ? "Staff" : "Owner"}.`,
                )}
                className={`${buttonClass} border-cyan-700 text-cyan-300`}
              >
                Make {user.role === "Owner" ? "Staff" : "Owner"}
              </button>
              <button type="button" onClick={() => run(() => request("DELETE", `/api/access/users/${user.id}/membership`), `Removed access for ${user.email}.`)} className={`${buttonClass} border-rose-700 text-rose-300`}>Remove</button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
