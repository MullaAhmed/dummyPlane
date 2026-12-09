import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { isAlive, statusOf } from "@/store/terminalStatus";
import { agentStateOf } from "./agentState";

/**
 * Whether closing a terminal asks first: its process runs (or starts again), and ending it would end a session. An
 * install or another one-shot command is a task, not an agent: while it prints it asks, once it is quiet it closes
 * without a question, the shell it left open having nothing to lose.
 */
export function closingNeedsAsk(nodeId: string): boolean {
  if (!isAlive(nodeId)) return false;
  if (terminalOf(nodesStore.getState().nodes[nodeId])?.oneShot !== true) return true;
  return agentStateOf(statusOf(nodeId), agentActivityStore.getState().activities[nodeId]) === "working";
}
