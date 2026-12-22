/**
 * A chat in terminal view (`TerminalPayload.chatAside`, `./continueAsTerminal.ts`): its CLI holds the Claude session
 * in a terminal, and its engine thread is kept aside. The Chat view's client shows that thread read only: the gate
 * refuses a send, a mode (plan too), a model, a rewind, archiving it or bringing it back, an answer to a request, a
 * launch on it and its deletion (`./clientGate.ts`): any of them would start the engine's own Claude on the session
 * its CLI holds. The app's own way back calls the engine directly, never through the client's proxy.
 */
import { inTerminalView, nodeOfThread } from "./nodes";

/** The open node whose chat on thread `threadId` is in terminal view. */
export const asideNodeOf = (threadId: string): string | undefined => (threadId && inTerminalView(threadId) ? nodeOfThread(threadId) : undefined);

/** What the client may not do to a chat in terminal view: all it writes. Reading it, and the rest, stay open. */
const WRITES = new Set(["launch", "send", "mode", "model", "rename", "unarchive", "rewind", "delete", "aside"]);

/** The gate's ask `about` on thread `threadId` is refused: the chat is in terminal view. */
export const refusedAside = (about: string, threadId: string): boolean => WRITES.has(about) && !!threadId && inTerminalView(threadId);
