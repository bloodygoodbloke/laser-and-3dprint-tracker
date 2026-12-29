import { useEffect, useState } from "react";
import { setActiveWorkspaceId } from "./auth";

interface Workspace {
  id: string;
  name: string;
  role: string;
}

export default function WorkspaceSettingsCard({ activeWorkspaceId }: { activeWorkspaceId: string }) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [newName, setNewName] = useState("");
  const [message, setMessage] = useState("");

  const load = async () => {
    const response = await fetch("/api/workspaces");
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Could not load workspaces.");
    setWorkspaces(body.workspaces);
  };

  useEffect(() => {
    void load().catch((error) => setMessage(error instanceof Error ? error.message : "Could not load workspaces."));
  }, [activeWorkspaceId]);

  const updateActiveName = async () => {
    const active = workspaces.find((workspace) => workspace.id === activeWorkspaceId);
    if (!active?.name.trim()) return;
    const response = await fetch(`/api/workspaces/${activeWorkspaceId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: active.name }),
    });
    const body = await response.json();
    if (!response.ok) return setMessage(body.error || "Could not update workspace.");
    setMessage("Workspace updated.");
    await load();
  };

  const createWorkspace = async () => {
    const response = await fetch("/api/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newName }),
    });
    const body = await response.json();
    if (!response.ok) return setMessage(body.error || "Could not create workspace.");
    setActiveWorkspaceId(body.id);
    window.location.reload();
  };

  const active = workspaces.find((workspace) => workspace.id === activeWorkspaceId);

  return (
    <section className="rounded-3xl border border-slate-800 bg-slate-900 p-6">
      <h2 className="text-xl font-semibold">Workspace</h2>
      <p className="mt-2 text-sm text-slate-400">Create separate workspaces and manage the active workspace name.</p>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 p-4">
          <label className="text-sm font-semibold" htmlFor="workspace-name">Active workspace name</label>
          <input
            id="workspace-name"
            value={active?.name ?? ""}
            onChange={(event) => setWorkspaces((current) => current.map((workspace) =>
              workspace.id === activeWorkspaceId ? { ...workspace, name: event.target.value } : workspace
            ))}
            className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
          />
          <button type="button" onClick={() => void updateActiveName()} className="mt-3 rounded-full bg-cyan-600 px-4 py-2 text-sm font-semibold text-white">
            Save name
          </button>
        </div>
        <div className="rounded-2xl border border-slate-800 p-4">
          <label className="text-sm font-semibold" htmlFor="new-workspace-name">Create workspace</label>
          <input
            id="new-workspace-name"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
            placeholder="Workspace name"
          />
          <button type="button" onClick={() => void createWorkspace()} className="mt-3 rounded-full border border-slate-700 px-4 py-2 text-sm font-semibold">
            Create and switch
          </button>
        </div>
      </div>
      {workspaces.length > 1 ? (
        <div className="mt-4">
          <label className="text-sm font-semibold" htmlFor="workspace-switcher">Switch workspace</label>
          <select
            id="workspace-switcher"
            value={activeWorkspaceId}
            onChange={(event) => {
              setActiveWorkspaceId(event.target.value);
              window.location.reload();
            }}
            className="ml-3 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2"
          >
            {workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name} ({workspace.role})</option>)}
          </select>
        </div>
      ) : null}
      {message ? <p className="mt-3 text-sm text-cyan-300" role="status">{message}</p> : null}
    </section>
  );
}
