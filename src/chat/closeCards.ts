import { closingNeedsAsk } from "@/agents/closeAsk";
import { requestCloseOn, takeOff } from "@/agents/closeAnywhere";
import { withSpawnedChildren } from "@/agents/spawnFamily";
import { removeFromStoredScene, removeNodes } from "@/agents/terminals";
import { loadScene } from "@/canvas/sceneCache";
import { standingCards } from "@/engine/archivedCards";
import { readCardsOf, readTerminalOf } from "@/engine/cardsAnywhere";
import { nodeOfThread } from "@/engine/nodes";
import { sessionOfImport, terminalOfImport } from "@/engine/terminalImports";
import { nodesStore } from "@/store/nodes";
import { isOnScreen } from "@/store/screen";
import { uiStore } from "@/store/ui";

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
  closeCards((await standingCards(threadIds)).map(({ nodeId }) => nodeId));
}

/**
 * "Close" pressed in the chats' page on the chats `said`, by their ids in the engine: what the Close of their cards does, on
 * whatever canvas of whatever project, a chat in terminal view and a terminal's conversation too. One question for all, which
 * names the sub-agents they leave (`CloseAgentDialog`, with its Undo); nothing stops before its yes. Throws when a project or a
 * canvas cannot be read: what would close is not known then.
 */
export async function requestCloseChats(said: unknown): Promise<void> {
  const threadIds = Array.isArray(said) ? said.filter((id): id is string => typeof id === "string") : [];
  if (threadIds.length === 0) return;
  await readCardsOf(threadIds);
  for (const id of threadIds) {
    const session = sessionOfImport(id);
    if (session && !nodeOfThread(id)) await readTerminalOf(session);
  }
  const ids = [...new Set(threadIds.flatMap((id) => nodeOfThread(id) ?? terminalOfImport(id) ?? []))];
  const canvasOf = (id: string) => nodesStore.getState().nodes[id].workspaceId;
  if (ids.length === 1) return requestCloseOn(canvasOf(ids[0]), ids[0]);
  await Promise.all([...new Set(ids.map(canvasOf))].map((id) => loadScene(id)));
  const closing = withSpawnedChildren({ agents: ids, remove: ids });
  if (ids.some(closingNeedsAsk) || closing.children) return uiStore.getState().setClosing(closing);
  for (const canvas of new Set(ids.map(canvasOf))) takeOff(canvas, ids.filter((id) => canvasOf(id) === canvas));
}
