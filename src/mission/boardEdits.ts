import { missionFleetOn } from "@/agents/boardLinks";
import { columnOf } from "@/kanban/board";
import { cardDone } from "@/kanban/fleetBoards";
import { messages } from "@/i18n";
import { editMessages } from "@/mcp/editMessages";
import type { KanbanCard, KanbanPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { notify } from "./events";
import { sameName, type QueuedTask } from "./mission";
import { missionOf, missionRunner } from "./store";

/**
 * Any agent wired to a running mission's board may change its cards, the Manager's task cards included; the Manager is
 * told in one line, by what the agent did and which task the card is, and decides: let it go on, stop the task's
 * agent, finish or re-queue the task, or move the card back. dummyPlane changes nothing else by itself.
 *
 * It also keeps, for the session, what a later decision may need: the card as it stood before the change, and the
 * waiting tasks that held it, which the queue forgets once their card is Done (`settleQueue`) and a delete takes away
 * with the card itself. `requeue_task` and `restore_board_card` read them (`cardSnapshot`).
 */

const t = () => messages(editMessages).manager;

/** What an agent did to a card. */
export type CardVerb = "added" | "moved" | "edited" | "deleted";

export interface CardChange {
  /** The agent or Fleet that did it, and its name. */
  actorId: string;
  actor: string;
  cardId: string;
  /** Its title, as it stands now. */
  card: string;
  verb: CardVerb;
  /** The title of the column it concerns: where the card was added or moved to, or stands for an edit, or stood when deleted. */
  column: string;
  /** For an edit: what it changed, as `editMessages.field` names them, joined. */
  fields?: string;
  /** The board as it stood before the write: the card is snapshotted from it (absent for a card just added; a deleted card is kept from it). */
  before: KanbanPayload;
}

/** The task a card stands for in a mission: held by an agent, or still waiting in the queue. */
export interface TaskOfCard {
  title: string;
  /** The agent working on it, by name, when one does. */
  holder?: string;
  waiting: boolean;
}

/** What is kept of a card an agent changed on a mission's board. */
export interface CardSnapshot {
  fleetId: string;
  boardId: string;
  card: KanbanCard;
  /** Where it stood, before the change. */
  columnId: string;
  index: number;
  /** The waiting tasks that held it: a drop of the queue (`settleQueue`) can then be undone. */
  waiting: QueuedTask[];
}

/** The most cards remembered: the oldest are let go. */
const MAX_SNAPSHOTS = 200;
const snapshots = new Map<string, CardSnapshot>();

/** What was kept of a card (by its id) an agent changed on a mission's board this session. */
export const cardSnapshot = (cardId: string): CardSnapshot | undefined => snapshots.get(cardId);

/** Forgets what was kept for a mission's board (its mission ended), or all of it. */
export function forgetCardSnapshots(fleetId?: string) {
  for (const [cardId, snapshot] of [...snapshots]) if (fleetId === undefined || snapshot.fleetId === fleetId) snapshots.delete(cardId);
}

/** The task a card of a running mission stands for: the plan's first (held), then the queue's (waiting). */
export function taskOfCard(fleetId: string, cardId: string): TaskOfCard | null {
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  if (!mission) return null;
  const planned = mission.plan?.find((task) => task.card === cardId);
  if (planned) {
    // The member holding it is matched by the task's title: the plan's `agent` may be the internal "new".
    const member = [...mission.members].reverse().find((m) => !m.handedTo && !m.abandoned && sameName(m.task, planned.title));
    return { title: planned.title, waiting: false, ...(member ? { holder: member.name } : {}) };
  }
  const queued = mission.queue?.find((task) => task.card === cardId);
  return queued ? { title: queued.title, waiting: true } : null;
}

/** Keeps what a later decision may need, before the queue or the board lets it go. */
function snapshot(fleetId: string, boardId: string, cardId: string, before: KanbanPayload) {
  const card = before.cards[cardId];
  if (!card) return;
  const column = columnOf(before, cardId);
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  const kept = snapshots.get(cardId);
  const waiting = (mission?.queue ?? []).filter((task) => task.card === cardId);
  // A task kept by an earlier change stays, while the queue no longer lists it.
  const earlier = (kept?.fleetId === fleetId ? kept.waiting : []).filter((task) => !waiting.some((now) => now.title === task.title));
  snapshots.delete(cardId);
  snapshots.set(cardId, { fleetId, boardId, card, columnId: column?.id ?? "", index: column ? column.cardIds.indexOf(cardId) : 0, waiting: [...earlier, ...waiting] });
  for (const old of [...snapshots.keys()].slice(0, Math.max(0, snapshots.size - MAX_SNAPSHOTS))) snapshots.delete(old);
}

/** What the agent did, in a sentence: one for each verb. */
function lineOf(change: CardChange): string {
  switch (change.verb) {
    case "added":
      return t().cardAdded(change.actor, change.card, change.column);
    case "moved":
      return t().cardMoved(change.actor, change.card, change.column);
    case "edited":
      return t().cardEdited(change.actor, change.card, change.fields ?? "");
    case "deleted":
      return t().cardDeleted(change.actor, change.card);
  }
}

/**
 * An agent, or a Fleet, changed a card of `boardId`, already written. A board no running mission uses is left alone:
 * false. Else the Manager (the Fleet itself on a mission run the old way, unless it did it) hears one line; true when
 * someone was told. The Manager's own `move_card` never comes here.
 */
export function missionCardChanged(boardId: string, change: CardChange): boolean {
  const fleetId = missionFleetOn(boardId);
  if (!fleetId) return false;
  snapshot(fleetId, boardId, change.cardId, change.before);
  const runner = missionRunner(fleetId);
  if (runner === change.actorId) return false;
  const task = taskOfCard(fleetId, change.cardId);
  const did = lineOf(change);
  // A waiting task whose card now stands in Done leaves the queue at its next move (`settleQueue`); an edit moves nothing.
  const edited = change.verb === "edited";
  const next =
    change.verb === "deleted"
      ? !task
        ? t().nextDeleted.none(change.cardId)
        : task.waiting
          ? t().nextDeleted.waiting(change.cardId)
          : t().nextDeleted.held(change.cardId)
      : !task
        ? t().next.none
        : !task.waiting
          ? edited ? t().nextEdited.held : t().next.held
          : edited ? t().nextEdited.waiting : cardDone(fleetId, change.cardId) ? t().next.waitingSettles : t().next.waiting;
  const which = !task ? t().task.none : task.waiting ? t().task.waiting(task.title) : t().task.held(task.title, task.holder);
  notify(runner, `${did}${which}${next}`);
  return true;
}

/**
 * The user took an agent's change to a card of `boardId` back (the Undo of its toast or of the panel's entry): the
 * Manager of a running mission hears it in one line, so that it does not go on from a change that is gone.
 */
export function missionCardUndone(boardId: string, undo: { actorId: string; actor: string; card: string; cardId: string; kept?: string }): boolean {
  const fleetId = missionFleetOn(boardId);
  if (!fleetId) return false;
  const runner = missionRunner(fleetId);
  if (runner === undo.actorId) return false;
  const task = taskOfCard(fleetId, undo.cardId);
  // The queue may have let the task go while the card stood in Done (`settleQueue`): the card is back, the task is not.
  const left = task ? undefined : cardSnapshot(undo.cardId)?.waiting[0]?.title;
  // `kept`: fields of an edit that were changed again since, and so did not go back.
  const line = left ? t().undoneTaskGone(undo.actor, undo.card, left) : undo.kept ? t().undonePartly(undo.actor, undo.card, task?.title, undo.kept) : t().undone(undo.actor, undo.card, task?.title);
  notify(runner, line);
  return true;
}
