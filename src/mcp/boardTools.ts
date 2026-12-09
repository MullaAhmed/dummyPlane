import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { agentChanged, type UndoOutcome } from "@/agents/agentChanges";
import { wiredBoardsOf, type WiredBoard } from "@/agents/boardLinks";
import { laneCovers } from "@/agents/laneCover";
import { placeBeside } from "@/agents/placeBeside";
import { sceneAccess } from "@/agents/sceneAccess";
import { clip } from "@/agents/taskSummary";
import { talk } from "@/agents/talkWires";
import { boardLinksOf, withBoardLink } from "@/agents/wires";
import { createNodeElement } from "@/canvas/nodeElement";
import { messages } from "@/i18n";
import { addCard, columnOf, emptyBoard, removeCard, type CardDraft } from "@/kanban/board";
import { moveCardWithGithub } from "@/kanban/github";
import { kanbanMessages } from "@/kanban/messages";
import { missionCardChanged, missionCardUndone, type CardVerb } from "@/mission/boardEdits";
import { oneLine, sameName } from "@/mission/mission";
import { KANBAN_PRIORITIES, type KanbanCard, type KanbanColumn, type KanbanPayload, type KanbanPriority } from "@/nodes/types";
import { nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { refused, said, type ToolResult } from "./agentTools";
import { boardsAnswer } from "./boardAnswer";
import { editMessages } from "./editMessages";
import { agentMessages } from "./messages";

/**
 * The tools of an agent, or a Fleet, wired to a Kanban board (`@/agents/boardLinks`): read the board's cards, add
 * one, move one. They work the same store as the board's own menu and the Manager's `move_card`: the Kanban node's
 * payload, through `@/kanban/board`, and a move goes through `moveCardWithGithub` so a linked issue follows. A mission's
 * own board is theirs too: its Manager is told of each change (`@/mission/boardEdits`) and decides what follows. Each
 * change is told to the user once, with an Undo (`@/agents/agentChanges`). And open_board opens a board of the
 * caller's own, beside it and wired to it as "+ Link" wires one, for the work it tracks.
 */

const t = () => messages(agentMessages);

/** The tools' names: the agent's and the Fleet's lists carry them, the Manager's does not. */
export const BOARD_TOOLS: ReadonlySet<string> = new Set(["linked_boards", "add_board_card", "move_board_card", "open_board"]);

/** A board's name is a header's: longer ones are clipped. */
const MAX_BOARD_TITLE = 80;

/** Their specs, after the linked agents' (`./linkTools.ts`). */
export function boardTools() {
  const d = t().tools;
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
          board: { type: "string", description: d.boardId },
        },
        required: ["title"],
      },
    },
    {
      name: "move_board_card",
      description: d.moveBoardCard,
      inputSchema: {
        type: "object",
        properties: { card: { type: "string", description: d.moveBoardCardCard }, column: { type: "string", description: d.moveBoardCardColumn } },
        required: ["card", "column"],
      },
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
  return boardsAnswer(boards, { tool: "linked_boards", note: t().boards.note, card: args.card, extra: () => ({ editable: true }) });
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

/** What an Undo did: how it ended, and whether it put anything back (a mission's Manager hears of that). */
interface Undid {
  outcome: UndoOutcome;
  touched: boolean;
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
function changedCard(nodeId: string, boardId: string, change: { verb: CardVerb; card: KanbanCard; column: KanbanColumn; before: KanbanPayload; undo: () => Undid }): boolean {
  const caller = nodesStore.getState().nodes[nodeId];
  const m = messages(editMessages);
  const actor = nodeNameOf(caller) || m.someone;
  const text = change.verb === "added" ? m.change.cardAdded(actor, change.card.title, change.column.title) : m.change.cardMoved(actor, change.card.title, change.column.title);
  const told = missionCardChanged(boardId, { actorId: nodeId, actor, cardId: change.card.id, card: change.card.title, verb: change.verb, column: change.column.title, before: change.before });
  if (caller) {
    agentChanged({
      agentId: nodeId,
      workspaceId: caller.workspaceId,
      nodeId: boardId,
      text,
      undo: () => {
        const undid = change.undo();
        if (undid.touched) missionCardUndone(boardId, { actorId: nodeId, actor, card: change.card.title, cardId: change.card.id });
        return undid.outcome;
      },
    });
  }
  return told;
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
  let id = "";
  const next = addCard(board, column.id, { title, notes, priority: priority as KanbanPriority }, () => (id = crypto.randomUUID()));
  nodesStore.getState().update(found.nodeId, { columns: next.columns, cards: next.cards });
  talk(nodeId, found.nodeId);
  const added = next.cards[id];
  const told = changedCard(nodeId, found.nodeId, { verb: "added", card: added, column, before: board, undo: () => undoAdd(found.nodeId, added, column.id) });
  return said(`${t().boards.added(title, column.title, id)}${told ? ` ${messages(editMessages).managerTold}` : ""}`);
}

/** The Undo of an added card: it goes if it is still as the agent made it, where it put it. Already gone: nothing to take back. */
function undoAdd(boardId: string, added: KanbanCard, columnId: string): Undid {
  const m = messages(editMessages).undo;
  const now = boardNow(boardId);
  if (!now) return { outcome: { done: false, why: m.boardGone }, touched: false };
  const card = now.cards[added.id];
  if (!card) return { outcome: { done: true }, touched: false };
  if (!sameCard(card, added)) return { outcome: { done: false, why: m.cardChanged(card.title) }, touched: false };
  if (columnOf(now, added.id)?.id !== columnId) return { outcome: { done: false, why: m.cardMovedSince(card.title) }, touched: false };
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

async function moveBoardCard(nodeId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const boards = wired(nodeId);
  if (isRefusal(boards)) return boards;
  if (boards.length === 0) return refused(t().boards.none);
  const found = cardNamed(boards, args.card);
  if ("content" in found) return found;
  const card = found.board.board.cards[found.cardId];
  const wantedColumn = typeof args.column === "string" ? args.column.trim() : "";
  const column = columnNamed(found.board.board.columns, wantedColumn);
  if (!column) return refused(t().fleet.columnUnknown(wantedColumn, found.board.board.columns.map((c) => c.title).join(", ")));
  // Where `gh` runs for a linked issue: the agent's own folder (a Fleet has none: the project on screen). Never an empty
  // one, which would stand for a folder and keep the issue where it was.
  const folder = folderOf(nodeId);
  const before = found.board.board;
  const from = columnOf(before, card.id);
  const index = from ? from.cardIds.indexOf(card.id) : 0;
  // The card lands at once; its issue follows in the board's GitHub queue, which a slow `gh` holds up to 60 s a call
  // behind the board's earlier moves, far past the 30 s Rust gives a tool. Its failure is the user's toast, as for a drag.
  void moveCardWithGithub(found.board.nodeId, card.id, column.id, undefined, folder).catch(() => undefined);
  talk(nodeId, found.board.nodeId);
  const told = changedCard(nodeId, found.board.nodeId, { verb: "moved", card, column, before, undo: () => undoMove(nodeId, found.board.nodeId, card, column, from, index) });
  return said(`${t().fleet.cardMoved(card.title, column.title)}${told ? ` ${messages(editMessages).managerTold}` : ""}`);
}

/**
 * The Undo of a move: the card goes back to its column and index, through `moveCardWithGithub` so that a linked issue
 * follows back, if it still stands in the column the agent put it in. Moved again since, or gone: it stays.
 */
function undoMove(callerId: string, boardId: string, card: KanbanCard, to: KanbanColumn, from: KanbanColumn | undefined, index: number): Undid {
  const m = messages(editMessages).undo;
  const now = boardNow(boardId);
  if (!now) return { outcome: { done: false, why: m.boardGone }, touched: false };
  if (!now.cards[card.id]) return { outcome: { done: false, why: m.cardGone(card.title) }, touched: false };
  if (columnOf(now, card.id)?.id !== to.id) return { outcome: { done: false, why: m.cardMovedSince(card.title) }, touched: false };
  if (!from) return { outcome: { done: false, why: m.cardMovedSince(card.title) }, touched: false };
  if (!now.columns.some((c) => c.id === from.id)) return { outcome: { done: false, why: m.columnGone(card.title, from.title) }, touched: false };
  void moveCardWithGithub(boardId, card.id, from.id, index, folderOf(callerId)).catch(() => undefined);
  return { outcome: { done: true }, touched: true };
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
 * open_board: a new board beside the caller (an agent's terminal or a Fleet), in its workspace on screen or not, wired
 * to it in the same undo step, as "+ Link" wires one (`withBoardLink`): editable at once by the board tools. It takes
 * neither the view nor the keyboard, as a node nobody asked for (`@/agents/arrivals`). No `orchestrator`: a Fleet's
 * board of its own is not handed to its mission (`setUpBoard` takes only those).
 *
 * Placed as an output is (`placeBeside`): right of the caller, clear of every node and, as it arrives without moving
 * the view, of the occupied lane; in the caller's group when it stands in one, the frame grown to hold it. Attached
 * to the caller (`customData.attachedTo`, @/agents/attachments): Arrange keeps it beside its agent, and a group made
 * around the agent later, or "Remove from group", takes it along.
 */
async function openBoard(nodeId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const b = t().boards;
  const draft = boardDraft(args);
  if ("content" in draft) return draft;
  const record = nodesStore.getState().nodes[nodeId];
  if (!record) return refused(b.gone);
  const workspaceId = record.workspaceId;
  // Checked before the node is made: a refusal leaves nothing behind.
  const scene = sceneAccess(workspaceId);
  if (!scene) return refused(t().links.noCanvas);
  if (!scene.elements().some((e) => e.id === nodeId && !e.isDeleted)) return refused(b.gone);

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
  const attached = { ...element, customData: { ...element.customData, attachedTo: nodeId } } as ExcalidrawElement;
  now.write(withBoardLink(placeBeside(now.elements(), attached, nodeId, laneCovers(workspaceId)), nodeId, element.id));
  if (!boardLinksOf(now.elements(), nodeId).includes(element.id)) return refused(b.notWiredAfterAll(draft.title, element.id));
  talk(nodeId, element.id);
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
  switch (name) {
    case "linked_boards":
      return listBoards(nodeId, args);
    case "add_board_card":
      return addBoardCard(nodeId, args);
    case "move_board_card":
      return moveBoardCard(nodeId, args);
    case "open_board":
      return openBoard(nodeId, args);
    default:
      return null;
  }
}
