import { missionFleetOn } from "@/agents/boardLinks";
import { columnOf } from "@/kanban/board";
import { cardDone } from "@/kanban/fleetBoards";
import { githubKey } from "@/kanban/githubSync";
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
  /** An agent deleted it, alone or with its column: `restore_board_card` may put it back while it is not on the board. */
  deleted?: true;
  /** When it was kept: a snapshot from before the mission's go-ahead is an earlier mission's. */
  at: number;
  /**
   * The cards of the board at the change that share its GitHub issue: none a Sync made since. A restore removes a card a
   * Sync made meanwhile for its issue (`restoreCard`'s `known`), never one of these.
   */
  known: string[];
}

/** The most cards remembered: the oldest are let go. */
const MAX_SNAPSHOTS = 200;
const snapshots = new Map<string, CardSnapshot>();

/** What was kept of a card (by its id) an agent changed on a mission's board this session. */
export const cardSnapshot = (cardId: string): CardSnapshot | undefined => snapshots.get(cardId);

/** Forgets what was kept for a mission's board (its mission ended), or all of it. */
export function forgetCardSnapshots(fleetId?: string) {
  for (const [cardId, snapshot] of [...snapshots]) if (fleetId === undefined || snapshot.fleetId === fleetId) snapshots.delete(cardId);
  for (const key of [...dropped.keys()]) if (fleetId === undefined || key.startsWith(`${fleetId}:`)) dropped.delete(key);
}

/** The snapshots kept for the mission `fleetId` runs now: none from before its go-ahead (an earlier mission's). */
function missionSnapshots(fleetId: string): CardSnapshot[] {
  const since = missionOf(nodesStore.getState().nodes[fleetId])?.startedAt ?? 0;
  return [...snapshots.values()].filter((snapshot) => snapshot.fleetId === fleetId && snapshot.at >= since);
}

/** The cards an agent deleted from the running mission's boards, as kept: the latest first. Put back since or not. */
export const deletedSnapshots = (fleetId: string): CardSnapshot[] => missionSnapshots(fleetId).filter((snapshot) => snapshot.deleted).reverse();

/**
 * A card an agent deleted from the running mission's boards, by its id, else by its title when only one such card has
 * it: kept, whether put back since or not. Undefined for any other card: one only moved or edited, one the user deleted.
 */
export function deletedSnapshot(fleetId: string, raw: string): CardSnapshot | undefined {
  const wanted = raw.trim();
  const deleted = deletedSnapshots(fleetId);
  const byId = deleted.find((snapshot) => snapshot.card.id === wanted);
  if (byId) return byId;
  const byTitle = wanted ? deleted.filter((snapshot) => sameName(snapshot.card.title, wanted)) : [];
  return byTitle.length === 1 ? byTitle[0] : undefined;
}

/** Waiting tasks the Manager dropped (`drop_task`) this session, by `fleetId:title`: `requeue_task` brings one back. */
const dropped = new Map<string, { task: QueuedTask; at: number }>();
const MAX_DROPPED = 200;

/** Keeps a waiting task the Manager dropped, for `requeue_task`. */
export function rememberDropped(fleetId: string, task: QueuedTask) {
  const key = `${fleetId}:${task.title.toLowerCase()}`;
  dropped.delete(key);
  dropped.set(key, { task, at: Date.now() });
  for (const old of [...dropped.keys()].slice(0, Math.max(0, dropped.size - MAX_DROPPED))) dropped.delete(old);
}

/**
 * The waiting tasks the running mission let go of this session and kept here: those the Manager dropped, then those
 * the queue dropped once their card stood in Done (`settleQueue`), as a snapshot of that card kept them. The latest
 * kept first; a task still waiting or held is the caller's to tell apart.
 */
export function keptTasks(fleetId: string): QueuedTask[] {
  const since = missionOf(nodesStore.getState().nodes[fleetId])?.startedAt ?? 0;
  const own = [...dropped.entries()].filter(([key, kept]) => key.startsWith(`${fleetId}:`) && kept.at >= since).map(([, kept]) => kept.task);
  return [...own.reverse(), ...missionSnapshots(fleetId).reverse().flatMap((snapshot) => [...snapshot.waiting].reverse())];
}

/**
 * The task a card of a running mission stands for: the plan's first (held), then the queue's (waiting). A task of the
 * plan that an agent holds comes first; one re-queued (`requeue_task`) keeps the plan's entry of the agent that left
 * it, and waits in the queue under the same title: waiting, then. Another task waiting on the same card starts once
 * the plan's is done: the plan's it stays.
 */
export function taskOfCard(fleetId: string, cardId: string): TaskOfCard | null {
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  if (!mission) return null;
  const planned = (mission.plan ?? []).filter((task) => task.card === cardId);
  // The member holding it is matched by the task's title: the plan's `agent` may be the internal "new".
  for (const task of planned) {
    const member = [...mission.members].reverse().find((m) => !m.handedTo && !m.abandoned && sameName(m.task, task.title));
    if (member) return { title: task.title, waiting: false, holder: member.name };
  }
  const queued = (mission.queue ?? []).filter((task) => task.card === cardId);
  const requeued = queued.find((task) => planned.some((done) => sameName(done.title, task.title)));
  if (requeued) return { title: requeued.title, waiting: true };
  if (planned.length > 0) return { title: planned[0].title, waiting: false };
  return queued.length > 0 ? { title: queued[0].title, waiting: true } : null;
}

/** Keeps what a later decision may need, before the queue or the board lets it go. */
function snapshot(fleetId: string, boardId: string, cardId: string, before: KanbanPayload, deleted = false) {
  const card = before.cards[cardId];
  if (!card) return;
  const column = columnOf(before, cardId);
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  const kept = snapshots.get(cardId);
  const waiting = (mission?.queue ?? []).filter((task) => task.card === cardId);
  // A task kept by an earlier change stays, while the queue no longer lists it.
  const earlier = (kept?.fleetId === fleetId ? kept.waiting : []).filter((task) => !waiting.some((now) => now.title === task.title));
  const issue = card.github ? githubKey(card.github.repo, card.github.number) : null;
  const known = issue ? Object.values(before.cards).filter((other) => other.github && githubKey(other.github.repo, other.github.number) === issue).map((other) => other.id) : [];
  snapshots.delete(cardId);
  snapshots.set(cardId, {
    fleetId,
    boardId,
    card,
    columnId: column?.id ?? "",
    index: column ? column.cardIds.indexOf(cardId) : 0,
    waiting: [...earlier, ...waiting],
    ...(deleted ? { deleted: true as const } : {}),
    at: Date.now(),
    known,
  });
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
  snapshot(fleetId, boardId, change.cardId, change.before, change.verb === "deleted");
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

/** What an agent did to a column. A rename and a move together are one `edited`. */
export type ColumnVerb = "added" | "edited" | "deleted";

export interface ColumnChange {
  /** The agent or Fleet that did it, and its name. */
  actorId: string;
  actor: string;
  verb: ColumnVerb;
  /** Its title as it stands now (a deleted column's: the one it had). */
  column: string;
  /** For an edit that renamed it: the title it had. */
  renamedFrom?: string;
  /** For an edit that moved it: its place among the columns, counted from 1. */
  position?: number;
  /** For a delete: the cards that stood in it, and the title of the column that took them (they were deleted with it when none). */
  cards?: string[];
  movedTo?: string;
  /** The board as it stood before the write. */
  before: KanbanPayload;
}

/** Most cards a line names. */
const MAX_NAMED_CARDS = 5;

/** The cards a deleted column held, each with its task: those the line names, then how many more. */
function cardsOf(fleetId: string, change: ColumnChange): string {
  const c = t().column;
  const ids = change.cards ?? [];
  const named = ids.slice(0, MAX_NAMED_CARDS).map((id) => c.card(change.before.cards[id]?.title ?? id, taskOfCard(fleetId, id)?.title));
  return [...named, ...(ids.length > MAX_NAMED_CARDS ? [c.more(ids.length - MAX_NAMED_CARDS)] : [])].join(", ");
}

/**
 * An agent, or a Fleet, changed a column of `boardId`, already written (the columns the mission works with are not
 * touched: `missionColumnsMoved` refused such a change before). A board no running mission uses is left alone: false.
 * Else the Manager (the Fleet itself on a mission run the old way, unless it did it) hears one line; true when someone
 * was told. The cards a delete took with its column are snapshotted, as a deleted card is.
 */
export function missionColumnChanged(boardId: string, change: ColumnChange): boolean {
  const fleetId = missionFleetOn(boardId);
  if (!fleetId) return false;
  const gone = change.verb === "deleted" && (change.cards?.length ?? 0) > 0;
  const withCards = gone && !change.movedTo;
  const moved = gone && change.movedTo !== undefined;
  // Kept either way: the cards that moved into Done may take their waiting tasks out of the queue (`settleQueue`).
  if (gone) for (const id of change.cards ?? []) snapshot(fleetId, boardId, id, change.before, withCards);
  const runner = missionRunner(fleetId);
  if (runner === change.actorId) return false;
  const c = t().column;
  const did = ((): string => {
    switch (change.verb) {
      case "added":
        return c.added(change.actor, change.column);
      case "edited":
        if (change.renamedFrom !== undefined && change.position !== undefined) return c.renamedMoved(change.actor, change.renamedFrom, change.column, change.position);
        return change.renamedFrom !== undefined ? c.renamed(change.actor, change.renamedFrom, change.column) : c.moved(change.actor, change.column, change.position ?? 1);
      case "deleted":
        return `${c.deleted(change.actor, change.column)}${withCards ? c.deletedWith(cardsOf(fleetId, change)) : moved ? c.deletedMoved(change.cards?.length ?? 0, change.movedTo ?? "", cardsOf(fleetId, change)) : c.deletedEmpty}`;
    }
  })();
  // A waiting task whose card now stands in Done leaves the queue at its next move.
  const settles = moved && (change.cards ?? []).some((id) => taskOfCard(fleetId, id)?.waiting && cardDone(fleetId, id));
  notify(runner, `${did}${withCards ? c.nextCards : settles ? `${c.next}${c.nextSettles}` : c.next}`);
  return true;
}

/** The user took an agent's change to a column of `boardId` back: the Manager of a running mission hears it in one line. */
export function missionColumnUndone(boardId: string, undo: { actorId: string; actor: string; column: string; kept?: string }): boolean {
  const fleetId = missionFleetOn(boardId);
  if (!fleetId) return false;
  const runner = missionRunner(fleetId);
  if (runner === undo.actorId) return false;
  notify(runner, undo.kept ? t().undoneColumnPartly(undo.actor, undo.column, undo.kept) : t().undoneColumn(undo.actor, undo.column));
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
