import { useRef, useSyncExternalStore } from "react";
import { agentStateIn } from "@/agents/agentState";
import { missionFleetOn } from "@/agents/boardLinks";
import { isClosedNode } from "@/agents/closedNode";
import { hasReported, hasSpawnedAtWork } from "@/agents/spawnFamily";
import { messages } from "@/i18n";
import { formatDuration } from "@/lib/format";
import { missionOf } from "@/mission/store";
import { isAsleep, type KanbanCard, type KanbanPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { backgroundOf, backgroundTasksStore } from "@/store/backgroundTasks";
import { nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { limitOf, limitStore } from "@/usage/limit";
import { carriersOn, inProgress, missionHolder, type OnCard } from "./carriedCards";
import { columnOf } from "./board";
import { doneColumn } from "./githubSync";
import { kanbanMessages } from "./messages";

/**
 * What a card says of the agent on it, read from the agent and never stored: a card in progress whose agent rests,
 * sleeps, stopped or ran out of usage must not claim that work goes on (17 Dec 2026: cards read "is working on it"
 * for the ten minutes their agents sat at the usage limit). The board's chips draw it and linked_boards answers it.
 * A card nobody's report moves says who holds it instead, and since when nothing was heard of it (`KanbanCard.held`).
 */

/**
 * `tasks`: its turn is over, and something it started still runs (a sub-agent, a command behind it). `limit`: at its usage
 * limit. `left`: its agent quit, its shell runs. `closed`: its terminal is gone from the canvas.
 */
export type CarrierMark = "working" | "waiting" | "tasks" | "idle" | "limit" | "asleep" | "starting" | "stopped" | "left" | "closed";

/** The agent on a card and where it stands; `resets`: when its usage limit does, as its screen words it, without the zone. */
export interface CarrierView {
  id: string;
  name: string;
  mark: CarrierMark;
  resets?: string;
}

/** The agent that holds a card (`KanbanCard.held`); no name once its terminal is gone. `at`: when it last touched it. */
export interface HolderView {
  holder: string;
  at: number;
}

/** A held card with no word of its holder for this long says so on its face. */
export const QUIET_MS = 30 * 60_000;

/** Where the agent `nodeId` stands, as a card says it. */
function markOf(nodeId: string): Pick<CarrierView, "mark" | "resets"> {
  if (isClosedNode(nodeId)) return { mark: "closed" };
  const { nodes } = nodesStore.getState();
  const state = agentStateIn(nodeId, nodes, terminalStatusStore.getState().statuses, agentActivityStore.getState().activities);
  switch (state) {
    case "starting":
      return { mark: "starting" };
    case "working":
    case "waiting":
      return { mark: agentActivityStore.getState().activities[nodeId]?.deciding ? "working" : state };
    case "left":
      return { mark: "left" };
    case "stopped":
    case null:
      return { mark: isAsleep(terminalOf(nodes[nodeId])) ? "asleep" : "stopped" };
    case "active":
    case "ready":
    case "done": {
      const limit = limitOf(nodeId);
      if (limit) return { mark: "limit", ...(limit.resets ? { resets: limit.resets.replace(/\s*\([^)]*\)\s*$/, "") } : {}) };
      if (hasSpawnedAtWork(nodeId) || (backgroundOf(nodeId)?.running ?? 0) > 0) return { mark: "tasks" };
      return { mark: state === "active" ? "starting" : "idle" };
    }
  }
}

/**
 * The agents on a board's cards, found in one pass over the nodes: those that carry them (`carriersOn`), and on a running
 * mission's board the agent on the card's task until it reports it done (one blocked may be answered and go on: its alert
 * gives way then, `carrierView`), or the ad-hoc one its Fleet opened for it (`./adHocCards`) until it reports.
 */
function agentsOn(boardId: string): (cardId: string) => OnCard | undefined {
  const { nodes } = nodesStore.getState();
  const carriers = carriersOn(boardId);
  const fleetId = missionFleetOn(boardId);
  if (!fleetId) return (cardId) => carriers.get(cardId);
  const adHoc = new Map((missionOf(nodes[fleetId])?.adHoc ?? []).filter((one) => one.board === boardId && nodes[one.nodeId] && !hasReported(one.nodeId)).map((one) => [one.card, { id: one.nodeId, name: nodeNameOf(nodes[one.nodeId]) }]));
  return (cardId) => {
    const member = carriers.get(cardId) ? undefined : missionHolder(fleetId, cardId);
    return carriers.get(cardId) ?? (member && !member.done ? { id: member.id, name: member.name } : adHoc.get(cardId));
  };
}

/**
 * The agent on the card (`on`), and where it stands; undefined for a card in the done column unless its agent is at work.
 * A report that stands (blocked, failed: `agentStatus`) keeps its say until the agent works again.
 */
function carrierView(on: OnCard, board: KanbanPayload, card: KanbanCard): CarrierView | undefined {
  const { mark, resets } = markOf(on.id);
  const live = mark === "working" || mark === "waiting";
  if ((card.agentStatus === "blocked" || card.agentStatus === "failed") && (!live || hasReported(on.id))) return undefined;
  if (!live && columnOf(board, card.id)?.id === doneColumn(board)?.id) return undefined;
  return { id: on.id, name: on.name, mark, ...(resets ? { resets } : {}) };
}

/** Who holds the card, while it stands in progress with no agent on it. */
function holderView(board: KanbanPayload, card: KanbanCard): HolderView | undefined {
  if (!card.held || !inProgress(board, card.id)) return undefined;
  const { by, at } = card.held;
  return { holder: isClosedNode(by) ? "" : nodeNameOf(nodesStore.getState().nodes[by]), at };
}

/** In words, for a tool's answer: "usage limit until 8:50pm", "idle". */
export function carrierWords({ mark, resets }: Pick<CarrierView, "mark" | "resets">): string {
  const c = messages(kanbanMessages).carrier;
  return mark === "limit" ? c.limit(resets) : c.words[mark];
}

/** What a board's cards say of their agents, by card: only those that have something to say. */
export interface BoardAgents {
  carriers: Readonly<Record<string, CarrierView>>;
  holders: Readonly<Record<string, HolderView>>;
}

const NONE: BoardAgents = { carriers: {}, holders: {} };

export function boardAgents(boardId: string): BoardAgents {
  const record = nodesStore.getState().nodes[boardId];
  if (record?.kind !== "kanban") return NONE;
  const board = record.payload;
  const on = agentsOn(boardId);
  const carriers: Record<string, CarrierView> = {};
  const holders: Record<string, HolderView> = {};
  for (const card of Object.values(board.cards)) {
    const agent = card.agent ? on(card.id) : undefined;
    const carrier = agent && carrierView(agent, board, card);
    if (carrier) carriers[card.id] = carrier;
    const held = carrier ? undefined : holderView(board, card);
    if (held) holders[card.id] = held;
  }
  return { carriers, holders };
}

/** What linked_boards adds to a card's line, of what its board's cards say (`agents`): where the agent on it stands, or who holds it and since when nothing was heard. */
export function cardState(callerId: string, agents: BoardAgents, card: KanbanCard, now = Date.now()): { agent_state?: string; held_by?: string } {
  const carrier = agents.carriers[card.id];
  if (carrier) return { agent_state: carrierWords(carrier) };
  const held = agents.holders[card.id];
  if (!held) return {};
  return { held_by: messages(kanbanMessages).carrier.heldAnswer(card.held?.by === callerId ? "you" : held.holder, formatDuration(now - held.at)) };
}

const subscribeAgents = (changed: () => void) => {
  const offs = [nodesStore, terminalStatusStore, agentActivityStore, backgroundTasksStore, limitStore].map((store) => store.subscribe(changed));
  return () => offs.forEach((off) => off());
};

/** `now`, where what is said of a card is the same object as in `before` while it says the same: its card is not drawn again. */
function kept<T extends object>(before: Readonly<Record<string, T>>, now: Readonly<Record<string, T>>): Record<string, T> {
  return Object.fromEntries(Object.entries(now).map(([id, view]) => [id, before[id] && JSON.stringify(before[id]) === JSON.stringify(view) ? before[id] : view]));
}

/** `boardAgents`, live. One reading for the board, not one a card; the same object until something it says changes. */
export function useBoardAgents(boardId: string): BoardAgents {
  const last = useRef<{ key: string; value: BoardAgents }>({ key: "", value: NONE });
  return useSyncExternalStore(subscribeAgents, () => {
    const value = boardAgents(boardId);
    const key = JSON.stringify(value);
    if (key !== last.current.key) last.current = { key, value: { carriers: kept(last.current.value.carriers, value.carriers), holders: kept(last.current.value.holders, value.holders) } };
    return last.current.value;
  });
}
