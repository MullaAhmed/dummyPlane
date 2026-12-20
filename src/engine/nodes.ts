import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";

/** A chat run by the engine: a terminal node with no PTY of its own (`TerminalPayload.engine`). */
export const isEnginePayload = (payload: Pick<TerminalPayload, "engine"> | null | undefined): boolean => payload?.engine !== undefined;

/** Whether the node `nodeId` is a chat run by the engine: what starts, wakes or types into a PTY leaves it alone. */
export function isEngineNode(nodeId: string): boolean {
  return isEnginePayload(terminalOf(nodesStore.getState().nodes[nodeId]));
}
