import { missionFleetOn } from "@/agents/boardLinks";
import type { KanbanCard, KanbanColumn, KanbanPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { missionColumnsMoved } from "./missionLink";
import { columnOf, removeCard, removeColumn, restoreCard, restoreColumn } from "./board";

/**
 * Deleting a card, or a column with its cards, so that it can be taken back: a node's payload is outside the canvas's
 * undo history. The user's own delete (the Kanban node's menu) and an agent's (delete_board_card, `@/mcp/boardTools`)
 * go through here, so that both share what an Undo needs to know about cards no sync made. Each remove returns what
 * was removed and a `restore`; telling the user, with its toast, stays the caller's.
 */

/** What a restore did: the card or column is back; it was back already; its column is gone; the board is gone; a mission under way would find one of its columns elsewhere. */
export type Restored = "back" | "already" | "no-column" | "no-board" | "mission";

/**
 * The cards deleted here, this run, whether put back since or not: none is a sync's newcomer, so no Undo removes one
 * as its card's twin. Two deletes undone in turn would otherwise lose the card the first Undo put back.
 */
const deletedCards = new Set<string>();

/** The cards no sync made, read when Undo is clicked: those on the board at the delete, and those deleted here. */
const knownCards = (atDelete: KanbanPayload) => new Set([...Object.keys(atDelete.cards), ...deletedCards]);

/** The board as it is now, read when acting rather than when rendered. */
function currentBoard(nodeId: string): KanbanPayload | null {
  const record = nodesStore.getState().nodes[nodeId];
  return record?.kind === "kanban" ? record.payload : null;
}

/** Writes what `change` makes of the board as it stands now; whether anything was written. */
function commit(nodeId: string, change: (board: KanbanPayload) => KanbanPayload): boolean {
  const board = currentBoard(nodeId);
  if (!board) return false;
  const next = change(board);
  if (next === board) return false;
  nodesStore.getState().update(nodeId, { columns: next.columns, cards: next.cards });
  return true;
}

export interface RemovedCard {
  card: KanbanCard;
  /** The column it stood in, and its place there. */
  column: KanbanColumn;
  index: number;
  /** The board as it stood before the delete. */
  before: KanbanPayload;
  /** Puts it back where it was, in place of a card a sync made meanwhile for its issue; what stood since stays. */
  restore: () => Restored;
}

/** Deletes a card at once. Null when the board or the card is not there: nothing was done. */
export function removeCardUndoable(nodeId: string, cardId: string): RemovedCard | null {
  const before = currentBoard(nodeId);
  const card = before?.cards[cardId];
  const column = before && columnOf(before, cardId);
  if (!before || !card || !column) return null;
  const index = column.cardIds.indexOf(cardId);
  deletedCards.add(cardId);
  commit(nodeId, (b) => removeCard(b, cardId));
  return {
    card,
    column,
    index,
    before,
    restore: () => {
      const now = currentBoard(nodeId);
      if (!now) return "no-board";
      if (now.cards[card.id]) return "already";
      if (!now.columns.some((c) => c.id === column.id)) return "no-column";
      return commit(nodeId, (b) => restoreCard(b, card, column.id, index, knownCards(before))) ? "back" : "already";
    },
  };
}

/**
 * Puts back a card deleted earlier, outside its delete's own Undo (a mission's Manager, `restore_board_card`): at `index`
 * of `columnId`, with its id, in place of a card a sync made meanwhile for its issue. `atDelete`: the cards of the board
 * at its delete that share its issue (a sync made none of them). Its toast, and the choice of a column, stay the caller's.
 */
export function restoreRemovedCard(nodeId: string, card: KanbanCard, columnId: string, index: number, atDelete: Iterable<string>): Restored {
  const now = currentBoard(nodeId);
  if (!now) return "no-board";
  if (now.cards[card.id]) return "already";
  if (!now.columns.some((c) => c.id === columnId)) return "no-column";
  const known = new Set([...atDelete, ...deletedCards]);
  return commit(nodeId, (b) => restoreCard(b, card, columnId, index, known)) ? "back" : "already";
}

export interface RemovedColumn {
  column: KanbanColumn;
  /** The cards that stood in it. */
  cards: Record<string, KanbanCard>;
  before: KanbanPayload;
  /** Puts the column back at its place, with its cards; a column already there stays as it is. Not under a mission that would then work with another column. */
  restore: () => Restored;
}

/** Deletes a column and its cards at once. Null when the board or the column is not there: nothing was done. */
export function removeColumnUndoable(nodeId: string, columnId: string): RemovedColumn | null {
  const before = currentBoard(nodeId);
  const index = before?.columns.findIndex((c) => c.id === columnId) ?? -1;
  if (!before || index < 0) return null;
  const column = before.columns[index];
  const cards = Object.fromEntries(column.cardIds.flatMap((id) => (before.cards[id] ? [[id, before.cards[id]] as const] : [])));
  for (const id of Object.keys(cards)) deletedCards.add(id);
  commit(nodeId, (b) => removeColumn(b, columnId));
  return {
    column,
    cards,
    before,
    restore: () => {
      const now = currentBoard(nodeId);
      if (!now) return "no-board";
      const fleetId = missionFleetOn(nodeId);
      const next = restoreColumn(now, column, cards, index, knownCards(before));
      if (fleetId && missionColumnsMoved(now, next, fleetId)) return "mission";
      return commit(nodeId, () => next) ? "back" : "already";
    },
  };
}
