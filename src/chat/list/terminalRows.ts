/**
 * The agents of the project's canvases that run in a terminal (an old Claude terminal, another CLI's), listed in the Chat
 * view beside the chats (the user, 2026-12-22: "canvas agents don't show up when we change to chat"). Each is a row of its
 * own, under its card's name, its state read from its terminal; opened, it shows a panel that sends it to its card
 * (`../TerminalAgentView.tsx`). The engine knows nothing of them: the list's engine changes never reach them.
 */
import { useMemo } from "react";
import { useStore } from "zustand";
import { isAgentCli } from "@/agents/capabilities";
import { canvasStore } from "@/canvas/canvasStore";
import type { ChatGroup, ListChat } from "@/engine/manage/chat";
import { threadOfPayload } from "@/engine/nodes";
import { groupFor } from "../chatGroups";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore, type AgentActivity } from "@/store/agentActivity";
import { terminalOf, useNodes, type NodeRecord } from "@/store/nodes";
import { terminalStatusStore, type TerminalStatus } from "@/store/terminalStatus";
import type { Workspace } from "@/store/workspaces";
import { freshChat } from "./freshChats";
import type { ChatCardFacts } from "./listView";

/** A terminal agent's row id: never an engine thread's. */
const PREFIX = "terminal:";
export const terminalRowId = (nodeId: string) => `${PREFIX}${nodeId}`;
export const isTerminalRow = (id: string) => id.startsWith(PREFIX);

/**
 * Whether `payload` is an agent that runs in a terminal and has a row: a CLI agent, not a chat (nor one in terminal view,
 * which has its chat's row), not an install run once. The plain terminal (a shell) and a custom command have none.
 */
export function listedTerminal(payload: TerminalPayload | undefined): payload is TerminalPayload {
  return payload !== undefined && isAgentCli(payload.agent) && !payload.engine && !payload.chatAside && !payload.oneShot;
}

/** The list row of node `nodeId`, by its card: its chat's thread, or its terminal row; none for another node. */
export function rowOfNode(nodes: Readonly<Record<string, NodeRecord>>, nodeId: string | undefined): string | undefined {
  const payload = nodeId ? terminalOf(nodes[nodeId]) : undefined;
  if (!nodeId || !payload) return undefined;
  return threadOfPayload(payload) ?? (listedTerminal(payload) ? terminalRowId(nodeId) : undefined);
}

type State = "working" | "waiting" | "idle";

function stateOf(status: TerminalStatus | undefined, activity: AgentActivity | undefined): State {
  if (status?.state !== "running") return "idle";
  if (activity?.activity === "waiting") return "waiting";
  return activity?.activity === "working" ? "working" : "idle";
}

/** An unnamed canvas group's name, as its chats' (`installChatGroups`). */
const UNNAMED = "Group";

/** One row object per terminal, name and state: the rows that did not change are not drawn again. */
const rows = new Map<string, ListChat>();

function rowOf(id: string, name: string, state: State, since: number | undefined, group: ChatGroup | null): ListChat {
  const at = since !== undefined && Number.isFinite(since) && since > 0 ? new Date(since).toISOString() : null;
  const key = `${id}\n${name}\n${state}\n${at}\n${group?.id ?? ""}\n${group?.name ?? ""}`;
  const had = rows.get(key);
  if (had) return had;
  const base = group ? { ...freshChat(id, name), group } : freshChat(id, name);
  // Working reads as a run under way, waiting as a question asked in its own screen ("elsewhere"), each since its
  // terminal said so; at rest it says no time, as a new chat.
  const row: ListChat =
    state === "working" ? { ...base, status: "running", runStartedAt: at, updatedAt: at ?? "" } : state === "waiting" ? { ...base, askedAt: at ?? "", updatedAt: at ?? "" } : base;
  rows.set(key, row);
  return row;
}

/** The terminal agents' rows and cards, from the nodes, statuses and activities given. */
export function terminalRowsOf(
  nodes: Readonly<Record<string, NodeRecord>>,
  isClosed: (id: string) => boolean,
  workspaces: readonly Workspace[],
  statuses: Readonly<Record<string, TerminalStatus>>,
  activities: Readonly<Record<string, AgentActivity>>,
  /** The canvas group each card stands in, as its chat's would be (`@/chat/chatGroups`): only the canvas on screen is known. */
  groupOfCard: (nodeId: string) => ChatGroup | null = () => null,
): { rows: ListChat[]; cards: Record<string, ChatCardFacts> } {
  const listed: ListChat[] = [];
  const cards: Record<string, ChatCardFacts> = {};
  for (const [nodeId, record] of Object.entries(nodes)) {
    const payload = terminalOf(record);
    if (!listedTerminal(payload) || isClosed(nodeId) || !workspaces.some(({ id }) => id === record.workspaceId)) continue;
    const id = terminalRowId(nodeId);
    const name = payload.name || payload.title;
    const state = stateOf(statuses[nodeId], activities[nodeId]);
    listed.push(rowOf(id, name, state, state === "idle" ? undefined : activities[nodeId]?.since, groupOfCard(nodeId)));
    // Under the agent that spawned it, a chat or a terminal, in their group (`./listView.ts` underParents).
    const parent = rowOfNode(nodes, payload.spawnedBy);
    cards[id] = { nodeId, name, agent: payload.agent, ...(parent ? { parent } : {}) };
  }
  return { rows: listed, cards };
}

/** The terminal agents' rows of the canvases `workspaces`, drawn again as their terminals change. */
export function useTerminalRows(workspaces: readonly Workspace[]): { rows: ListChat[]; cards: Record<string, ChatCardFacts> } {
  const nodes = useNodes((s) => s.nodes);
  const isClosed = useNodes((s) => s.isClosed);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useStore(agentActivityStore, (s) => s.activities);
  const frames = useStore(canvasStore, (s) => s.frames);
  return useMemo(
    () => terminalRowsOf(nodes, isClosed, workspaces, statuses, activities, (nodeId) => groupFor(frames, nodeId, UNNAMED)),
    [nodes, isClosed, workspaces, statuses, activities, frames],
  );
}
