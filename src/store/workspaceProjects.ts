import { createStore } from "zustand";
import { workspacesStore } from "./workspaces";

/**
 * The project of every workspace read this run, every project's. The workspaces store holds the open project's alone,
 * while the agents of a project left for another keep running, their nodes still in memory: this is how one of them
 * is told to be of another project, and which. Never emptied on a switch; a lookup in Rust (`projectsOfNodes`) fills
 * in a workspace read before it was installed.
 */
export const workspaceProjectsStore = createStore<{ projectOf: Readonly<Record<string, string>> }>(() => ({ projectOf: {} }));

/** Keeps the project of each of `pairs` (workspace id, project id). */
export function rememberWorkspaceProjects(pairs: Iterable<readonly [workspaceId: string, projectId: string]>) {
  const known = workspaceProjectsStore.getState().projectOf;
  const fresh = [...pairs].filter(([workspaceId, projectId]) => known[workspaceId] !== projectId);
  if (fresh.length === 0) return;
  workspaceProjectsStore.setState({ projectOf: { ...known, ...Object.fromEntries(fresh) } });
}

const remember = (workspaces: readonly { id: string; projectId: string }[]) => rememberWorkspaceProjects(workspaces.map((w) => [w.id, w.projectId] as const));

remember(workspacesStore.getState().workspaces);
workspacesStore.subscribe((state, previous) => {
  if (state.workspaces !== previous.workspaces) remember(state.workspaces);
});
