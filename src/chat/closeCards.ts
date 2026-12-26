import { removeFromStoredScene, removeNodes } from "@/agents/terminals";
import { loadScene } from "@/canvas/sceneCache";
import { readCardsOf } from "@/engine/cardsAnywhere";
import { nodesStore, terminalOf } from "@/store/nodes";
import { isOnScreen, screenWorkspaces } from "@/store/screen";
import { isCanvas } from "@/store/workspaces";

/** Takes these chats' cards off their canvases, the one on screen or not, with their notes and their hold on the engine. */
export function closeCards(nodeIds: readonly string[]) {
  const { nodes } = nodesStore.getState();
  for (const workspaceId of new Set(nodeIds.flatMap((id) => nodes[id]?.workspaceId ?? []))) {
    const ids = nodeIds.filter((id) => nodes[id]?.workspaceId === workspaceId);
    if (isOnScreen(workspaceId)) removeNodes(ids);
    else removeFromStoredScene(workspaceId, new Set(ids));
  }
}

/**
 * The same for chats by their id in the engine, their cards looked for on every canvas of every project, those not opened
 * yet included. A canvas that cannot be read keeps its card, which then says itself that its chat is gone.
 */
export async function closeCardsOf(threadIds: readonly string[]) {
  const canvases = screenWorkspaces().filter(isCanvas);
  await readCardsOf(threadIds).catch((error: unknown) => console.warn("a project could not be read: its chats' cards stay", error));
  await Promise.all(canvases.map(({ id }) => loadScene(id).catch((error: unknown) => console.warn("a canvas could not be read: its chats' cards stay", error))));
  const { nodes, isClosed } = nodesStore.getState();
  const here = Object.entries(nodes).filter(([id, node]) => !isClosed(id) && threadIds.includes(terminalOf(node)?.engine?.threadId ?? ""));
  closeCards(here.map(([id]) => id));
}
