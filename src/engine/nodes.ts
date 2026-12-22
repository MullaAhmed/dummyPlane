import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, sessionOf } from "@/store/nodes";

/** A chat run by the engine: a terminal node with no PTY of its own (`TerminalPayload.engine`). */
export const isEnginePayload = (payload: Pick<TerminalPayload, "engine"> | null | undefined): boolean => payload?.engine !== undefined;

/** Whether the node `nodeId` is a chat run by the engine: what starts, wakes or types into a PTY leaves it alone. */
export function isEngineNode(nodeId: string): boolean {
  return isEnginePayload(sessionOf(nodesStore.getState().nodes[nodeId]));
}

/**
 * The engine thread a node is the agent of: its chat's, or the one its chat keeps aside in terminal view
 * (`TerminalPayload.chatAside`). Whatever finds a chat's card by its thread reads this: an aside thread has its card,
 * and a second one would put two processes on its session.
 */
export const threadOfPayload = (payload: Pick<TerminalPayload, "engine" | "chatAside"> | null | undefined): string | undefined =>
  payload?.engine?.threadId ?? payload?.chatAside?.threadId;

/** The open node whose thread is `threadId`, a chat or a chat in terminal view. */
export const nodeOfThread = (threadId: string): string | undefined =>
  Object.entries(nodesStore.getState().nodes).find(([id, record]) => !nodesStore.getState().isClosed(id) && threadOfPayload(sessionOf(record)) === threadId)?.[0];

/** Whether thread `threadId` is a chat's kept aside in terminal view: nothing but its node's way back may run it. */
export const inTerminalView = (threadId: string): boolean =>
  Object.entries(nodesStore.getState().nodes).some(([id, record]) => !nodesStore.getState().isClosed(id) && sessionOf(record)?.chatAside?.threadId === threadId);
