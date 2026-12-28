/**
 * Who needs the person, for the Chat view's client, where the canvas shows it on the card: an agent that reported it is
 * blocked (`../BlockedCard.tsx`), and a chat whose reply ends on a question, which is known only of a chat that is read.
 */
import type { WaitingAgent } from "@/agents/waitingAgents";
import { AGENTS } from "@/agents/catalog";
import { openChat } from "@/engine/chatSession";
import { chatStore } from "@/engine/chatStore";
import { isEnginePayload } from "@/engine/nodes";
import { chatPhase } from "@/engine/reducer";
import { messages } from "@/i18n";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodeNameOf, nodesStore, terminalOf, type NodeRecord } from "@/store/nodes";
import { standsBlocked } from "../blocked";
import { chatMessages } from "../messages";

/** What a blocked agent needs, in its card's words. */
export function blockedFor(nodeId: string, payload: TerminalPayload) {
  const chat = chatStore.getState().chats[nodeId];
  // A chat not read yet: what the engine's list says of it.
  const phase = chat ? chatPhase(chat) : agentActivityStore.getState().activities[nodeId]?.activity === "working" ? "running" : "idle";
  if (!payload.lastReport || !standsBlocked(payload, phase)) return undefined;
  const { nodes, isClosed } = nodesStore.getState();
  const parent = payload.spawnedBy;
  const to = parent !== undefined && !isClosed(parent) ? nodeNameOf(nodes[parent]) : undefined;
  const t = messages(chatMessages).blocked;
  return { title: t.title, what: payload.lastReport.summary, note: to ? t.told(to) : t.how, write: t.write };
}

/** The blocked chats of `workspaceIds` that nothing else says wait: for the page's way to the next agent that needs the person. */
export function blockedAgents(workspaceIds: readonly string[], nodes: Readonly<Record<string, NodeRecord>>, activities: Readonly<Record<string, { activity: string; since: number } | undefined>>): WaitingAgent[] {
  return Object.entries(nodes).flatMap(([id, record]) => {
    const payload = terminalOf(record);
    const now = activities[id];
    if (!payload || !isEnginePayload(payload) || payload.lastReport?.status !== "blocked" || !workspaceIds.includes(record.workspaceId)) return [];
    if (now?.activity === "working" || now?.activity === "waiting" || nodesStore.getState().isClosed(id)) return [];
    return [{ id, kind: "terminal" as const, name: payload.name || AGENTS[payload.agent].label, workspaceId: record.workspaceId, since: now?.since ?? 0, message: payload.lastReport.summary, decision: "blocked" as const }];
  });
}

/** The chat of the thread on a page's screen, read as its card reads it when drawn: once, whoever asks first. */
export function hearThread(threadId: string): void {
  const { nodes, isClosed } = nodesStore.getState();
  for (const [nodeId, record] of Object.entries(nodes)) {
    const payload = terminalOf(record);
    if (payload?.engine?.threadId === threadId && !isClosed(nodeId)) return openChat(nodeId, payload);
  }
}
