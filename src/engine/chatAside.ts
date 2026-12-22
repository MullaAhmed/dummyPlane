/**
 * A chat in terminal view (the Chat | Terminal switch, `TerminalPayload.chatAside` on feat/terminal-view): its agent
 * goes on in a terminal on the canvas, and its engine thread is set aside meanwhile. The Chat view's client shows that
 * thread read only: the gate refuses a send, a mode (plan too), a model, a rewind, archiving it or bringing it back,
 * an answer to a request, a launch on it and its deletion (`./clientGate.ts`): any of them would start the engine's own
 * Claude on the session its CLI holds (feat/terminal-view, `inTerminalView`).
 */
import { nodesStore, terminalOf } from "@/store/nodes";

type Aside = { chatAside?: { threadId?: unknown } | null };

/** The thread a node set aside in terminal view, if it did. */
export const asideThreadOf = (payload: unknown): string | undefined => {
  const id = (payload as Aside | undefined)?.chatAside?.threadId;
  return typeof id === "string" && id ? id : undefined;
};

/** The open node whose chat on thread `threadId` is in terminal view. */
export function asideNodeOf(threadId: string): string | undefined {
  if (!threadId) return undefined;
  const { nodes, isClosed } = nodesStore.getState();
  return Object.entries(nodes).find(([id, record]) => !isClosed(id) && asideThreadOf(terminalOf(record)) === threadId)?.[0];
}

/** What the client may not do to a chat in terminal view: all it writes. Reading it, and the rest, stay open. */
const WRITES = new Set(["launch", "send", "mode", "model", "rename", "unarchive", "rewind", "delete", "aside"]);

/** The gate's ask `about` on thread `threadId` is refused: the chat is in terminal view. */
export const refusedAside = (about: string, threadId: string): boolean => WRITES.has(about) && asideNodeOf(threadId) !== undefined;
