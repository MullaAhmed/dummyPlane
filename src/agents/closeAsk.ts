import { chatStore } from "@/engine/chatStore";
import { isEngineNode } from "@/engine/nodes";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, sessionOf, terminalOf } from "@/store/nodes";
import { isAlive, statusOf } from "@/store/terminalStatus";
import { agentStateOf } from "./agentState";

/** Chat `nodeId` stands ready and was never used: no message sent, none under way, nothing written or attached. */
function untouched(nodeId: string): boolean {
  const { links, chats, drafts, files, outbox } = chatStore.getState();
  const chat = chats[nodeId];
  // Its card remembers a launch the stream may not have told of yet.
  if (sessionOf(nodesStore.getState().nodes[nodeId])?.engine?.launched) return false;
  return links[nodeId]?.state === "ready" && !chat?.launched && !chat?.entries.length && !drafts[nodeId]?.trim() && !files[nodeId]?.length && !outbox[nodeId];
}

/**
 * Whether closing a terminal asks first: its process runs (or starts again), and ending it would end a session. An
 * install or another one-shot command is a task, not an agent: while it prints it asks, once it is quiet it closes
 * without a question, the shell it left open having nothing to lose.
 */
export function closingNeedsAsk(nodeId: string): boolean {
  // A chat asks whether or not the engine can be heard: its card reads stopped while it cannot, and its agent may not be.
  // One nothing was ever said in, nor written in its field, has nothing to lose: it closes at once.
  if (isEngineNode(nodeId)) return chatStore.getState().links[nodeId]?.state !== "gone" && !untouched(nodeId);
  if (!isAlive(nodeId)) return false;
  if (terminalOf(nodesStore.getState().nodes[nodeId])?.oneShot !== true) return true;
  return agentStateOf(statusOf(nodeId), agentActivityStore.getState().activities[nodeId]) === "working";
}
