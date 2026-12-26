import { createStore } from "zustand";
import { cachedElements } from "@/canvas/sceneCache";
import { agentNodes } from "@/ipc/db";
import { nodesStore, readStoredNode, type NodeRecord } from "@/store/nodes";

/*
 * The agents of canvases not read this run, from their rows alone: what the title bar's "need you" figure counts, the
 * roster follows and the notices name (`knownNodes`). A canvas read whole (`loadScene`) holds every stroke and picture for the rest of the run. Kept apart
 * from `nodesStore`: a node there is one whose scene can be read and written (`sceneAccess`).
 */
type Agents = Readonly<Record<string, NodeRecord>>;

export const canvasAgentsStore = createStore<{ byProject: Readonly<Record<string, Agents>> }>(() => ({ byProject: {} }));

/** Reads the agents of a project, in place of what was read of it before. */
export async function readCanvasAgents(projectId: string): Promise<void> {
  const rows = await agentNodes(projectId);
  const agents = Object.fromEntries(
    (rows ?? []).flatMap((row) => {
      const record = readStoredNode(row.workspaceId, row);
      return record ? [[row.id, record] as const] : [];
    }),
  );
  canvasAgentsStore.setState((s) => ({ byProject: { ...s.byProject, [projectId]: agents } }));
}

/** Drops the agents of a canvas that was closed: they are counted, followed and told of no more. */
export function forgetCanvasAgents(workspaceId: string) {
  canvasAgentsStore.setState((s) => ({
    byProject: Object.fromEntries(Object.entries(s.byProject).map(([id, agents]) => [id, Object.fromEntries(Object.entries(agents).filter(([, record]) => record.workspaceId !== workspaceId))])),
  }));
}

/** `nodes`, with the agents of the canvases not read since: a canvas once read says itself which of them are there. */
export function withUnreadAgents(nodes: Agents, byProject: Readonly<Record<string, Agents>>): Agents {
  const unread = Object.values(byProject).flatMap((agents) => Object.entries(agents).filter(([, record]) => cachedElements(record.workspaceId) === undefined));
  return unread.length > 0 ? { ...Object.fromEntries(unread), ...nodes } : nodes;
}

/** Every node known now: those in memory, and the agents of the canvases not read. For telling the person of an agent, never for acting on its canvas. */
export const knownNodes = (): Agents => withUnreadAgents(nodesStore.getState().nodes, canvasAgentsStore.getState().byProject);

/** The node `nodeId` as it is known now (`knownNodes`). */
export const knownNode = (nodeId: string): NodeRecord | undefined => nodesStore.getState().nodes[nodeId] ?? knownNodes()[nodeId];
