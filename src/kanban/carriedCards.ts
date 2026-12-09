import { agentChanged, type UndoOutcome } from "@/agents/agentChanges";
import { missionFleetOn, wiredBoardsOf } from "@/agents/boardLinks";
import { atWork } from "@/agents/spawnFamily";
import { messages } from "@/i18n";
import { cutWhole } from "@/lib/cut";
import { editMessages } from "@/mcp/editMessages";
import { agentMessages } from "@/mcp/messages";
import { outReport } from "@/mcp/protocol";
import { missionCardChanged, missionCardUndone, taskOfCard } from "@/mission/boardEdits";
import { oneLine, sameName, type ReportStatus } from "@/mission/mission";
import { missionOf } from "@/mission/store";
import type { CarriedCard, KanbanCard, KanbanColumn, KanbanPayload } from "@/nodes/types";
import { nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { columnOf, updateCard } from "./board";
import { moveCardWithGithub } from "./github";
import { namedDoneColumn } from "./githubSync";
import { blockedColumn, flagCard, inProgressColumn, setCardAgent } from "./missionLink";

/**
 * The card a sub-agent carries (spawn_agent's `card`): the board is the source of truth, so the card follows the work by
 * itself. At the spawn, the sub-agent is wired to the card's board, its name goes on the card and the card to the
 * board's in-progress column; its report moves it to Done ("done") or Blocked ("blocked", "failed"), its summary added to
 * the card's notes. No column is made: a board without one leaves the card where it stands, and the spawner is told.
 * One agent at work per card. Each move is told to the user once, with an Undo (`@/agents/agentChanges`), and to a
 * running mission's Manager (`@/mission/boardEdits`), as an agent's own move_board_card is.
 */

const m = () => messages(editMessages).carry;

/** What a report adds to its card's notes: its summary on one line, cut. */
const MAX_REPORT_NOTE = 300;

const boardNow = (boardId: string): KanbanPayload | null => {
  const record = nodesStore.getState().nodes[boardId];
  return record?.kind === "kanban" ? record.payload : null;
};

/** Where `gh` runs for a linked issue: the agent's own folder, never an empty one. */
const folderOf = (nodeId: string) => terminalOf(nodesStore.getState().nodes[nodeId])?.cwd.trim() || undefined;

/**
 * The agent at work that carries the card (spawn_agent's `card`) and whose name the card still bears: the user, or a
 * later spawn, may have given it on. Read before a delete: a deleted card bears no name.
 */
export function cardCarrier(boardId: string, cardId: string): { id: string; name: string } | undefined {
  const card = boardNow(boardId)?.cards[cardId];
  for (const [id, record] of Object.entries(nodesStore.getState().nodes)) {
    const carried = terminalOf(record)?.forCard;
    if (carried?.board !== boardId || carried.card !== cardId || !atWork(id)) continue;
    const name = nodeNameOf(record);
    if (card?.agent && sameName(card.agent, name)) return { id, name };
  }
  return undefined;
}

/** Who holds the card: the agent that carries it (`cardCarrier`), or the agent at work on its task in a running mission. */
function holderOf(boardId: string, cardId: string): { id: string; name: string } | undefined {
  const nodes = nodesStore.getState().nodes;
  const carrier = cardCarrier(boardId, cardId);
  if (carrier) return carrier;
  const fleetId = missionFleetOn(boardId);
  const holder = fleetId ? taskOfCard(fleetId, cardId)?.holder : undefined;
  const member = holder ? missionOf(nodes[fleetId!])?.members.find((one) => one.name === holder && !one.handedTo && !one.abandoned) : undefined;
  return member && holder && atWork(member.nodeId) ? { id: member.nodeId, name: holder } : undefined;
}

/**
 * spawn_agent's `card`: the card on a board wired to the spawner, by id, else by a title only one card has; the
 * refusal's text when it names none, several, or a card another agent at work holds. Undefined when none is given.
 */
export function cardToCarry(parentId: string, raw: unknown): (CarriedCard & { title: string }) | string | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const t = messages(agentMessages);
  if (typeof raw !== "string") return t.boards.cardUnknown(String(raw));
  const wanted = raw.trim();
  if (!wanted) return undefined;
  const boards = wiredBoardsOf(parentId);
  if (boards === null) return t.links.noCanvas;
  if (boards.length === 0) return t.boards.none;
  const byId = boards.find(({ board }) => board.cards[wanted]);
  const matches = byId
    ? [{ boardId: byId.nodeId, card: byId.board.cards[wanted] }]
    : boards.flatMap(({ nodeId, board }) => Object.values(board.cards).filter((card) => sameName(card.title, wanted)).map((card) => ({ boardId: nodeId, card })));
  if (matches.length > 1) return t.boards.cardAmbiguous(wanted, matches.map((match) => match.card.id).join(", "));
  const [found] = matches;
  if (!found) return t.boards.cardUnknown(wanted);
  const holder = holderOf(found.boardId, found.card.id);
  // Its own card: a chunk of the work goes down without it, or the chunk's report would move the card for the whole.
  if (holder) return holder.id === parentId ? m().yours(found.card.title) : m().held(found.card.title, holder.name);
  return { board: found.boardId, card: found.card.id, title: found.card.title };
}

/** Two cards alike in every field they hold. */
const sameCard = (a: KanbanCard, b: KanbanCard) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof KanbanCard>;
  return [...keys].every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));
};

/** A change the app made to a carried card: the card before and after, the column it left and the one it stands in. */
interface CardChange {
  boardId: string;
  before: KanbanCard;
  after: KanbanCard;
  from: KanbanColumn | undefined;
  index: number;
  to: KanbanColumn | undefined;
}

/**
 * The Undo of a change to a carried card: the card as it was, back in its column and place, if it still stands as the
 * change left it. Changed or moved since, or gone: it stays. `touched`: whether anything was put back.
 */
function undoChange(change: CardChange, folder: string | undefined): { outcome: UndoOutcome; touched: boolean } {
  const u = messages(editMessages).undo;
  const now = boardNow(change.boardId);
  if (!now) return { outcome: { done: false, why: u.boardGone }, touched: false };
  const card = now.cards[change.after.id];
  if (!card) return { outcome: { done: false, why: u.cardGone(change.after.title) }, touched: false };
  if (!sameCard(card, change.after)) return { outcome: { done: false, why: u.cardChanged(card.title) }, touched: false };
  if (change.to && columnOf(now, card.id)?.id !== change.to.id) return { outcome: { done: false, why: u.cardMovedSince(card.title) }, touched: false };
  nodesStore.getState().update(change.boardId, { cards: { ...now.cards, [card.id]: change.before } });
  const { from, to } = change;
  if (!from || !to || from.id === to.id) return { outcome: { done: true }, touched: true };
  if (!now.columns.some((c) => c.id === from.id)) return { outcome: { done: false, why: u.columnGone(card.title, from.title) }, touched: true };
  void moveCardWithGithub(change.boardId, card.id, from.id, change.index, folder).catch(() => undefined);
  return { outcome: { done: true }, touched: true };
}

/**
 * Writes the card's new fields, moves it to `to` (its GitHub issue following), and tells the change: to a running
 * mission's Manager, and to the user once with an Undo, as `actorId`'s.
 */
function changeCard(actorId: string, boardId: string, board: KanbanPayload, after: KanbanPayload, cardId: string, to: KanbanColumn | undefined, text: (actor: string, card: string, column: string) => string) {
  const before = board.cards[cardId];
  const from = columnOf(board, cardId);
  const folder = folderOf(actorId);
  nodesStore.getState().update(boardId, { cards: after.cards });
  // The card lands at once; its issue follows in the board's GitHub queue, whose failure is the user's toast.
  if (to && from?.id !== to.id) void moveCardWithGithub(boardId, cardId, to.id, undefined, folder).catch(() => undefined);
  const record = nodesStore.getState().nodes[actorId];
  const actor = nodeNameOf(record) || messages(editMessages).someone;
  const column = (to ?? from)?.title ?? "";
  missionCardChanged(boardId, { actorId, actor, cardId, card: before.title, verb: "moved", column, before: board });
  if (!record) return;
  const change: CardChange = { boardId, before, after: after.cards[cardId], from, index: from ? from.cardIds.indexOf(cardId) : 0, to: to ?? from };
  agentChanged({
    agentId: actorId,
    workspaceId: record.workspaceId,
    nodeId: boardId,
    text: text(actor, before.title, column),
    undo: () => {
      const undid = undoChange(change, folder);
      if (undid.touched) missionCardUndone(boardId, { actorId, actor, card: before.title, cardId });
      return undid.outcome;
    },
  });
}

/**
 * The sub-agent `childId` (`name`), just opened by `parentId`, takes the card it carries: its name on the card, the card
 * in the board's in-progress column. What the spawner's answer adds. Never throws: the sub-agent is open whatever happens.
 */
export function takeCard(parentId: string, childId: string, name: string, carried: CarriedCard & { title: string }): string {
  try {
    const board = boardNow(carried.board);
    const card = board?.cards[carried.card];
    if (!board || !card) return m().gone(carried.title);
    const to = inProgressColumn(board);
    changeCard(parentId, carried.board, board, setCardAgent(board, card.id, name), card.id, to, (actor, title, column) => messages(editMessages).change.cardTaken(actor, title, name, column));
    return to ? m().taken(card.title, to.title) : m().takenStays(card.title, columnOf(board, card.id)?.title ?? "");
  } catch (error) {
    console.warn(`card of ${name} (${childId}) not taken`, error);
    return "";
  }
}

/** A summary as a card's notes take it: one line, cut. */
function short(summary: string): string {
  const line = oneLine(summary);
  return line.length > MAX_REPORT_NOTE ? `${cutWhole(line, MAX_REPORT_NOTE - 1)}…` : line;
}

/**
 * `report` of an agent that carries a card, still its (the card bears its name): the card goes to Done on "done", its
 * chip's alert cleared, and to Blocked on "blocked" or "failed", its chip on alert; the summary is added to its notes.
 * "done" lets the card go: new work given to the agent later moves it no more. What its parent's report line adds, ""
 * when it carries no card. Never throws.
 */
export function carriedCardReported(nodeId: string, status: ReportStatus, summary: string): string {
  try {
    const record = nodesStore.getState().nodes[nodeId];
    const carried = terminalOf(record)?.forCard;
    if (!record || !carried) return "";
    const board = boardNow(carried.board);
    const card = board?.cards[carried.card];
    const name = nodeNameOf(record);
    if (!board || !card || !card.agent || !sameName(card.agent, name)) return "";
    const done = status === "termine";
    const to = done ? namedDoneColumn(board) : blockedColumn(board);
    const chip = done ? setCardAgent(board, card.id, card.agent) : flagCard(board, card.id, status === "bloque" ? "blocked" : "failed");
    const entry = m().notes(name, outReport(status), short(summary));
    const after = updateCard(chip, card.id, { notes: card.notes.trim() ? `${card.notes.trimEnd()}\n\n${entry}` : entry });
    changeCard(nodeId, carried.board, board, after, card.id, to, messages(editMessages).change.cardReported);
    if (done) nodesStore.getState().update(nodeId, { forCard: undefined });
    return to ? m().moved(card.title, to.title) : m().stays(card.title, columnOf(board, card.id)?.title ?? "", done ? "Done" : "Blocked");
  } catch (error) {
    console.warn(`card of ${nodeId} did not follow its report`, error);
    return "";
  }
}
