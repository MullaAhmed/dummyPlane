import type { KanbanCard, KanbanColumn, KanbanPayload, KanbanPriority } from "@/nodes/types";
import { githubKey } from "./githubSync";

/** Operations on a Kanban board (issue #29). Each returns a new board and leaves its input untouched. */

export type NewId = () => string;

const uuid: NewId = () => crypto.randomUUID();

/** A new board: three columns named in the interface's language. */
export function emptyBoard(titles: readonly string[], newId: NewId = uuid): KanbanPayload {
  return { columns: titles.map((title) => ({ id: newId(), title, cardIds: [] })), cards: {} };
}

export function addColumn(board: KanbanPayload, title: string, newId: NewId = uuid): KanbanPayload {
  return { ...board, columns: [...board.columns, { id: newId(), title, cardIds: [] }] };
}

export function renameColumn(board: KanbanPayload, columnId: string, title: string): KanbanPayload {
  return { ...board, columns: board.columns.map((c) => (c.id === columnId ? { ...c, title } : c)) };
}

/**
 * Moves a column to `index` of the board's columns (the end when past it, the start when below 0). The index counts the
 * other columns, without the moved one. An unknown column leaves the board as it is.
 */
export function moveColumn(board: KanbanPayload, columnId: string, index: number): KanbanPayload {
  const column = board.columns.find((c) => c.id === columnId);
  if (!column) return board;
  const others = board.columns.filter((c) => c.id !== columnId);
  const at = Math.max(0, Math.min(index, others.length));
  return { ...board, columns: [...others.slice(0, at), column, ...others.slice(at)] };
}

/**
 * Moves every card of a column to the end of another, in their order (a column deleted after it holds none). An unknown
 * column, or the same one twice, leaves the board as it is.
 */
export function moveCardsTo(board: KanbanPayload, fromColumnId: string, toColumnId: string): KanbanPayload {
  const from = board.columns.find((c) => c.id === fromColumnId);
  if (!from || fromColumnId === toColumnId || !board.columns.some((c) => c.id === toColumnId)) return board;
  return {
    ...board,
    columns: board.columns.map((c) => (c.id === fromColumnId ? { ...c, cardIds: [] } : c.id === toColumnId ? { ...c, cardIds: [...c.cardIds, ...from.cardIds] } : c)),
  };
}

/** Removes a column and the cards in it. */
export function removeColumn(board: KanbanPayload, columnId: string): KanbanPayload {
  const column = board.columns.find((c) => c.id === columnId);
  if (!column) return board;
  const cards = { ...board.cards };
  for (const id of column.cardIds) delete cards[id];
  return { columns: board.columns.filter((c) => c.id !== columnId), cards };
}

/**
 * `board` without the cards linked to the issues of `restored` that are not `known`: those a sync made for them
 * meanwhile. The restored ones take their place: two cards of one issue, a sync would update only one. A known card,
 * on the board when the delete was made or deleted (and maybe put back) since, stays with its notes: it is no
 * newcomer, and nothing would bring it back.
 */
function withoutTwins(board: KanbanPayload, restored: readonly KanbanCard[], known: ReadonlySet<string>): KanbanPayload {
  const issues = new Set(restored.flatMap((card) => (card.github ? [githubKey(card.github.repo, card.github.number)] : [])));
  if (issues.size === 0) return board;
  const twins = Object.values(board.cards).filter((card) => !known.has(card.id) && card.github && issues.has(githubKey(card.github.repo, card.github.number)));
  return twins.reduce((b, twin) => removeCard(b, twin.id), board);
}

/**
 * Puts a removed column back at `index`, with its cards (the delete's undo). A column already on the board
 * stays as it is, a card placed elsewhere since stays where it is, and a card a sync made meanwhile for the
 * issue of one of them gives way to it. `known` are the cards no sync made: see `withoutTwins`.
 */
export function restoreColumn(
  board: KanbanPayload,
  column: KanbanColumn,
  cards: Readonly<Record<string, KanbanCard>>,
  index: number,
  known: ReadonlySet<string>,
): KanbanPayload {
  if (board.columns.some((c) => c.id === column.id)) return board;
  const placed = new Set(board.columns.flatMap((c) => c.cardIds));
  const cardIds = column.cardIds.filter((id) => cards[id] !== undefined && !placed.has(id));
  const base = withoutTwins(board, cardIds.map((id) => cards[id]), known);
  const columns = [...base.columns];
  columns.splice(Math.max(0, Math.min(index, columns.length)), 0, { ...column, cardIds });
  return { ...base, columns, cards: { ...base.cards, ...Object.fromEntries(cardIds.map((id) => [id, cards[id]])) } };
}

export interface CardDraft {
  title: string;
  notes: string;
  due?: string;
  priority: KanbanPriority;
  /** A mission's typed card: its task's role (a tag), and its phase and preset (the tag's hint). */
  role?: string;
  facts?: string;
}

/** Adds a card at the end of a column; an unknown column leaves the board as it is. */
export function addCard(board: KanbanPayload, columnId: string, draft: CardDraft, newId: NewId = uuid): KanbanPayload {
  if (!board.columns.some((c) => c.id === columnId)) return board;
  const id = newId();
  const card: KanbanCard = { id, title: draft.title, notes: draft.notes, priority: draft.priority };
  if (draft.due) card.due = draft.due;
  if (draft.role) card.role = draft.role;
  if (draft.facts) card.facts = draft.facts;
  return {
    columns: board.columns.map((c) => (c.id === columnId ? { ...c, cardIds: [...c.cardIds, id] } : c)),
    cards: { ...board.cards, [id]: card },
  };
}

export function updateCard(board: KanbanPayload, cardId: string, patch: Partial<Omit<KanbanCard, "id">>): KanbanPayload {
  const card = board.cards[cardId];
  if (!card) return board;
  const next: KanbanCard = { ...card, ...patch };
  if (!next.due) delete next.due;
  if (!next.agentStatus) delete next.agentStatus;
  if (!next.held) delete next.held;
  if (!next.role) delete next.role;
  if (!next.facts) delete next.facts;
  return { ...board, cards: { ...board.cards, [cardId]: next } };
}

export function removeCard(board: KanbanPayload, cardId: string): KanbanPayload {
  if (!board.cards[cardId]) return board;
  const cards = { ...board.cards };
  delete cards[cardId];
  return { columns: board.columns.map((c) => ({ ...c, cardIds: c.cardIds.filter((id) => id !== cardId) })), cards };
}

/**
 * Puts a removed card back at `index` of its column (the delete's undo), in place of a card a sync made meanwhile
 * for its issue, one not `known` (see `withoutTwins`); nothing changes once the card is back or its column gone.
 */
export function restoreCard(board: KanbanPayload, card: KanbanCard, columnId: string, index: number, known: ReadonlySet<string>): KanbanPayload {
  if (board.cards[card.id] || !board.columns.some((c) => c.id === columnId)) return board;
  const base = withoutTwins(board, [card], known);
  return {
    ...base,
    columns: base.columns.map((c) => (c.id === columnId ? { ...c, cardIds: [...c.cardIds.slice(0, Math.max(0, index)), card.id, ...c.cardIds.slice(Math.max(0, index))] } : c)),
    cards: { ...base.cards, [card.id]: card },
  };
}

/** The column holding a card, if any. */
export function columnOf(board: KanbanPayload, cardId: string): KanbanColumn | undefined {
  return board.columns.find((c) => c.cardIds.includes(cardId));
}

/**
 * Moves a card to `index` of a column (its end when omitted or past it). The
 * index counts the target's cards without the moved one, so a move within the
 * same column lands where it was dropped. A card that changes column is nobody's
 * to finish there any more (`held`), whoever moves it.
 */
export function moveCard(board: KanbanPayload, cardId: string, toColumnId: string, index?: number): KanbanPayload {
  if (!board.cards[cardId] || !board.columns.some((c) => c.id === toColumnId)) return board;
  const columns = board.columns.map((c) => {
    const without = c.cardIds.filter((id) => id !== cardId);
    if (c.id !== toColumnId) return without.length === c.cardIds.length ? c : { ...c, cardIds: without };
    const at = index === undefined ? without.length : Math.max(0, Math.min(index, without.length));
    return { ...c, cardIds: [...without.slice(0, at), cardId, ...without.slice(at)] };
  });
  const { held, ...free } = board.cards[cardId];
  const left = held && columnOf(board, cardId)?.id !== toColumnId;
  return { ...board, columns, ...(left ? { cards: { ...board.cards, [cardId]: free } } : {}) };
}

/** What a card dropped on a terminal sends to its agent: the title, then the notes. */
export function cardText(card: Pick<KanbanCard, "title" | "notes">): string {
  const title = card.title.trim();
  const notes = card.notes.trim();
  return notes ? `${title}\n\n${notes}` : title;
}

export type DuePreset = "today" | "tomorrow" | "nextWeek";

const pad = (n: number) => String(n).padStart(2, "0");

/** A local date as YYYY-MM-DD. */
export function isoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The due date of a preset, from `now`. */
export function dueOf(preset: DuePreset, now: Date = new Date()): string {
  const days = preset === "today" ? 0 : preset === "tomorrow" ? 1 : 7;
  return isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
}

/** A due date relative to today: past dates are overdue. */
export function dueState(due: string, now: Date = new Date()): "overdue" | "today" | "later" {
  const today = isoDate(now);
  return due < today ? "overdue" : due === today ? "today" : "later";
}
