import { loadScene } from "@/canvas/sceneCache";
import type { Point } from "@/agents/terminals";
import { nodesStore } from "@/store/nodes";
import { closedHolding } from "@/store/closedCanvases";
import { everyClosedCanvas } from "@/store/places";
import { screenWorkspaces } from "@/store/screen";
import { isCanvas } from "@/store/workspaces";
import { messages } from "@/i18n";
import { readCardsOf } from "./cardsAnywhere";
import { engineMessages } from "./messages";
import { placeChatOf } from "./placeChat";
import { heldImport } from "./imports";
import { threadOfPayload } from "./nodes";
import type { Raw } from "./reducer";
import { shellStore } from "./roster";

/** A chat's card, and the canvas it stands on. */
export interface ChatCard {
  workspaceId: string;
  nodeId: string;
}

/**
 * The card of the chat `threadId` on any canvas of any project, those not opened yet included; none once it was
 * closed. Throws when a canvas or a project cannot be read: a second card must not be placed on a guess.
 */
export async function cardOfThread(threadId: string): Promise<ChatCard | null> {
  const canvases = screenWorkspaces().filter(isCanvas);
  await Promise.all([...canvases.map((workspace) => loadScene(workspace.id)), readCardsOf([threadId])]);
  const { nodes, isClosed } = nodesStore.getState();
  // A chat in terminal view too: its thread is its card's, never a second one's.
  const found = Object.entries(nodes).find(([id, node]) => node.kind === "terminal" && threadOfPayload(node.payload) === threadId && !isClosed(id));
  return found ? { nodeId: found[0], workspaceId: found[1].workspaceId } : null;
}

/** The closed canvas that holds the card of chat `threadId`, and the card: a chat has one card, whether its canvas is open or not. */
export const closedCardOf = (threadId: string) => closedHolding(everyClosedCanvas(), (agent) => agent.threadId === threadId);

/** The person asked for an agent of a closed canvas: the canvas opens again, on its card. Throws when it does not open: no second card is made instead. */
export async function reopenOn(workspaceId: string, nodeId: string): Promise<ChatCard> {
  const { reopenCanvas } = await import("@/shell/workspaceActions");
  if (!(await reopenCanvas(workspaceId, { nodeId }))) throw new Error(messages(engineMessages).carry.why.canvasNotOpened);
  await loadScene(workspaceId);
  return { workspaceId, nodeId };
}

/** `cardOfThread` for the person, who asked to see the chat: a closed canvas that holds it opens again. */
export async function cardForPerson(threadId: string): Promise<ChatCard | null> {
  const card = await cardOfThread(threadId);
  if (card) return card;
  const held = closedCardOf(threadId);
  return held ? reopenOn(held.canvas.id, held.agent.id) : null;
}

const opening = new Map<string, Promise<ChatCard | null>>();

/**
 * Shows the chat `threadId` of the engine's list: its card when it has one, else a new one on the canvas `workspaceId`,
 * at `center`, with its title, its model and its folder. One chat has one card: its tools act as the card it was bound
 * to last, so a second one would take them from the first. Null for a chat the list does not hold, or whose folder
 * the engine no longer knows.
 */
export function openThread(workspaceId: string, threadId: string, center: Point): Promise<ChatCard | null> {
  const under = opening.get(threadId);
  if (under) return under;
  const opened = cardOrNew(workspaceId, threadId, center).finally(() => opening.delete(threadId));
  opening.set(threadId, opened);
  return opened;
}

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

async function cardOrNew(workspaceId: string, threadId: string, center: Point): Promise<ChatCard | null> {
  const card = await cardForPerson(threadId);
  if (card) return card;
  const { records, archived, projects } = shellStore.getState().shell;
  const thread = records[threadId] ?? archived[threadId];
  // An import not gated runs in full access without the guard, and may be the copy of a chat's own session: only the
  // gate opens it (`./sessions.ts`), never a card placed on it as it is.
  if (heldImport(threadId, thread)) throw new Error(messages(engineMessages).carry.why.held);
  const cwd = text(thread?.worktreePath) ?? projects[text(thread?.projectId) ?? ""]?.workspaceRoot;
  if (!thread || !cwd) return null;
  const nodeId = await placeChatOf(workspaceId, center, { threadId, cwd, title: text(thread.title), model: text((thread.modelSelection as Raw | undefined)?.model) });
  return nodeId ? { nodeId, workspaceId } : null;
}
