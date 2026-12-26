import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ChangeLine } from "@/agents/changeLine";
import { agentChanged, type UndoOutcome } from "@/agents/agentChanges";
import { isMissionBoard, missionFleetOn, wiredBoardsOf, type WiredBoard } from "@/agents/boardLinks";
import { laneCovers } from "@/agents/laneCover";
import { removeNodes, type NodeRemoval } from "@/agents/nodeRemoval";
import { linkGroupOptions } from "@/agents/agentLinks";
import { withItemPlaced } from "@/agents/agentWork";
import { sceneAccess } from "@/agents/sceneAccess";
import { clip } from "@/agents/taskSummary";
import { talk } from "@/agents/talkWires";
import { boardLinksOf, withBoardLink } from "@/agents/wires";
import { createNodeElement } from "@/canvas/nodeElement";
import { messages } from "@/i18n";
import { addCard, addColumn, columnOf, emptyBoard, moveCard, moveCardsTo, moveColumn, removeCard, removeColumn, renameColumn, updateCard, type CardDraft } from "@/kanban/board";
import { cardCarrier, claimCard } from "@/kanban/carriedCards";
import { boardAgents, cardState } from "@/kanban/carrierState";
import { linkedBoards } from "@/kanban/fleetBoards";
import { CLOSED_WITHIN_DAYS, moveCardWithGithub } from "@/kanban/github";
import { kanbanMessages } from "@/kanban/messages";
import { missionColumnsMoved, type MissionColumn } from "@/kanban/missionLink";
import { removeCardUndoable, removeColumnUndoable, type RemovedCard, type RemovedColumn } from "@/kanban/undoable";
import { kanbanWidth } from "@/kanban/width";
import { missionCardChanged, missionCardUndone, missionColumnChanged, missionColumnUndone, type CardVerb, type ColumnChange } from "@/mission/boardEdits";
import { oneLine, sameName } from "@/mission/mission";
import { kanbanNodeMessages } from "@/nodes/kanban/messages";
import { KANBAN_PRIORITIES, type KanbanCard, type KanbanColumn, type KanbanPayload, type KanbanPriority } from "@/nodes/types";
import { nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { refused, said, type ToolResult } from "./agentTools";
import { boardsAnswer } from "./boardAnswer";
import { editMessages } from "./editMessages";
import { agentMessages } from "./messages";
import { isRefusal as isReachRefusal, outOfReach, reachable, reachOf } from "./reach";
import { boardWritten } from "@/kanban/unwritten";

/**
 * The tools of an agent, or a Fleet, wired to a Kanban board (`@/agents/boardLinks`): read the board's cards, add
 * one, move one. They work the same store as the board's own menu and the Manager's `move_card`: the Kanban node's
 * payload, through `@/kanban/board`, and a move goes through `moveCardWithGithub` so a linked issue follows. They
 * add a card, change one in place (update_board_card), move one, to a place in its column too, and delete one
 * (delete_board_card, through `@/kanban/undoable`, as the board's own menu does), and the board's columns the same way
 * (add_board_column, update_board_column, delete_board_column). A mission's own board is theirs too: its Manager is
 * told of each change (`@/mission/boardEdits`) and decides what follows; but a column change that would make the
 * mission find one of its columns elsewhere (`missionColumnsMoved`) is refused. Each
 * change is told to the user once, with an Undo (`@/agents/agentChanges`). And open_board opens a board of the
 * caller's own, beside it and wired to it as "+ Link" wires one, for the work it tracks: refused while any board is
 * wired to the caller (or, for a Fleet, handed to it), the board it has is the one to work. rename_board and delete_board
 * work on any board of the caller's own workspace (`./reach.ts`), wired or not, delete_board never on a running mission's;
 * the board leaves the canvas as a node does (`@/agents/nodeRemoval`) and the Undo brings it back.
 */

const t = () => messages(agentMessages);

/** The tools' names: the agent's and the Fleet's lists carry them, the Manager's does not. */
export const BOARD_TOOLS: ReadonlySet<string> = new Set(["linked_boards", "add_board_card", "update_board_card", "move_board_card", "delete_board_card", "add_board_column", "update_board_column", "delete_board_column", "rename_board", "delete_board", "open_board"]);

/** A board's name is a header's: longer ones are clipped. */
const MAX_BOARD_TITLE = 80;
/** A column's title, the same. */
const MAX_COLUMN_TITLE = 80;

/** Their specs, after the linked agents' (`./linkTools.ts`). */
export function boardTools() {
  const d = t().tools;
  const e = messages(editMessages).tools;
  return [
    { name: "linked_boards", description: d.linkedBoards, inputSchema: { type: "object", properties: { card: { type: "string", description: d.linkedBoardsCard } } } },
    {
      name: "add_board_card",
      description: d.addBoardCard,
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", description: d.boardCardTitle },
          notes: { type: "string", description: d.boardCardNotes },
          column: { type: "string", description: d.boardCardColumn },
          priority: { type: "string", enum: [...KANBAN_PRIORITIES], description: d.boardCardPriority },
          due: { type: "string", description: e.boardCardDue },
          board: { type: "string", description: d.boardId },
        },
        required: ["title"],
      },
    },
    {
      name: "update_board_card",
      description: e.updateBoardCard,
      inputSchema: {
        type: "object",
        properties: {
          card: { type: "string", description: d.moveBoardCardCard },
          title: { type: "string", description: e.updateCardTitle },
          notes: { type: "string", description: e.updateCardNotes },
          append_notes: { type: "string", description: e.updateCardAppendNotes },
          priority: { type: "string", enum: [...KANBAN_PRIORITIES], description: e.updateCardPriority },
          due: { type: "string", description: e.updateCardDue },
          agent: { type: "string", description: e.updateCardAgent },
          board: { type: "string", description: d.boardId },
        },
        required: ["card"],
      },
    },
    {
      name: "move_board_card",
      description: d.moveBoardCard,
      inputSchema: {
        type: "object",
        properties: {
          card: { type: "string", description: d.moveBoardCardCard },
          column: { type: "string", description: d.moveBoardCardColumn },
          position: { type: "integer", minimum: 1, description: e.moveBoardCardPosition },
          board: { type: "string", description: e.moveBoardCardBoard },
        },
        required: ["card", "column"],
      },
    },
    {
      name: "delete_board_card",
      description: e.deleteBoardCard(CLOSED_WITHIN_DAYS),
      inputSchema: {
        type: "object",
        properties: {
          card: { type: "string", description: d.moveBoardCardCard },
          board: { type: "string", description: d.boardId },
        },
        required: ["card"],
      },
    },
    {
      name: "add_board_column",
      description: e.addBoardColumn,
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", maxLength: MAX_COLUMN_TITLE, description: e.addColumnTitle },
          position: { type: "integer", minimum: 1, description: e.columnPosition },
          board: { type: "string", description: d.boardId },
        },
        required: ["title"],
      },
    },
    {
      name: "update_board_column",
      description: e.updateBoardColumn,
      inputSchema: {
        type: "object",
        properties: {
          column: { type: "string", description: e.columnToChange },
          title: { type: "string", maxLength: MAX_COLUMN_TITLE, description: e.updateColumnTitle },
          position: { type: "integer", minimum: 1, description: e.columnPosition },
          board: { type: "string", description: d.boardId },
        },
        required: ["column"],
      },
    },
    {
      name: "delete_board_column",
      description: e.deleteBoardColumn,
      inputSchema: {
        type: "object",
        properties: {
          column: { type: "string", description: e.columnToChange },
          move_cards_to: { type: "string", description: e.deleteColumnMoveCardsTo },
          board: { type: "string", description: d.boardId },
        },
        required: ["column"],
      },
    },
    {
      name: "rename_board",
      description: e.renameBoard,
      inputSchema: {
        type: "object",
        properties: {
          board: { type: "string", description: e.boardToChange },
          title: { type: "string", maxLength: MAX_BOARD_TITLE, description: e.renameBoardTitle },
        },
        required: ["board", "title"],
      },
    },
    {
      name: "delete_board",
      description: e.deleteBoard,
      inputSchema: { type: "object", properties: { board: { type: "string", description: e.boardToChange } }, required: ["board"] },
    },
    {
      name: "open_board",
      description: d.openBoard,
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", maxLength: MAX_BOARD_TITLE, description: d.openBoardTitle },
          columns: { type: "array", items: { type: "string" }, description: d.openBoardColumns(messages(kanbanMessages).defaultColumns.join(", ")) },
          cards: {
            type: "array",
            description: d.openBoardCards,
            items: {
              type: "object",
              properties: {
                title: { type: "string", description: d.boardCardTitle },
                notes: { type: "string", description: d.boardCardNotes },
                priority: { type: "string", enum: [...KANBAN_PRIORITIES], description: d.boardCardPriority },
              },
              required: ["title"],
            },
          },
        },
        required: ["title"],
      },
    },
  ];
}

/** The boards wired to the caller; else why none can be used. */
function wired(nodeId: string): WiredBoard[] | ToolResult {
  const boards = wiredBoardsOf(nodeId);
  if (boards === null) return refused(t().links.noCanvas);
  return boards;
}

const isRefusal = (value: WiredBoard[] | ToolResult): value is ToolResult => !Array.isArray(value);

function listBoards(nodeId: string, args: Record<string, unknown>): ToolResult {
  const boards = wired(nodeId);
  if (isRefusal(boards)) return boards;
  if (boards.length === 0) return said(t().boards.none);
  // Every wired board is editable, a mission's too: its Manager is told of each change.
  const agents = new Map(boards.map(({ nodeId: boardId }) => [boardId, boardAgents(boardId)]));
  return boardsAnswer(boards, { tool: "linked_boards", note: t().boards.note, card: args.card, extra: () => ({ editable: true }), cardExtra: (boardId, card) => cardState(nodeId, agents.get(boardId)!, card) });
}

/** A column of `columns` by its id, else by its title. */
const columnNamed = (columns: readonly KanbanColumn[], wanted: string) => columns.find((c) => c.id === wanted) ?? columns.find((c) => sameName(c.title, wanted));

/** The board to add to: the one named, or the only one wired. */
function boardToAdd(boards: WiredBoard[], raw: unknown): WiredBoard | ToolResult {
  const b = t().boards;
  const ids = boards.map((board) => board.nodeId).join(", ");
  if (boards.length === 0) return refused(b.none);
  const wanted = typeof raw === "string" ? raw.trim() : "";
  if (!wanted) return boards.length === 1 ? boards[0] : refused(b.which(ids));
  return boards.find((board) => board.nodeId === wanted) ?? refused(b.notWired(wanted, ids));
}

/** The board's payload as it stands now, whoever wrote it last; null once it is gone. */
const boardNow = (boardId: string): KanbanPayload | null => {
  const record = nodesStore.getState().nodes[boardId];
  return record?.kind === "kanban" ? record.payload : null;
};

/** The name the board goes by on screen: its title, else "Kanban". */
const boardName = (boardId: string) => boardNow(boardId)?.title || messages(kanbanNodeMessages).title;

/** What an Undo did: how it ended, and whether it put anything back (a mission's Manager hears of that). */
interface Undid {
  outcome: UndoOutcome;
  touched: boolean;
  /** An edit's fields that were changed again since and so stayed, as `editMessages.field` names them, joined; a column's, what stayed as it is, in words. */
  kept?: string;
}

/** Two cards alike in every field they hold. */
const sameCard = (a: KanbanCard, b: KanbanCard) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof KanbanCard>;
  return [...keys].every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));
};

/** Where `gh` runs for a linked issue: the caller's own folder (a Fleet has none: the project on screen). Never an empty one. */
const folderOf = (nodeId: string) => terminalOf(nodesStore.getState().nodes[nodeId])?.cwd.trim() || undefined;

/**
 * An agent changed a card of a board, already written: the user is told once, with an Undo (`agentChanged`), and a
 * mission's Manager hears of it (`missionCardChanged`). Returns whether the Manager was told.
 */
function changedCard(
  nodeId: string,
  boardId: string,
  change: { verb: CardVerb; card: KanbanCard; column: KanbanColumn; before: KanbanPayload; fields?: string; undo: () => Undid },
): boolean {
  const caller = nodesStore.getState().nodes[nodeId];
  const m = messages(editMessages);
  const actor = nodeNameOf(caller) || m.someone;
  const fields = change.fields ?? "";
  const text = ((): ChangeLine => {
    switch (change.verb) {
      case "added":
        return m.change.cardAdded(actor, change.card.title, change.column.title);
      case "moved":
        return m.change.cardMoved(actor, change.card.title, change.column.title);
      case "edited":
        return m.change.cardEdited(actor, change.card.title, fields);
      case "deleted":
        return m.change.cardDeleted(actor, change.card.title, boardName(boardId));
    }
  })();
  const told = missionCardChanged(boardId, { actorId: nodeId, actor, cardId: change.card.id, card: change.card.title, verb: change.verb, column: change.column.title, fields, before: change.before });
  if (caller) {
    agentChanged({
      agentId: nodeId,
      workspaceId: caller.workspaceId,
      nodeId: boardId,
      text,
      undo: () => {
        const undid = change.undo();
        if (undid.touched) missionCardUndone(boardId, { actorId: nodeId, actor, card: change.card.title, cardId: change.card.id, ...(undid.kept ? { kept: undid.kept } : {}) });
        return undid.outcome;
      },
    });
  }
  return told;
}

/** `YYYY-MM-DD` naming a real day (not 2026-02-31). */
function isIsoDate(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** A due date argument: undefined when not given, "" to take it away, else a real day as YYYY-MM-DD; or the refusal. */
function dueArg(raw: unknown): string | undefined | ToolResult {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") return refused(messages(editMessages).answer.dueBad(String(raw)));
  const due = raw.trim();
  return due === "" || isIsoDate(due) ? due : refused(messages(editMessages).answer.dueBad(due));
}

function addBoardCard(nodeId: string, args: Record<string, unknown>): ToolResult {
  const boards = wired(nodeId);
  if (isRefusal(boards)) return boards;
  const found = boardToAdd(boards, args.board);
  if ("content" in found) return found;
  const title = typeof args.title === "string" ? oneLine(args.title) : "";
  if (!title) return refused(t().boards.titleMissing);
  const priority = args.priority === undefined ? "none" : args.priority;
  if (!(KANBAN_PRIORITIES as readonly unknown[]).includes(priority)) return refused(t().boards.priorityUnknown(String(priority)));
  // Read again: the board is the node's now, and the user may have changed it meanwhile.
  const record = nodesStore.getState().nodes[found.nodeId];
  const board = record?.kind === "kanban" ? record.payload : found.board;
  if (board.columns.length === 0) return refused(t().boards.noColumns);
  const wantedColumn = typeof args.column === "string" ? args.column.trim() : "";
  const column = wantedColumn ? columnNamed(board.columns, wantedColumn) : board.columns[0];
  if (!column) return refused(t().fleet.columnUnknown(wantedColumn, board.columns.map((c) => c.title).join(", ")));
  const notes = typeof args.notes === "string" ? args.notes.trim() : "";
  const due = dueArg(args.due);
  if (isResult(due)) return due;
  let id = "";
  const next = addCard(board, column.id, { title, notes, ...(due ? { due } : {}), priority: priority as KanbanPriority }, () => (id = crypto.randomUUID()));
  nodesStore.getState().update(found.nodeId, { columns: next.columns, cards: next.cards });
  talk(nodeId, found.nodeId);
  // Put straight in progress, it is whose work it is, as a move there is.
  const claimed = claimCard(nodeId, found.nodeId, id, true);
  const added = boardNow(found.nodeId)?.cards[id] ?? next.cards[id];
  const told = changedCard(nodeId, found.nodeId, { verb: "added", card: added, column, before: board, undo: () => undoAdd(found.nodeId, added, column.id) });
  return said([t().boards.added(title, column.title, id), claimed, told ? messages(editMessages).managerTold : ""].filter(Boolean).join(" "));
}

/** The Undo of an added card: it goes if it is still as the agent made it, where it put it. Already gone: nothing to take back. */
function undoAdd(boardId: string, added: KanbanCard, columnId: string): Undid {
  const m = messages(editMessages).undo;
  const now = boardNow(boardId);
  if (!now) return { outcome: { done: false, why: m.boardGone }, touched: false };
  const card = now.cards[added.id];
  if (!card) return { outcome: { done: true }, touched: false };
  if (!sameCard(card, added)) return { outcome: { done: false, why: m.cardChanged }, touched: false };
  if (columnOf(now, added.id)?.id !== columnId) return { outcome: { done: false, why: m.cardMovedSince }, touched: false };
  const next = removeCard(now, added.id);
  nodesStore.getState().update(boardId, { columns: next.columns, cards: next.cards });
  return { outcome: { done: true }, touched: true };
}

/** The card `raw` names among the wired boards: by id, else by title when only one has it. */
function cardNamed(boards: WiredBoard[], raw: unknown): { board: WiredBoard; cardId: string } | ToolResult {
  const b = t().boards;
  const wanted = typeof raw === "string" ? raw.trim() : "";
  const byId = boards.find(({ board }) => board.cards[wanted]);
  if (byId) return { board: byId, cardId: wanted };
  const byTitle = wanted ? boards.flatMap((board) => Object.values(board.board.cards).filter((card) => sameName(card.title, wanted)).map((card) => ({ board, cardId: card.id }))) : [];
  if (byTitle.length > 1) return refused(b.cardAmbiguous(wanted, byTitle.map((match) => match.cardId).join(", ")));
  return byTitle[0] ?? refused(b.cardUnknown(wanted));
}

/** The wired boards a card is looked for on: all of them, or the one `raw` names (else why not). */
function boardsSearched(boards: WiredBoard[], raw: unknown): WiredBoard[] | ToolResult {
  const wanted = typeof raw === "string" ? raw.trim() : "";
  if (!wanted) return boards;
  const named = boards.filter((board) => board.nodeId === wanted);
  return named.length > 0 ? named : refused(t().boards.notWired(wanted, boards.map((board) => board.nodeId).join(", ")));
}

/** The fields of a card an agent may edit; `editMessages.field` names each. */
type CardField = "title" | "notes" | "priority" | "due" | "agent";
type CardPatch = Partial<Omit<KanbanCard, "id">>;
const isResult = (value: unknown): value is ToolResult => typeof value === "object" && value !== null && "content" in value;

/** A text argument: undefined when not given (a null too), else its text; or the refusal when it is not text. */
function textArg(raw: unknown, name: string): string | undefined | ToolResult {
  if (raw === undefined || raw === null) return undefined;
  return typeof raw === "string" ? raw : refused(messages(editMessages).answer.textArg(name));
}

/** `card` with `patch` in it: a field set to undefined is taken away (an `updateCard` leaves its key behind). */
function withFields(card: KanbanCard, patch: CardPatch): KanbanCard {
  const next = { ...card, ...patch };
  for (const key of Object.keys(patch) as (keyof CardPatch)[]) if (next[key] === undefined) delete next[key];
  return next;
}

/** The values of the fields as the card holds them: the agent chip goes with its status. */
const FIELD_KEYS: Record<CardField, readonly (keyof CardPatch)[]> = { title: ["title"], notes: ["notes"], priority: ["priority"], due: ["due"], agent: ["agent", "agentStatus"] };
const sameField = (field: CardField, a: KanbanCard, b: KanbanCard) => FIELD_KEYS[field].every((key) => a[key] === b[key]);

/**
 * update_board_card: only what is passed changes, and each is checked before anything is written. A field the card
 * already holds is no change: nothing to write, nothing to tell.
 */
function updateBoardCard(nodeId: string, args: Record<string, unknown>): ToolResult {
  const m = messages(editMessages);
  const boards = wired(nodeId);
  if (isRefusal(boards)) return boards;
  if (boards.length === 0) return refused(t().boards.none);
  const searched = boardsSearched(boards, args.board);
  if (isRefusal(searched)) return searched;
  const found = cardNamed(searched, args.card);
  if ("content" in found) return found;
  const boardId = found.board.nodeId;
  const board = boardNow(boardId) ?? found.board.board;
  const card = board.cards[found.cardId];

  const title = textArg(args.title, "title");
  if (isResult(title)) return title;
  const notes = textArg(args.notes, "notes");
  if (isResult(notes)) return notes;
  const append = textArg(args.append_notes, "append_notes");
  if (isResult(append)) return append;
  const due = dueArg(args.due);
  if (isResult(due)) return due;
  const agent = textArg(args.agent, "agent");
  if (isResult(agent)) return agent;
  const priority = args.priority === undefined || args.priority === null ? undefined : args.priority;
  if (priority !== undefined && !(KANBAN_PRIORITIES as readonly unknown[]).includes(priority)) return refused(t().boards.priorityUnknown(String(priority)));
  if (title === undefined && notes === undefined && append === undefined && priority === undefined && due === undefined && agent === undefined) return refused(m.answer.nothingToChange);
  if (notes !== undefined && append !== undefined) return refused(m.answer.notesBoth);
  const newTitle = title === undefined ? undefined : oneLine(title);
  if (newTitle === "") return refused(t().boards.titleMissing);

  // What each field would hold; a field the card holds already stays out.
  const patch: CardPatch = {};
  const fields: CardField[] = [];
  const set = (field: CardField, next: CardPatch, compared: readonly (keyof CardPatch)[] = Object.keys(next) as (keyof CardPatch)[]) => {
    if (compared.every((key) => card[key] === next[key])) return;
    Object.assign(patch, next);
    fields.push(field);
  };
  if (newTitle !== undefined) set("title", { title: newTitle });
  if (notes !== undefined) set("notes", { notes: notes.trim() });
  if (append !== undefined && append.trim()) set("notes", { notes: card.notes.trim() ? `${card.notes.trimEnd()}\n${append.trim()}` : append.trim() });
  if (priority !== undefined) set("priority", { priority: priority as KanbanPriority });
  if (due !== undefined) set("due", { due: due || undefined });
  // A new chip is no one's alert yet: the status of the one before it goes.
  if (agent !== undefined) set("agent", { agent: oneLine(agent) || undefined, agentStatus: undefined }, ["agent"]);
  if (fields.length === 0) return refused(m.answer.unchanged(card.title));

  const edited = withFields(card, patch);
  const next: KanbanPayload = { ...board, cards: { ...board.cards, [card.id]: edited } };
  nodesStore.getState().update(boardId, { cards: next.cards });
  talk(nodeId, boardId);
  const labels = fields.map((field) => m.field[field]).join(", ");
  const column = columnOf(next, card.id) ?? board.columns[0];
  const told = changedCard(nodeId, boardId, { verb: "edited", card: edited, column, before: board, fields: labels, undo: () => undoEdit(boardId, card, edited, fields) });
  const claimed = claimCard(nodeId, boardId, card.id, false);
  return said([m.answer.cardEdited(edited.title, labels), fields.includes("title") && card.github ? m.answer.titleSyncs : "", claimed, told ? m.managerToldEdit : ""].filter(Boolean).join(" "));
}

/**
 * The Undo of an edit: each field goes back to what it held, if it still holds what the agent wrote; one changed
 * again since stays, and the answer names it. The board or the card gone: nothing to put back.
 */
function undoEdit(boardId: string, before: KanbanCard, after: KanbanCard, fields: readonly CardField[]): Undid {
  const m = messages(editMessages);
  const now = boardNow(boardId);
  if (!now) return { outcome: { done: false, why: m.undo.boardGone }, touched: false };
  const current = now.cards[after.id];
  if (!current) return { outcome: { done: false, why: m.undo.cardGone }, touched: false };
  const back = fields.filter((field) => sameField(field, current, after));
  const kept = fields.filter((field) => !back.includes(field));
  const patch: CardPatch = Object.fromEntries(back.flatMap((field) => FIELD_KEYS[field].map((key) => [key, before[key]])));
  const restored = withFields(current, patch);
  if (back.length > 0) nodesStore.getState().update(boardId, { cards: { ...now.cards, [after.id]: restored } });
  if (kept.length === 0) return { outcome: { done: true }, touched: true };
  const labels = kept.map((field) => m.field[field]);
  // The card as the user sees it now: its title is the old one again when the title went back.
  return { outcome: { done: false, why: m.undo.fieldsKept(labels) }, touched: back.length > 0, kept: labels.join(", ") };
}

/** A position argument, counted from 1: undefined when not given, else its index in the column; or the refusal. */
function positionArg(raw: unknown): number | undefined | ToolResult {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = typeof raw === "number" ? raw : typeof raw === "string" && /^\s*\d+\s*$/.test(raw) ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 1 ? n - 1 : refused(messages(editMessages).answer.positionBad(String(raw)));
}

async function moveBoardCard(nodeId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const boards = wired(nodeId);
  if (isRefusal(boards)) return boards;
  if (boards.length === 0) return refused(t().boards.none);
  const searched = boardsSearched(boards, args.board);
  if (isRefusal(searched)) return searched;
  const found = cardNamed(searched, args.card);
  if ("content" in found) return found;
  const card = found.board.board.cards[found.cardId];
  const wantedColumn = typeof args.column === "string" ? args.column.trim() : "";
  const column = columnNamed(found.board.board.columns, wantedColumn);
  if (!column) return refused(t().fleet.columnUnknown(wantedColumn, found.board.board.columns.map((c) => c.title).join(", ")));
  const at = positionArg(args.position);
  if (isResult(at)) return at;
  // Where `gh` runs for a linked issue: the agent's own folder (a Fleet has none: the project on screen). Never an empty
  // one, which would stand for a folder and keep the issue where it was.
  const folder = folderOf(nodeId);
  const before = found.board.board;
  const from = columnOf(before, card.id);
  const index = from ? from.cardIds.indexOf(card.id) : 0;
  // The card lands at once; its issue follows in the board's GitHub queue, which a slow `gh` holds up to 60 s a call
  // behind the board's earlier moves, far past the 30 s Rust gives a tool. Its failure is the user's toast, as for a drag.
  void moveCardWithGithub(found.board.nodeId, card.id, column.id, at, folder).catch(() => undefined);
  talk(nodeId, found.board.nodeId);
  const claimed = from?.id === column.id ? "" : claimCard(nodeId, found.board.nodeId, card.id, true);
  const told = changedCard(nodeId, found.board.nodeId, { verb: "moved", card, column, before, undo: () => undoMove(nodeId, found.board.nodeId, card, column, from, index) });
  // Where it landed: the card goes at once (`moveCardWithGithub`), so the board says, past the end of the column too.
  const landed = at === undefined ? undefined : columnOf(boardNow(found.board.nodeId) ?? moveCard(before, card.id, column.id, at), card.id)?.cardIds.indexOf(card.id);
  const text = landed === undefined || landed < 0 ? t().fleet.cardMoved(card.title, column.title) : messages(editMessages).answer.cardMovedAt(card.title, column.title, landed + 1);
  return said([text, claimed, told ? messages(editMessages).managerTold : ""].filter(Boolean).join(" "));
}

/**
 * The Undo of a move: the card goes back to its column and index, through `moveCardWithGithub` so that a linked issue
 * follows back, if it still stands in the column the agent put it in. Moved again since, or gone: it stays.
 */
function undoMove(callerId: string, boardId: string, card: KanbanCard, to: KanbanColumn, from: KanbanColumn | undefined, index: number): Undid {
  const m = messages(editMessages).undo;
  const now = boardNow(boardId);
  if (!now) return { outcome: { done: false, why: m.boardGone }, touched: false };
  if (!now.cards[card.id]) return { outcome: { done: false, why: m.cardGone }, touched: false };
  if (columnOf(now, card.id)?.id !== to.id) return { outcome: { done: false, why: m.cardMovedSince }, touched: false };
  if (!from) return { outcome: { done: false, why: m.cardMovedSince }, touched: false };
  if (!now.columns.some((c) => c.id === from.id)) return { outcome: { done: false, why: m.columnGone }, touched: false };
  void moveCardWithGithub(boardId, card.id, from.id, index, folderOf(callerId)).catch(() => undefined);
  // Back where it was held: a move lets the card go (`moveCard`).
  const back = boardNow(boardId);
  if (card.held && back) nodesStore.getState().update(boardId, { cards: updateCard(back, card.id, { held: card.held }).cards });
  return { outcome: { done: true }, touched: true };
}

/**
 * delete_board_card: the card goes through `@/kanban/undoable`, as the board's own delete does, and nothing else is
 * touched: a linked GitHub issue stays as it is (no `gh` call; the user's next Sync makes the card again). Anyone
 * wired to the board may, a mission's own too: its Manager is told and keeps the card, for `restore_board_card`.
 */
function deleteBoardCard(nodeId: string, args: Record<string, unknown>): ToolResult {
  const m = messages(editMessages);
  const boards = wired(nodeId);
  if (isRefusal(boards)) return boards;
  if (boards.length === 0) return refused(t().boards.none);
  const searched = boardsSearched(boards, args.board);
  if (isRefusal(searched)) return searched;
  const found = cardNamed(searched, args.card);
  if ("content" in found) return found;
  const boardId = found.board.nodeId;
  // Read before the delete: a deleted card bears no agent's name.
  const carrier = cardCarrier(boardId, found.cardId);
  const removed = removeCardUndoable(boardId, found.cardId);
  if (!removed) return refused(t().boards.cardUnknown(String(args.card ?? "")));
  talk(nodeId, boardId);
  const { card, column } = removed;
  const told = changedCard(nodeId, boardId, { verb: "deleted", card, column, before: removed.before, undo: () => undoDelete(removed) });
  const issue = card.github ? m.answer.issueStays(`${card.github.repo}#${card.github.number}`, CLOSED_WITHIN_DAYS) : "";
  const carried = carrier ? m.answer.carried(carrier.name, card.title) : "";
  return said([m.answer.cardDeleted(card.title, column.title, boardName(boardId)), issue, carried, told ? m.managerToldDelete : ""].filter(Boolean).join(" "));
}

/**
 * The Undo of a delete: the card is back, in its column at its place, with its id (`restore`: a card a Sync made meanwhile
 * for its issue gives way to it). Back already: nothing to put back. Its column or the board gone: it stays deleted.
 */
function undoDelete(removed: RemovedCard): Undid {
  const m = messages(editMessages).undo;
  switch (removed.restore()) {
    case "back":
      return { outcome: { done: true }, touched: true };
    case "already":
      return { outcome: { done: true }, touched: false };
    case "no-column":
      return { outcome: { done: false, why: m.columnGoneDeleted }, touched: false };
    // Of a column alone.
    case "mission":
      return { outcome: { done: false, why: m.missionHasColumns }, touched: false };
    case "no-board":
      return { outcome: { done: false, why: m.boardGone }, touched: false };
  }
}

/** A column title argument: one line, clipped; "" when there is none. */
const columnTitleOf = (raw: string) => clip(oneLine(raw), MAX_COLUMN_TITLE);

/** `Title (id)` for each column, and a board's id before them when several boards are searched. */
function columnList(boards: WiredBoard[]): string {
  return boards
    .map((found) => {
      const columns = (boardNow(found.nodeId) ?? found.board).columns.map((c) => `${c.title} (${c.id})`).join(", ");
      return boards.length > 1 ? `board ${found.nodeId}: ${columns}` : columns;
    })
    .join("; ");
}

/** The columns' titles of a board, in order. */
const columnTitles = (board: KanbanPayload) => board.columns.map((c) => c.title).join(", ");

/** The column `raw` names among the searched boards: by id, else by title when only one has it. */
function columnNamedOn(boards: WiredBoard[], raw: unknown): { board: WiredBoard; column: KanbanColumn } | ToolResult {
  const m = messages(editMessages).answer;
  const wanted = typeof raw === "string" ? raw.trim() : "";
  const all = boards.flatMap((board) => (boardNow(board.nodeId) ?? board.board).columns.map((column) => ({ board, column })));
  const byId = all.find(({ column }) => column.id === wanted);
  if (byId) return byId;
  const byTitle = wanted ? all.filter(({ column }) => sameName(column.title, wanted)) : [];
  if (byTitle.length > 1) return refused(m.columnAmbiguous(wanted, byTitle.map(({ column }) => column.id).join(", ")));
  return byTitle[0] ?? refused(m.columnUnknown(wanted, columnList(boards)));
}

/** The column a column tool works on, with its board as it stands now; else why not. */
function columnTarget(nodeId: string, args: Record<string, unknown>): { boardId: string; board: KanbanPayload; column: KanbanColumn } | ToolResult {
  const boards = wired(nodeId);
  if (isRefusal(boards)) return boards;
  if (boards.length === 0) return refused(t().boards.none);
  const searched = boardsSearched(boards, args.board);
  if (isRefusal(searched)) return searched;
  const found = columnNamedOn(searched, args.column);
  if ("content" in found) return found;
  const boardId = found.board.nodeId;
  const board = boardNow(boardId) ?? found.board.board;
  return { boardId, board, column: board.columns.find((c) => c.id === found.column.id) ?? found.column };
}

/** Writes a board's columns and cards. */
const writeBoard = (boardId: string, next: KanbanPayload) => nodesStore.getState().update(boardId, { columns: next.columns, cards: next.cards });

/**
 * On a board a running mission works, the refusal of a column change that would make the mission find one of its columns
 * (to do, in progress, blocked, reported, Done) elsewhere: the change is made on a copy first, `next`, and the mission's
 * lookups are asked of both (`missionColumnsMoved`). Null when the board is no mission's, or no lookup answers otherwise.
 */
function missionRefusal(boardId: string, board: KanbanPayload, next: KanbanPayload): ToolResult | null {
  const fleetId = missionFleetOn(boardId);
  const moved: MissionColumn | null = fleetId ? missionColumnsMoved(board, next, fleetId) : null;
  if (!moved) return null;
  const m = messages(editMessages);
  return refused(m.answer.missionColumn(m.missionRole[moved], m.missionRule[moved]));
}

/**
 * An agent changed a column of a board, already written: the user is told once, with an Undo (`agentChanged`), and a
 * mission's Manager hears of it (`missionColumnChanged`). Returns whether the Manager was told.
 */
function changedColumn(nodeId: string, boardId: string, change: { text: (actor: string) => ChangeLine; line: Omit<ColumnChange, "actorId" | "actor">; undo: () => Undid }): boolean {
  const caller = nodesStore.getState().nodes[nodeId];
  const actor = nodeNameOf(caller) || messages(editMessages).someone;
  const told = missionColumnChanged(boardId, { actorId: nodeId, actor, ...change.line });
  if (caller) {
    agentChanged({
      agentId: nodeId,
      workspaceId: caller.workspaceId,
      nodeId: boardId,
      text: change.text(actor),
      undo: () => {
        const undid = change.undo();
        if (undid.touched) missionColumnUndone(boardId, { actorId: nodeId, actor, column: change.line.column, ...(undid.kept ? { kept: undid.kept } : {}) });
        return undid.outcome;
      },
    });
  }
  return told;
}

/** add_board_column: a new, empty column, at the end of the board or at a place among its columns; its title is not another's. */
function addBoardColumn(nodeId: string, args: Record<string, unknown>): ToolResult {
  const m = messages(editMessages);
  const boards = wired(nodeId);
  if (isRefusal(boards)) return boards;
  const found = boardToAdd(boards, args.board);
  if ("content" in found) return found;
  const title = columnTitleOf(typeof args.title === "string" ? args.title : "");
  if (!title) return refused(m.answer.columnTitleMissing);
  const at = positionArg(args.position);
  if (isResult(at)) return at;
  const boardId = found.nodeId;
  const board = boardNow(boardId) ?? found.board;
  const taken = board.columns.find((c) => sameName(c.title, title));
  if (taken) return refused(m.answer.columnTaken(taken.title, taken.id));
  let id = "";
  const added = addColumn(board, title, () => (id = crypto.randomUUID()));
  const next = at === undefined ? added : moveColumn(added, id, at);
  const refusal = missionRefusal(boardId, board, next);
  if (refusal) return refusal;
  writeBoard(boardId, next);
  talk(nodeId, boardId);
  const column = next.columns.find((c) => c.id === id) as KanbanColumn;
  const position = next.columns.indexOf(column) + 1;
  const told = changedColumn(nodeId, boardId, {
    text: (actor) => m.change.columnAdded(actor, title),
    line: { verb: "added", column: title, position, before: board },
    undo: () => undoAddColumn(boardId, column),
  });
  return said(`${m.answer.columnAdded(title, boardName(boardId), position, id, columnTitles(next))}${told ? ` ${m.managerToldColumn}` : ""}`);
}

/** The Undo of an added column: it goes while it is empty. Gone already: nothing to take back. */
function undoAddColumn(boardId: string, added: KanbanColumn): Undid {
  const m = messages(editMessages).undo;
  const now = boardNow(boardId);
  if (!now) return { outcome: { done: false, why: m.boardGone }, touched: false };
  const column = now.columns.find((c) => c.id === added.id);
  if (!column) return { outcome: { done: true }, touched: false };
  if (column.cardIds.length > 0) {
    const why = m.columnHasCards;
    return { outcome: { done: false, why }, touched: false };
  }
  writeBoard(boardId, removeColumn(now, added.id));
  return { outcome: { done: true }, touched: true };
}

/**
 * update_board_column: a new title, a new place among the columns, or both; each is checked before anything is written.
 * A title is another column's, or a change that makes a running mission find its columns elsewhere, is refused.
 */
function updateBoardColumn(nodeId: string, args: Record<string, unknown>): ToolResult {
  const m = messages(editMessages);
  const target = columnTarget(nodeId, args);
  if (isResult(target)) return target;
  const { boardId, board, column } = target;
  const title = textArg(args.title, "title");
  if (isResult(title)) return title;
  const at = positionArg(args.position);
  if (isResult(at)) return at;
  if (title === undefined && at === undefined) return refused(m.answer.columnNothingToChange);
  const newTitle = title === undefined ? undefined : columnTitleOf(title);
  if (newTitle === "") return refused(m.answer.columnTitleMissing);
  const renamed = newTitle !== undefined && newTitle !== column.title;
  const taken = renamed ? board.columns.find((c) => c.id !== column.id && sameName(c.title, newTitle)) : undefined;
  if (taken) return refused(m.answer.columnTaken(taken.title, taken.id));
  const index = board.columns.findIndex((c) => c.id === column.id);
  // A place past the end is the last one.
  const moved = at !== undefined && Math.min(at, board.columns.length - 1) !== index;
  if (!renamed && !moved) return refused(m.answer.columnUnchanged(column.title));

  const renamedBoard = renamed ? renameColumn(board, column.id, newTitle) : board;
  const next = moved ? moveColumn(renamedBoard, column.id, at) : renamedBoard;
  const refusal = missionRefusal(boardId, board, next);
  if (refusal) return refusal;
  writeBoard(boardId, next);
  talk(nodeId, boardId);
  const now = renamed ? newTitle : column.title;
  const position = next.columns.findIndex((c) => c.id === column.id) + 1;
  const told = changedColumn(nodeId, boardId, {
    text: (actor) => (renamed && moved ? m.change.columnRenamedMoved(actor, column.title, now) : renamed ? m.change.columnRenamed(actor, column.title, now) : m.change.columnMoved(actor, now)),
    line: { verb: "edited", column: now, ...(renamed ? { renamedFrom: column.title } : {}), ...(moved ? { position } : {}), before: board },
    undo: () => undoEditColumn(boardId, column.id, { title: column.title, index }, { ...(renamed ? { title: now } : {}), ...(moved ? { index: position - 1 } : {}) }),
  });
  return said(`${m.answer.columnEdited(now, boardName(boardId), renamed ? column.title : undefined, moved ? position : undefined, columnTitles(next))}${told ? ` ${m.managerToldColumn}` : ""}`);
}

/**
 * The Undo of a column's rename and move: the title goes back if the column still holds the agent's and the old one is
 * free, the place if the column still stands where the agent put it; what changed again since stays, and the answer says so.
 */
function undoEditColumn(boardId: string, columnId: string, was: { title: string; index: number }, did: { title?: string; index?: number }): Undid {
  const m = messages(editMessages).undo;
  const now = boardNow(boardId);
  if (!now) return { outcome: { done: false, why: m.boardGone }, touched: false };
  const column = now.columns.find((c) => c.id === columnId);
  if (!column) return { outcome: { done: false, why: m.columnItselfGone }, touched: false };
  let next = now;
  // What stayed: as the person's toast says it, and as a mission's Manager reads it.
  const kept: string[] = [];
  const lines: string[] = [];
  if (did.title !== undefined) {
    if (column.title === did.title && !now.columns.some((c) => c.id !== columnId && sameName(c.title, was.title))) next = renameColumn(next, columnId, was.title);
    else {
      kept.push(m.columnRenamedSince);
      lines.push(m.line.columnRenamedSince(column.title));
    }
  }
  if (did.index !== undefined) {
    if (now.columns.findIndex((c) => c.id === columnId) === did.index) next = moveColumn(next, columnId, was.index);
    else {
      kept.push(m.columnMovedSince);
      lines.push(m.line.columnMovedSince(column.title));
    }
  }
  const touched = next !== now;
  if (touched) writeBoard(boardId, next);
  if (kept.length === 0) return { outcome: { done: true }, touched };
  const why = kept.map((reason, i) => (i === 0 ? reason : reason.charAt(0).toLowerCase() + reason.slice(1))).join("; ");
  return { outcome: { done: false, why }, touched, kept: lines.join("; ") };
}

/**
 * delete_board_column: the column goes through `@/kanban/undoable`, as the board's own delete does, with its cards, or
 * after they went to the end of another column (`move_cards_to`: a linked issue follows its card as in move_board_card).
 * The last column stays, and so does any column a running mission would find elsewhere without it.
 */
function deleteBoardColumn(nodeId: string, args: Record<string, unknown>): ToolResult {
  const m = messages(editMessages);
  const target = columnTarget(nodeId, args);
  if (isResult(target)) return target;
  const { boardId, board, column } = target;
  if (board.columns.length <= 1) return refused(m.answer.columnLast(column.title));
  const to = textArg(args.move_cards_to, "move_cards_to");
  if (isResult(to)) return to;
  const wantedTo = to?.trim() ?? "";
  const takes = wantedTo ? columnNamed(board.columns, wantedTo) : undefined;
  if (wantedTo && !takes) return refused(m.answer.columnUnknown(wantedTo, columnList([{ nodeId: boardId, board }])));
  if (takes?.id === column.id) return refused(m.answer.columnMoveToSame(column.title));

  // `removeColumn` keeps no more than the columns and the cards: the copy keeps the board's other keys (the column handed to the Fleet).
  const next: KanbanPayload = { ...board, ...removeColumn(takes ? moveCardsTo(board, column.id, takes.id) : board, column.id) };
  const refusal = missionRefusal(boardId, board, next);
  if (refusal) return refusal;
  const ids = [...column.cardIds];
  // Read before the delete: a deleted card bears no agent's name. The cards that move stay as they are.
  const carriers = takes ? [] : ids.flatMap((id) => cardCarrier(boardId, id)?.name ?? []);
  const folder = folderOf(nodeId);
  // The cards go first, one by one, so that a linked issue follows its card; the column is empty when it goes.
  if (takes) for (const id of ids) void moveCardWithGithub(boardId, id, takes.id, undefined, folder).catch(() => undefined);
  const removed = removeColumnUndoable(boardId, column.id);
  if (!removed) return refused(m.answer.columnUnknown(column.title, columnList([{ nodeId: boardId, board }])));
  talk(nodeId, boardId);
  const count = ids.length;
  const linked = takes ? 0 : ids.filter((id) => board.cards[id]?.github).length;
  const told = changedColumn(nodeId, boardId, {
    text: (actor) => m.change.columnDeleted(actor, column.title, count === 0 ? "" : takes ? m.change.columnCardsMoved(count, takes.title) : m.change.columnCards(count)),
    line: { verb: "deleted", column: column.title, cards: ids, ...(takes ? { movedTo: takes.title } : {}), before: board },
    undo: () => undoDeleteColumn(nodeId, boardId, removed, takes ? { to: takes, ids } : undefined),
  });
  const how = count === 0 ? "" : takes ? m.answer.columnDeletedMoved(count, takes.title) : m.answer.columnDeletedWithCards(count);
  const issues = linked > 0 ? m.answer.columnIssues(linked, CLOSED_WITHIN_DAYS) : "";
  const carried = carriers.length > 0 ? m.answer.columnCarried([...new Set(carriers)].join(", ")) : "";
  return said([m.answer.columnDeleted(column.title, boardName(boardId), how), issues, carried, told ? m.managerToldColumn : ""].filter(Boolean).join(" "));
}

/**
 * The Undo of a column's delete: the column is back, at its place, with its cards (`restore`); one that moved its cards
 * to another column takes back those still standing there (through `moveCardWithGithub`, so that a linked issue follows
 * back), and says how many stayed. Back already: nothing to put back.
 */
function undoDeleteColumn(callerId: string, boardId: string, removed: RemovedColumn, moved?: { to: KanbanColumn; ids: string[] }): Undid {
  const m = messages(editMessages).undo;
  const restored = removed.restore();
  if (restored === "no-board") return { outcome: { done: false, why: m.boardGone }, touched: false };
  if (restored === "mission") return { outcome: { done: false, why: m.missionHasColumns }, touched: false };
  if (restored !== "back") return { outcome: { done: true }, touched: false };
  if (!moved) return { outcome: { done: true }, touched: true };
  const standing = new Set(boardNow(boardId)?.columns.find((c) => c.id === moved.to.id)?.cardIds ?? []);
  const back = moved.ids.filter((id) => standing.has(id));
  const folder = folderOf(callerId);
  for (const id of back) void moveCardWithGithub(boardId, id, removed.column.id, undefined, folder).catch(() => undefined);
  const stayed = moved.ids.length - back.length;
  if (stayed === 0) return { outcome: { done: true }, touched: true };
  return { outcome: { done: false, why: m.columnCardsStay(stayed) }, touched: true, kept: m.line.columnCardsStay(stayed) };
}

/** The name an agent goes by in a change's text. */
const actorOf = (nodeId: string) => nodeNameOf(nodesStore.getState().nodes[nodeId]) || messages(editMessages).someone;

/**
 * The Kanban board of the caller's own canvas that `raw` names, wired to it or not: by its id, else by its name when only one
 * board of the canvas has it (rename_board, delete_board). Boards of another tab or project are out of reach (`./reach.ts`).
 */
function boardOfCanvas(nodeId: string, raw: unknown): { workspaceId: string; boardId: string; board: KanbanPayload } | ToolResult {
  const m = messages(editMessages).answer;
  const reach = reachOf(nodeId);
  if (isReachRefusal(reach)) return reach;
  const wanted = typeof raw === "string" ? raw.trim() : "";
  if (!wanted) return refused(m.boardMissing);
  const boards = Object.entries(nodesStore.getState().nodes).flatMap(([id, record]) => (record.kind === "kanban" && reachable(nodeId, id) ? [{ boardId: id, board: record.payload }] : []));
  const byId = boards.find(({ boardId }) => boardId === wanted);
  if (byId) return { workspaceId: reach.workspaceId, ...byId };
  // A node of the canvas that is no board (a terminal, a Fleet, an output) is told so: only a board is taken for a node here.
  if (reachable(nodeId, wanted)) return refused(m.boardNotBoard(wanted));
  const byName = boards.filter(({ board }) => sameName(board.title || messages(kanbanNodeMessages).title, wanted));
  if (byName.length > 1) return refused(m.boardAmbiguous(wanted, byName.map(({ boardId }) => boardId).sort().join(", ")));
  return byName[0] ? { workspaceId: reach.workspaceId, ...byName[0] } : outOfReach(wanted);
}

/**
 * rename_board: the board's name, clipped to a header's length, on any board of the caller's canvas; the user is told once,
 * with an Undo that gives the old name back while the board still holds the agent's. A mission's board may be renamed: no
 * lookup of the mission goes by the board's name.
 */
function renameBoard(nodeId: string, args: Record<string, unknown>): ToolResult {
  const m = messages(editMessages);
  const found = boardOfCanvas(nodeId, args.board);
  if (isResult(found)) return found;
  const raw = textArg(args.title, "title");
  if (isResult(raw)) return raw;
  const title = clip(oneLine(raw ?? ""), MAX_BOARD_TITLE);
  if (!title) return refused(t().boards.nameMissing);
  const { workspaceId, boardId, board } = found;
  const from = board.title || messages(kanbanNodeMessages).title;
  if (title === from) return refused(m.answer.boardNameSame(from));
  nodesStore.getState().update(boardId, { title });
  agentChanged({ agentId: nodeId, workspaceId, nodeId: boardId, text: m.change.boardRenamed(actorOf(nodeId), from, title), undo: () => undoRenameBoard(boardId, title, board.title) });
  return said(m.answer.boardRenamed(from, title));
}

/** The Undo of a rename: the old name is back while the board still holds the agent's; renamed again since, it keeps that. */
function undoRenameBoard(boardId: string, renamedTo: string, was: string | undefined): UndoOutcome {
  const m = messages(editMessages).undo;
  const now = boardNow(boardId);
  if (!now) return { done: false, why: m.boardGone };
  if (now.title !== renamedTo) return { done: false, why: m.boardRenamedSince };
  nodesStore.getState().update(boardId, { title: was });
  return { done: true };
}

/**
 * delete_board: the board leaves the canvas with the wires that join it, as a node the user deletes does (`removeNodes`), on any
 * board of the caller's canvas, wired or not; no confirm, the user's Undo toast puts it back. Refused on a board a running
 * mission works: its Manager moves the cards. A linked GitHub issue is not touched.
 */
function deleteBoard(nodeId: string, args: Record<string, unknown>): ToolResult {
  const m = messages(editMessages);
  const found = boardOfCanvas(nodeId, args.board);
  if (isResult(found)) return found;
  const { workspaceId, boardId, board } = found;
  const name = board.title || messages(kanbanNodeMessages).title;
  const runner = missionFleetOn(boardId);
  if (runner) return refused(m.answer.boardRunByMission(name, nodeNameOf(nodesStore.getState().nodes[runner]) || undefined));
  const cards = Object.keys(board.cards).length;
  const removal = removeNodes(workspaceId, [boardId]);
  if (!removal) return outOfReach(boardId);
  agentChanged({
    agentId: nodeId,
    workspaceId,
    nodeId: boardId,
    text: m.change.boardDeleted(actorOf(nodeId), name, cards > 0 ? m.change.columnCards(cards) : ""),
    undo: () => undoRemoval(removal),
  });
  return said(m.answer.boardDeleted(name, cards > 0 ? m.answer.boardDeletedWith(cards) : ""));
}

/** The Undo of a board's removal: the node, its wires and its row are back (`removeNodes`); back already, or the canvas not loaded. */
function undoRemoval(removal: NodeRemoval): UndoOutcome {
  return removal.restore() === "no-canvas" ? { done: false, why: messages(editMessages).undo.canvasGone } : { done: true };
}

/** A list argument: an array, or the JSON text of one (some clients send a list as a string); null otherwise. */
export function listArg(raw: unknown): unknown[] | null {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** What open_board will make, checked whole before anything is: its name, its columns' titles, its first cards. */
function boardDraft(args: Record<string, unknown>): { title: string; columns: string[]; cards: CardDraft[] } | ToolResult {
  const b = t().boards;
  const title = clip(oneLine(typeof args.title === "string" ? args.title : ""), MAX_BOARD_TITLE);
  if (!title) return refused(b.nameMissing);

  let columns = [...messages(kanbanMessages).defaultColumns];
  if (args.columns !== undefined && args.columns !== null) {
    const raw = listArg(args.columns);
    if (!raw || raw.some((column) => typeof column !== "string")) return refused(b.columnsNotList);
    const named = (raw as string[]).map(oneLine).filter(Boolean);
    // Columns are found by title too (add_board_card, move_board_card): two of one name could not be told apart.
    const twice = named.find((column, i) => named.findIndex((other) => sameName(other, column)) !== i);
    if (twice) return refused(b.columnTwice(twice));
    if (named.length > 0) columns = named;
  }

  const cards: CardDraft[] = [];
  if (args.cards !== undefined && args.cards !== null) {
    const raw = listArg(args.cards);
    if (!raw) return refused(b.cardsNotList);
    for (const [i, item] of raw.entries()) {
      // A bare title is a card too.
      const card = typeof item === "string" ? { title: item } : typeof item === "object" && item !== null ? (item as Record<string, unknown>) : null;
      if (!card) return refused(b.cardsNotList);
      const cardTitle = typeof card.title === "string" ? oneLine(card.title) : "";
      if (!cardTitle) return refused(b.cardTitleMissing(i + 1));
      const priority = card.priority === undefined || card.priority === null ? "none" : card.priority;
      if (!(KANBAN_PRIORITIES as readonly unknown[]).includes(priority)) return refused(b.cardPriorityUnknown(i + 1, String(priority)));
      cards.push({ title: cardTitle, notes: typeof card.notes === "string" ? card.notes.trim() : "", priority: priority as KanbanPriority });
    }
  }
  return { title, columns, cards };
}

/**
 * The boards that make open_board refuse: those wired to the caller, and for a Fleet those handed to it ("Plan with the fleet"),
 * when they stand on its canvas (a board deleted keeps its record, and its hand-over, for an undo, but is no board in use).
 */
function boardsInUse(nodeId: string, fleet: boolean): string[] {
  const wired = (wiredBoardsOf(nodeId) ?? []).map(({ nodeId: id }) => id);
  const record = nodesStore.getState().nodes[nodeId];
  const elements = (record ? sceneAccess(record.workspaceId)?.elements() : undefined) ?? [];
  const handed = fleet ? linkedBoards(nodeId).map(({ nodeId: id }) => id).filter((id) => elements.some((e) => e.id === id && !e.isDeleted)) : [];
  return [...new Set([...wired, ...handed])];
}

/** The Undo of an opened board: it goes, with its wire, while it holds what the agent made; used since, it stays. Gone already: nothing to take back. */
function undoOpenBoard(workspaceId: string, boardId: string, made: KanbanPayload): UndoOutcome {
  const m = messages(editMessages).undo;
  const now = boardNow(boardId);
  if (!now) return { done: true };
  const same = (a: KanbanPayload) => JSON.stringify([a.title, a.columns, a.cards]);
  if (same(now) !== same(made)) return { done: false, why: m.boardUsedSince };
  removeNodes(workspaceId, [boardId]);
  return { done: true };
}

/**
 * open_board: a new board beside the caller (an agent's terminal or a Fleet), in its workspace on screen or not, wired
 * to it in the same undo step, as "+ Link" wires one (`withBoardLink`): editable at once by the board tools. It takes
 * neither the view nor the keyboard, as a node nobody asked for (`@/agents/arrivals`). No `orchestrator`: a Fleet's
 * board of its own is not handed to its mission by this call; wired to it, the go-ahead can still run the mission on it
 * (`chosenBoard`, `setUpBoard`), after the boards the user attached.
 *
 * Placed as an output is (@/agents/agentWork `withItemPlaced`): right of the caller, under what it made before, clear of
 * every node and, as it arrives without moving the view, of the occupied lane; in the caller's group when it stands in
 * one, the frame grown to hold it, else in a group made around the caller and it. Attached
 * to the caller (`customData.attachedTo`, @/agents/attachments): Arrange keeps it beside its agent, and a group made
 * around the agent later, or "Remove from group", takes it along.
 */
async function openBoard(nodeId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const b = t().boards;
  const record = nodesStore.getState().nodes[nodeId];
  if (!record) return refused(b.gone);
  const workspaceId = record.workspaceId;
  // Checked before the node is made: a refusal leaves nothing behind.
  const scene = sceneAccess(workspaceId);
  if (!scene) return refused(t().links.noCanvas);
  if (!scene.elements().some((e) => e.id === nodeId && !e.isDeleted)) return refused(b.gone);
  // Never a new board while one is wired (the user's rule, 9 Dec): the one it has is the one to work.
  const standing = boardsInUse(nodeId, record.kind === "fleet");
  if (standing.length > 0) {
    const mission = record.kind === "fleet" && standing.some((id) => missionFleetOn(id) === nodeId);
    const named = standing.map((id) => `"${boardName(id)}" (${id})`).join(", ");
    return refused(messages(editMessages).answer.openRefused(named, standing.length, record.kind === "fleet", mission));
  }
  const draft = boardDraft(args);
  if ("content" in draft) return draft;

  let board: KanbanPayload = emptyBoard(draft.columns);
  for (const card of draft.cards) board = addCard(board, board.columns[0].id, card);
  const payload: KanbanPayload = { title: draft.title, ...board };
  const element = createNodeElement("kanban", { x: 0, y: 0 });
  // The node's row comes before its element: a scene save purges the rows of nodes it does not list.
  await nodesStore.getState().create(element.id, { workspaceId, kind: "kanban", payload });
  // Read after the wait: the scene may have changed meanwhile.
  const now = sceneAccess(workspaceId);
  const caller = now?.elements().find((e) => e.id === nodeId && !e.isDeleted);
  if (!now || !caller) return refused(now ? b.gone : t().links.noCanvas);
  // As wide as its node makes it once shown: what it stands beside does not move a second time.
  const attached = { ...element, width: kanbanWidth(payload.columns.length), customData: { ...element.customData, attachedTo: nodeId } } as ExcalidrawElement;
  // Beside its caller under what it made before, into its group, made around them when it stands in none (@/agents/agentWork).
  now.write(withBoardLink(withItemPlaced(now.elements(), attached, nodeId, { ...linkGroupOptions(workspaceId), isMissionBoard }, laneCovers(workspaceId)), nodeId, element.id));
  if (!boardLinksOf(now.elements(), nodeId).includes(element.id)) return refused(b.notWiredAfterAll(draft.title, element.id));
  talk(nodeId, element.id);
  agentChanged({
    agentId: nodeId,
    workspaceId,
    nodeId: element.id,
    text: messages(editMessages).change.boardOpened(actorOf(nodeId), draft.title),
    undo: () => undoOpenBoard(workspaceId, element.id, payload),
  });
  const view = {
    board: element.id,
    title: draft.title,
    editable: true,
    columns: payload.columns.map((column) => ({ id: column.id, title: column.title, cards: column.cardIds.map((id) => ({ id, title: payload.cards[id].title })) })),
  };
  return said(`${b.opened(draft.title, element.id)}\n${JSON.stringify(view, null, 2)}`);
}

/** One call of an agent's, or a Fleet's, board tools, by name; null when `name` is none of them. */
export function boardTool(nodeId: string, name: string, args: Record<string, unknown>): ToolResult | Promise<ToolResult> | null {
  // Every other board tool writes: the agent is at its board (`@/kanban/boardWatch`).
  if (name !== "linked_boards" && BOARD_TOOLS.has(name)) boardWritten(nodeId);
  switch (name) {
    case "linked_boards":
      return listBoards(nodeId, args);
    case "add_board_card":
      return addBoardCard(nodeId, args);
    case "update_board_card":
      return updateBoardCard(nodeId, args);
    case "move_board_card":
      return moveBoardCard(nodeId, args);
    case "delete_board_card":
      return deleteBoardCard(nodeId, args);
    case "add_board_column":
      return addBoardColumn(nodeId, args);
    case "update_board_column":
      return updateBoardColumn(nodeId, args);
    case "delete_board_column":
      return deleteBoardColumn(nodeId, args);
    case "rename_board":
      return renameBoard(nodeId, args);
    case "delete_board":
      return deleteBoard(nodeId, args);
    case "open_board":
      return openBoard(nodeId, args);
    default:
      return null;
  }
}
