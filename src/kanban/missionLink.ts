import { cutWhole } from "@/lib/cut";
import type { KanbanAgentStatus, KanbanColumn, KanbanPayload, KanbanPriority } from "@/nodes/types";
import { addCard, addColumn, columnOf, updateCard, type CardDraft, type NewId } from "./board";
import { doneColumn, namedDoneColumn } from "./githubSync";

// Pure Kanban <-> fleet logic: a column handed to a fleet, the request
// typed in its terminal, what its `board` tool reads, and where a mission's cards go. No IO here.

const IN_PROGRESS_TITLES = ["en cours", "in progress", "doing", "wip"];
const BLOCKED_TITLES = ["blocked", "bloqué", "bloque", "stuck"];
const REPORTED_TITLES = ["reported, not merged", "reported", "to merge"];
/** Notes longer than this are cut in the request: the `board` tool gives them whole. */
const MAX_NOTES = 280;

const normalize = (title: string) => title.trim().toLowerCase();
const oneLine = (value: string) => value.replace(/\s*[\r\n]+\s*/g, " ").trim();

/** Remembers that `columnId` of the board is planned by the fleet `nodeId`. */
export function linkFleet(board: KanbanPayload, nodeId: string, columnId: string): KanbanPayload {
  if (!board.columns.some((c) => c.id === columnId)) return board;
  return { ...board, orchestrator: { nodeId, columnId } };
}

/** Whether the board was handed to this fleet. */
export const linkedTo = (board: KanbanPayload, fleetId: string) => board.orchestrator?.nodeId === fleetId;

/** Column titled like "En cours" / "In progress", if any. */
export function inProgressColumn(board: KanbanPayload): KanbanColumn | undefined {
  return board.columns.find((c) => IN_PROGRESS_TITLES.includes(normalize(c.title)));
}

/** Column titled like "Blocked", if any. */
export function blockedColumn(board: KanbanPayload): KanbanColumn | undefined {
  return board.columns.find((c) => BLOCKED_TITLES.includes(normalize(c.title)));
}

/** Column titled like "Reported, not merged", if any. */
export function reportedColumn(board: KanbanPayload): KanbanColumn | undefined {
  return board.columns.find((c) => REPORTED_TITLES.includes(normalize(c.title)));
}

/**
 * The column a mission's new cards go to, its "to do": the column the board was handed to the fleet with
 * ("Plan with the fleet"), else the first one. Undefined on a board without columns.
 */
export function todoColumnOf(board: KanbanPayload, fleetId: string): KanbanColumn | undefined {
  const linked = linkedTo(board, fleetId) ? board.columns.find((c) => c.id === board.orchestrator?.columnId) : undefined;
  return linked ?? board.columns[0];
}

/** The columns a running mission finds on its board, each by its own rule. */
export const MISSION_COLUMNS = ["todo", "inProgress", "blocked", "reported", "done", "namedDone"] as const;
export type MissionColumn = (typeof MISSION_COLUMNS)[number];

/**
 * The ids of the columns a mission works with, as its code finds them: its to do by the handed column or else the first
 * column, its in progress, blocked and reported by their titles, its Done by title or else the last column.
 */
export function missionColumns(board: KanbanPayload, fleetId: string): Record<MissionColumn, string | undefined> {
  return {
    todo: todoColumnOf(board, fleetId)?.id,
    inProgress: inProgressColumn(board)?.id,
    blocked: blockedColumn(board)?.id,
    reported: reportedColumn(board)?.id,
    done: doneColumn(board)?.id,
    // A done report and the queue read the column titled Done itself, with no fallback to the last one.
    namedDone: namedDoneColumn(board)?.id,
  };
}

/**
 * The first of the mission's columns that `after` makes it find elsewhere than `before` does (or no longer find, or find
 * where it found none); null when it finds each one where it did. A rename, a delete, a move or an insert can all do it:
 * a column first on the board is the to do, one last on it is the Done when none is titled so.
 */
export function missionColumnsMoved(before: KanbanPayload, after: KanbanPayload, fleetId: string): MissionColumn | null {
  const was = missionColumns(before, fleetId);
  const now = missionColumns(after, fleetId);
  return MISSION_COLUMNS.find((column) => was[column] !== now[column]) ?? null;
}

/** A task as the board holds it: its title, its brief, and the card it handles once it has one. */
export interface CardTask {
  title: string;
  brief: string;
  card?: string;
  /** Its card was added for it by the mission (`withTaskCards`), not named from the user's own. */
  cardMade?: boolean;
}

/**
 * The tasks of a mission as cards of `columnId`: each task without a card gets one (its title, its brief as
 * notes, or what `notesOf` makes of the task), at the end of the column, in order; a card this board lacks but another
 * board of the fleet has (`elsewhere`) stays the task's. The board and the tasks, each with its card; a task whose card
 * is added here is marked `cardMade`, so that the board follows it if it is dropped or edited, whoever's board it is.
 */
export function withTaskCards<T extends CardTask>(
  board: KanbanPayload,
  columnId: string,
  tasks: readonly T[],
  newId?: NewId,
  elsewhere: (cardId: string) => boolean = () => false,
  notesOf: (task: T) => string = (task) => oneLine(task.brief),
  tagsOf: (task: T) => Pick<CardDraft, "role" | "facts"> = () => ({}),
): { board: KanbanPayload; tasks: T[] } {
  if (!board.columns.some((c) => c.id === columnId)) return { board, tasks: [...tasks] };
  let next = board;
  const carded = tasks.map((task) => {
    if (task.card && (next.cards[task.card] || elsewhere(task.card))) return task;
    const before = new Set(Object.keys(next.cards));
    next = addCard(next, columnId, { title: task.title, notes: notesOf(task), priority: "none", ...tagsOf(task) }, newId);
    const card = Object.keys(next.cards).find((id) => !before.has(id));
    return card ? { ...task, card, cardMade: true } : task;
  });
  return { board: next, tasks: carded };
}

/** The board with a "Blocked" column: the existing one, else a new one titled `title`, placed before the done column. */
export function withBlockedColumn(board: KanbanPayload, title: string, newId?: NewId): { board: KanbanPayload; columnId: string } {
  const existing = blockedColumn(board);
  return existing ? { board, columnId: existing.id } : beforeDone(board, title, newId);
}

/**
 * The board with a "Reported, not merged" column: the existing one, else a new one titled `title`, placed before the
 * done column. A card whose agent reported done waits there until its branch is merged: Done says the work is in.
 */
export function withReportedColumn(board: KanbanPayload, title: string, newId?: NewId): { board: KanbanPayload; columnId: string } {
  const existing = reportedColumn(board);
  return existing ? { board, columnId: existing.id } : beforeDone(board, title, newId);
}

/** A new column titled `title`, placed before the done column (at the end without one). */
function beforeDone(board: KanbanPayload, title: string, newId?: NewId): { board: KanbanPayload; columnId: string } {
  const done = doneColumn(board);
  const added = addColumn(board, title, newId);
  const column = added.columns[added.columns.length - 1];
  if (!done) return { board: added, columnId: column.id };
  const columns = added.columns.filter((c) => c.id !== column.id);
  columns.splice(columns.findIndex((c) => c.id === done.id), 0, column);
  return { board: { ...added, columns }, columnId: column.id };
}

/** The board with an "in progress" column: the existing one, else a new one titled `title`, placed before the done column. */
export function withInProgressColumn(board: KanbanPayload, title: string, newId?: NewId): { board: KanbanPayload; columnId: string } {
  const existing = inProgressColumn(board);
  if (existing) return { board, columnId: existing.id };
  const done = doneColumn(board);
  const added = addColumn(board, title, newId);
  const column = added.columns[added.columns.length - 1];
  if (!done) return { board: added, columnId: column.id };
  const columns = added.columns.filter((c) => c.id !== column.id);
  columns.splice(columns.findIndex((c) => c.id === done.id), 0, column);
  return { board: { ...added, columns }, columnId: column.id };
}

/**
 * A mission starts on a card: its agent shows as a chip, and the column it goes
 * to (created if absent) is returned; the move itself is the caller's, so that
 * GitHub follows. Null for a card the board does not have.
 */
export function startCard(board: KanbanPayload, cardId: string, agent: string, title: string, newId?: NewId): { board: KanbanPayload; columnId: string } | null {
  if (!board.cards[cardId]) return null;
  const placed = withInProgressColumn(board, title, newId);
  return { board: setCardAgent(placed.board, cardId, agent), columnId: placed.columnId };
}

/** The card's chip names `agent` (a sub-task handed over), its alert cleared, nobody else holding it; an unknown card leaves the board as it is. */
export function setCardAgent(board: KanbanPayload, cardId: string, agent: string): KanbanPayload {
  return updateCard(board, cardId, { agent, agentStatus: undefined, held: undefined });
}

/** Its agent reported blocked or failed, or was closed with no report: the card stays where it is, its chip on alert. Only a card with an agent is flagged. */
export function flagCard(board: KanbanPayload, cardId: string, status: KanbanAgentStatus): KanbanPayload {
  const card = board.cards[cardId];
  if (!card?.agent || card.agentStatus === status) return board;
  return updateCard(board, cardId, { agentStatus: status });
}

/** Where a card goes when its agent reports done (see `doneColumn`); null when it is already there or unknown. */
export function doneTarget(board: KanbanPayload, cardId: string): string | null {
  if (!board.cards[cardId]) return null;
  const done = doneColumn(board);
  return done && columnOf(board, cardId)?.id !== done.id ? done.id : null;
}

export interface RequestTexts {
  request: (column: string, count: number, cards: string) => string;
  priorities: Record<Exclude<KanbanPriority, "none">, string>;
  due: (date: string) => string;
  issue: (number: number, repo: string) => string;
}

/**
 * What "Plan with the fleet" types in the fleet's terminal:
 * one line (a line break would send it early) listing the column's cards. Null
 * for an unknown or empty column.
 */
export function planRequest(board: KanbanPayload, columnId: string, texts: RequestTexts): string | null {
  const column = board.columns.find((c) => c.id === columnId);
  const cards = column?.cardIds.map((id) => board.cards[id]).filter((c) => c !== undefined) ?? [];
  if (!column || cards.length === 0) return null;
  const items = cards.map((card, i) => {
    const parts = [`${i + 1}) [${card.id}] ${oneLine(card.title)}`];
    const notes = oneLine(card.notes);
    if (notes) parts.push(notes.length > MAX_NOTES ? `${cutWhole(notes, MAX_NOTES - 1)}…` : notes);
    if (card.priority !== "none") parts.push(texts.priorities[card.priority]);
    if (card.due) parts.push(texts.due(card.due));
    if (card.github) parts.push(texts.issue(card.github.number, card.github.repo));
    return parts.join(" — ");
  });
  return texts.request(oneLine(column.title), cards.length, items.join(" | "));
}

/** What the fleet's `board` tool reads of one board. */
export function boardView(nodeId: string, board: KanbanPayload) {
  return {
    board: nodeId,
    // An agent's board (open_board) has a name: it tells the boards wired to it apart.
    ...(board.title ? { title: board.title } : {}),
    github: board.github?.repo ?? null,
    columns: board.columns.map((column) => ({
      id: column.id,
      title: column.title,
      linked: board.orchestrator?.columnId === column.id,
      cards: column.cardIds.flatMap((id) => {
        const card = board.cards[id];
        if (!card) return [];
        return [
          {
            id: card.id,
            title: card.title,
            notes: card.notes,
            priority: card.priority,
            due: card.due ?? null,
            github: card.github ? { repo: card.github.repo, number: card.github.number, url: card.github.url, state: card.github.state } : null,
            agent: card.agent ?? null,
            agent_status: card.agentStatus ?? null,
            // A typed task's card: its role, and its phase and preset in a line.
            ...(card.role ? { role: card.role } : {}),
            ...(card.facts ? { facts: card.facts } : {}),
          },
        ];
      }),
    })),
  };
}
