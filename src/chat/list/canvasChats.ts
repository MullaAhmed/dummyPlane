import { threadOfPayload } from "@/engine/nodes";
import { heldBy } from "@/kanban/carriedCards";
import { terminalOf, type NodeRecord } from "@/store/nodes";
import type { Workspace } from "@/store/workspaces";
import { doingOf } from "./doing";
import type { ChatCardFacts } from "./listView";
import { rowOfNode } from "./terminalRows";

/**
 * The card of each chat that has one on a canvas of the open project, by the chat's id in the engine; and those whose
 * thread was never launched, which the engine does not know yet. The canvas and the Chat view are two views of the same
 * agents: this is the one list both read (the own list, `./useChatList.ts`, and the chat page, `../client/bridge.ts`). A
 * chat whose card was closed is in neither; its conversation stays in the engine, to be opened again.
 */
export function cardsOfChats(nodes: Readonly<Record<string, NodeRecord>>, isClosed: (id: string) => boolean, workspaces: readonly Workspace[]): { cards: Record<string, ChatCardFacts>; unlaunched: ReadonlySet<string> } {
  const cards: Record<string, ChatCardFacts> = {};
  const unlaunched = new Set<string>();
  for (const [nodeId, record] of Object.entries(nodes)) {
    const payload = terminalOf(record);
    // A chat in terminal view keeps its row, and its card.
    const threadId = threadOfPayload(payload);
    if (!payload || !threadId || isClosed(nodeId) || !workspaces.some(({ id }) => id === record.workspaceId)) continue;
    const held = heldBy(nodeId)[0];
    const board = held && nodes[held.boardId];
    const column = board?.kind === "kanban" ? board.payload.columns.find(({ cardIds }) => cardIds.includes(held.card.id))?.title : undefined;
    // The row of the agent that spawned this one (a chat or a terminal agent): its row stands under its parent's in their group.
    const parent = rowOfNode(nodes, payload.spawnedBy);
    const doing = doingOf(payload);
    cards[threadId] = { nodeId, name: payload.name, ...(doing ? { doing } : {}), ...(column ? { column } : {}), ...(payload.chatAside ? { terminal: true as const } : {}), ...(parent ? { parent } : {}) };
    if (payload.engine && !payload.engine.launched) unlaunched.add(threadId);
  }
  return { cards, unlaunched };
}
