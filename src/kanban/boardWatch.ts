import { isClosedNode } from "@/agents/closedNode";
import { hasReported, spawnedByOf } from "@/agents/spawnFamily";
import { missionFleetOn, wiredBoardsOf } from "@/agents/boardLinks";
import { messages } from "@/i18n";
import { editMessages } from "@/mcp/editMessages";
import { notify } from "@/mission/events";
import type { KanbanCard, KanbanPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { backgroundOf } from "@/store/backgroundTasks";
import { nodesStore, terminalOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { limitOf } from "@/usage/limit";
import { updateCard } from "./board";
import { carrierOf, heldBy, inProgress } from "./carriedCards";
import { workCards } from "./carried";
import { flagCard } from "./missionLink";
import { unwrittenWork } from "./unwritten";

/**
 * What no event of a board tells, looked at by the missions' clock (`@/mission/clock`, every 15 s):
 * - an agent closed with no report leaves its card in progress: the card says so, for good (its record goes at the next
 *   launch, its live state with it), until another agent takes it or the close is undone;
 * - an agent at rest with cards it put in progress itself (`KanbanCard.held`), which no report moves: one line, once for
 *   each card and stay. The case that made this (17 Dec 2026): two cards finished at 18:46 and 18:53, noted so by the very
 *   agent that held them, and still In progress at 20:21, when the user asked. Never a loop: the card keeps that it was
 *   told (`told`) until it leaves the column. Never over the user's typing or a dialog: the line goes through `notify`;
 * - an agent with a board wired to it that worked and changed nothing on it: one line at its rest (`checkStale`). The
 *   board lags otherwise until the user asks, as an agent forgets it over a long session.
 */

/**
 * At rest this long with cards it holds, an agent is reminded of them. Not at its turn's end, which is a wait more often
 * than not and would spend the one line; under the ten minutes after which an idle agent sleeps (`@/agents/idleStop`).
 */
export const HELD_REST_MS = 8 * 60_000;

/** The work since it last changed a board that is worth a word, and how long the agent rests before it is said. */
export const STALE_WORK_MS = 3 * 60_000;
export const STALE_REST_MS = 2 * 60_000;

/** The most one look counts as work, the clock's own pace: a PC that slept between two looks worked none of it. */
const LOOK_MS = 15_000;
let looked = 0;

const boardOf = (boardId: string): KanbanPayload | null => {
  const record = nodesStore.getState().nodes[boardId];
  return record?.kind === "kanban" ? record.payload : null;
};

const write = (boardId: string, next: KanbanPayload) => nodesStore.getState().update(boardId, { cards: next.cards });

/** The cards in progress of agents closed with no report say it; one whose agent is back says it no more. */
function checkClosed() {
  for (const [id, record] of Object.entries(nodesStore.getState().nodes)) {
    for (const { board: boardId, card: cardId } of workCards(terminalOf(record))) {
      const board = boardOf(boardId);
      const card = board?.cards[cardId];
      if (!board || !card || carrierOf(boardId, cardId)?.id !== id || missionFleetOn(boardId)) continue;
      const gone = isClosedNode(id) && !hasReported(id);
      if (gone && !card.agentStatus && inProgress(board, cardId)) write(boardId, flagCard(board, cardId, "gone"));
      else if (!gone && card.agentStatus === "gone") write(boardId, updateCard(board, cardId, { agentStatus: undefined }));
    }
  }
}

/** How long the agent has rested at its prompt with nothing of its own running behind it; null when it does not. */
function restedFor(nodeId: string, now: number): number | null {
  const activity = agentActivityStore.getState().activities[nodeId];
  if (!isRunning(nodeId) || isClosedNode(nodeId) || activity?.activity !== "idle" || activity.left) return null;
  // At its limit it cannot act on the line; a command it left running is what it waits for.
  if (limitOf(nodeId) || (backgroundOf(nodeId)?.running ?? 0) > 0) return null;
  // A line typed into a sub-agent that reported is new work to it, and seats it again.
  if (spawnedByOf(nodeId) !== undefined && hasReported(nodeId)) return null;
  return now - activity.since;
}

function checkHeld(now: number) {
  const holders = new Set<string>();
  for (const [boardId, record] of Object.entries(nodesStore.getState().nodes)) {
    if (record.kind !== "kanban" || missionFleetOn(boardId)) continue;
    for (const card of Object.values(record.payload.cards)) if (card.held && !card.held.told) holders.add(card.held.by);
  }
  for (const holder of holders) {
    const rested = restedFor(holder, now);
    if (rested === null || rested < HELD_REST_MS) continue;
    const cards = heldBy(holder).filter(({ boardId, card }) => !card.held?.told && !missionFleetOn(boardId) && !carrierOf(boardId, card.id));
    if (cards.length === 0) continue;
    for (const { boardId, card } of cards) markTold(boardId, card);
    const titles = cards.map(({ card }) => `"${card.title}"`);
    notify(holder, messages(editMessages).carry.reminder(titles.join(titles.length > 2 ? ", " : " and "), titles.length, Math.floor(rested / 60_000)), undefined, { atRest: true });
  }
}

function markTold(boardId: string, card: KanbanCard) {
  const board = boardOf(boardId);
  if (board && card.held) write(boardId, updateCard(board, card.id, { held: { ...card.held, told: true } }));
}

/** The next line takes as much work again, so an answer of a few seconds never brings another. */
function checkStale(now: number) {
  const step = Math.max(0, Math.min(now - looked, LOOK_MS));
  looked = now;
  for (const [nodeId, activity] of Object.entries(agentActivityStore.getState().activities)) {
    const worked = unwrittenWork.get(nodeId) ?? 0;
    if (activity?.activity === "working") {
      unwrittenWork.set(nodeId, worked + step);
      continue;
    }
    if (worked < STALE_WORK_MS) continue;
    const rested = restedFor(nodeId, now);
    if (rested === null || rested < STALE_REST_MS) continue;
    // A mission's board is its Manager's to keep.
    if (!(wiredBoardsOf(nodeId) ?? []).some((board) => !missionFleetOn(board.nodeId))) continue;
    unwrittenWork.delete(nodeId);
    notify(nodeId, messages(editMessages).carry.stale(Math.floor(worked / 60_000)), undefined, { atRest: true });
  }
}

/** One look at every board. It moves no card. */
export function checkBoards(now = Date.now()) {
  checkClosed();
  checkHeld(now);
  checkStale(now);
}
