import { useEffect, useState, type ReactNode } from "react";
import { AuthContext, type CurrentUser } from "./AuthContext";
import { getSignedInAccount, installAuthFetch, isEntraConfigured, setActiveWorkspaceId, signIn, signOut } from "./auth";

type Stage =
  | { name: "loading" }
  | { name: "signedOut"; message?: string }
  | { name: "pending"; email: string; canCreateWorkspace: boolean }
  | { name: "selectWorkspace"; workspaces: Array<{ id: string; name: string; role: string }> }
  | { name: "invitation"; email: string; token: string }
  | { name: "ready"; user: CurrentUser };

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 text-slate-100">
      <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900 p-8 text-center shadow-xl">
        <img src="/branding/makerflow-primary.svg" alt="MakerFlow — Your workshop, organised." className="mx-auto h-20 w-60 rounded-lg bg-white object-contain" />
        <div className="mt-6">{children}</div>
      </div>
    </main>
  );
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const [stage, setStage] = useState<Stage>({ name: "loading" });
  const [workspaceName, setWorkspaceName] = useState("");
  const [workspaceMessage, setWorkspaceMessage] = useState("");

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        installAuthFetch();
        const account = await getSignedInAccount();
        const invitationFromUrl = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("invite");
        if (invitationFromUrl) window.sessionStorage.setItem("makerflow.invitationToken", invitationFromUrl);
        const inviteToken = invitationFromUrl || window.sessionStorage.getItem("makerflow.invitationToken");
        if (isEntraConfigured && !account) {
          if (!cancelled) setStage({ name: "signedOut" });
          return;
        }

        if (inviteToken) {
          return setStage({
            name: "invitation",
            email: account?.username ?? "",
            token: inviteToken,
          });
        }

        const res = await fetch("/api/me");
        if (cancelled) return;
        if (res.ok) return setStage({ name: "ready", user: await res.json() });
        if (res.status === 409) {
          const body = await res.json();
          if (body.code === "WORKSPACE_SELECTION_REQUIRED") {
            return setStage({ name: "selectWorkspace", workspaces: body.workspaces ?? [] });
          }
        }
        if (res.status === 403) {
          const body = await res.json();
          if (body.code === "WORKSPACE_ACCESS_DENIED") {
            setActiveWorkspaceId("");
            window.location.reload();
            return;
          }
          return setStage({
            name: "pending",
            email: account?.username ?? "",
            canCreateWorkspace: body.code === "WORKSPACE_CREATION_AVAILABLE",
          });
        }
        if (res.status === 503) return setStage({ name: "signedOut", message: "Sign-in is not configured on this server." });
        setStage({ name: "signedOut", message: "Please sign in again." });
      } catch {
        if (!cancelled) setStage({ name: "signedOut", message: "Could not reach the server." });
      }
    };

    void load();
    return () => { cancelled = true; };
  }, []);

  if (stage.name === "loading") {
    return <Shell><p className="text-sm text-slate-400">Loading…</p></Shell>;
  }

  if (stage.name === "signedOut") {
    return (
      <Shell>
        <h1 className="text-xl font-semibold text-white">Sign in</h1>
        <p className="mt-2 text-sm text-slate-400">Use your email and password. Access is by invitation or approval.</p>
        {stage.message ? <p className="mt-3 text-sm text-amber-300" role="alert">{stage.message}</p> : null}
        {isEntraConfigured ? (
          <button type="button" onClick={() => void signIn()} className="mt-6 w-full rounded-full bg-cyan-600 px-4 py-3 text-sm font-semibold text-white hover:bg-cyan-500">
            Sign in
          </button>
        ) : null}
      </Shell>
    );
  }

  if (stage.name === "pending") {
    return (
      <Shell>
        <h1 className="text-xl font-semibold text-white">Awaiting approval</h1>
        <p className="mt-2 text-sm text-slate-400">
          {stage.email ? `${stage.email} is` : "Your account is"} signed in but has not been approved yet. Ask the workshop owner to approve or invite you, then sign in again.
        </p>
        <button type="button" onClick={() => void signOut()} className="mt-6 w-full rounded-full border border-slate-700 px-4 py-3 text-sm text-slate-200 hover:bg-slate-800">
          Sign out
        </button>
        {stage.canCreateWorkspace ? (
          <form
            className="mt-6 border-t border-slate-800 pt-6"
            onSubmit={async (event) => {
              event.preventDefault();
              setWorkspaceMessage("");
              const response = await fetch("/api/workspaces", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: workspaceName }),
              });
              const body = await response.json();
              if (!response.ok) {
                setWorkspaceMessage(body.error || "Could not create workspace.");
                return;
              }
              setActiveWorkspaceId(body.id);
              window.location.reload();
            }}
          >
            <label className="block text-left text-sm font-semibold text-white" htmlFor="first-workspace">Create your workspace</label>
            <input
              id="first-workspace"
              value={workspaceName}
              onChange={(event) => setWorkspaceName(event.target.value)}
              className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              placeholder="Workshop name"
              required
            />
            <button type="submit" className="mt-3 w-full rounded-full bg-cyan-600 px-4 py-3 text-sm font-semibold text-white">
              Create workspace
            </button>
            {workspaceMessage ? <p className="mt-3 text-sm text-rose-300" role="alert">{workspaceMessage}</p> : null}
          </form>
        ) : null}
      </Shell>
    );
  }

  if (stage.name === "invitation") {
    const finishInvitation = async (action: "accept" | "decline") => {
      setWorkspaceMessage("");
      try {
        const response = await fetch(`/api/access/invites/${action}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: stage.token }),
        });
        const body = response.status === 204 ? {} : await response.json();
        if (!response.ok) {
          setWorkspaceMessage(body.error || "Could not update invitation.");
          return;
        }
        if (body.workspaceId) setActiveWorkspaceId(body.workspaceId);
        const nextUrl = new URL(window.location.href);
        nextUrl.hash = "";
        window.history.replaceState({}, "", nextUrl);
        window.sessionStorage.removeItem("makerflow.invitationToken");
        window.location.reload();
      } catch {
        setWorkspaceMessage("Could not reach the server. Try again.");
      }
    };
    return (
      <Shell>
        <h1 className="text-xl font-semibold text-white">Workspace invitation</h1>
        <p className="mt-2 text-sm text-slate-400">
          {stage.email || "This signed-in account"} can accept or decline this one-time invitation.
        </p>
        <div className="mt-6 grid grid-cols-2 gap-3">
          <button type="button" onClick={() => void finishInvitation("decline")} className="rounded-full border border-slate-700 px-4 py-3 text-sm text-slate-200">
            Decline
          </button>
          <button type="button" onClick={() => void finishInvitation("accept")} className="rounded-full bg-cyan-600 px-4 py-3 text-sm font-semibold text-white">
            Accept
          </button>
        </div>
        {workspaceMessage ? <p className="mt-3 text-sm text-rose-300" role="alert">{workspaceMessage}</p> : null}
      </Shell>
    );
  }

  if (stage.name === "selectWorkspace") {
    return (
      <Shell>
        <h1 className="text-xl font-semibold text-white">Choose a workspace</h1>
        <p className="mt-2 text-sm text-slate-400">Select the workspace you want to use. Access is checked again on every request.</p>
        <div className="mt-6 space-y-3">
          {stage.workspaces.map((workspace) => (
            <button
              key={workspace.id}
              type="button"
              onClick={() => {
                setActiveWorkspaceId(workspace.id);
                window.location.reload();
              }}
              className="w-full rounded-2xl border border-slate-700 px-4 py-3 text-left hover:bg-slate-800"
            >
              <span className="block font-semibold text-white">{workspace.name}</span>
              <span className="text-xs text-slate-400">{workspace.role}</span>
            </button>
          ))}
        </div>
      </Shell>
    );
  }

  return (
    <AuthContext.Provider value={{ user: stage.user, logout: isEntraConfigured ? () => void signOut() : null }}>
      {children}
    </AuthContext.Provider>
  );
}
