import { removeFromStoredScene, removeNodes } from "@/agents/terminals";
import { loadScene } from "@/canvas/sceneCache";
import { nodesStore, terminalOf } from "@/store/nodes";
import { isCanvas, workspacesStore } from "@/store/workspaces";

/** Takes these chats' cards off their canvases, the one on screen or not, with their notes and their hold on the engine. */
export function closeCards(nodeIds: readonly string[]) {
  const { nodes } = nodesStore.getState();
  const { activeId } = workspacesStore.getState();
  for (const workspaceId of new Set(nodeIds.flatMap((id) => nodes[id]?.workspaceId ?? []))) {
    const ids = nodeIds.filter((id) => nodes[id]?.workspaceId === workspaceId);
    if (workspaceId === activeId) removeNodes(ids);
    else removeFromStoredScene(workspaceId, new Set(ids));
  }
}

/**
 * The same for chats by their id in the engine, their cards looked for on every canvas of the project, those not opened
 * yet included. A canvas that cannot be read keeps its card, which then says itself that its chat is gone.
 */
export async function closeCardsOf(threadIds: readonly string[]) {
  const canvases = workspacesStore.getState().workspaces.filter(isCanvas);
  await Promise.all(canvases.map(({ id }) => loadScene(id).catch((error: unknown) => console.warn("a canvas could not be read: its chats' cards stay", error))));
  const { nodes, isClosed } = nodesStore.getState();
  const here = Object.entries(nodes).filter(([id, node]) => !isClosed(id) && canvases.some((canvas) => canvas.id === node.workspaceId) && threadIds.includes(terminalOf(node)?.engine?.threadId ?? ""));
  closeCards(here.map(([id]) => id));
}
