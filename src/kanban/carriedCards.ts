import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ChangeLine } from "@/agents/changeLine";
import { agentChanged, type UndoOutcome } from "@/agents/agentChanges";
import { groupMatesOf, linkableAgent, linkedAgentsOf } from "@/agents/agentLinks";
import { missionFleetOn, wiredBoardsOf } from "@/agents/boardLinks";
import { isClosedNode } from "@/agents/closedNode";
import { sceneAccess } from "@/agents/sceneAccess";
import { atWork } from "@/agents/spawnFamily";
import { withBoardLink } from "@/agents/wires";
import { canvasStore } from "@/canvas/canvasStore";
import { messages } from "@/i18n";
import { cutWhole } from "@/lib/cut";
import { editMessages } from "@/mcp/editMessages";
import { agentMessages } from "@/mcp/messages";
import { outReport } from "@/mcp/protocol";
import { missionCardChanged, missionCardUndone, taskOfCard } from "@/mission/boardEdits";
import { oneLine, sameName, type ReportStatus } from "@/mission/mission";
import { missionOf } from "@/mission/store";
import type { CarriedCard, KanbanCard, KanbanColumn, KanbanPayload, TerminalReportStatus } from "@/nodes/types";
import { isManagerNode, nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { columnOf, updateCard } from "./board";
import { workCards } from "./carried";
import { moveCardWithGithub } from "./github";
import { namedDoneColumn } from "./githubSync";
import { blockedColumn, flagCard, inProgressColumn, setCardAgent } from "./missionLink";
import { boardWritten } from "./unwritten";

/**
 * The cards an agent carries: the board is the source of truth, so a card follows the work by itself, and an agent that
 * forgets the board leaves it true all the same. A card is carried from the moment its work is handed over, by any of:
 * - spawn_agent's `card`, or message_agent's `card` to an agent already running (it may then carry several);
 * - the name of a linked agent at work put on a card in progress (update_board_card's `agent`, then or before the move).
 * The agent's name goes on the card, which goes to the board's in-progress column, the agent wired to the board. Its
 * report moves every card it carries to Done ("done") or Blocked ("blocked", "failed"), the summary added to the notes,
 * and says which. New work its parent gives it afterwards brings the card back in progress (`reopenCards`).
 * A card an agent puts in progress that no agent carries is *held* by the one that put it there: nothing but that agent
 * knows when it is finished, so the card shows since when it heard nothing and the agent is reminded (`./boardWatch`).
 *
 * No column is made: a board without one leaves the card where it stands, and the tool's answer says so. One agent at
 * work per card. Each move is told to the user once, with an Undo (`@/agents/agentChanges`), and to a running mission's
 * Manager (`@/mission/boardEdits`), as an agent's own move_board_card is; but what nobody asked for by name (a card
 * brought back, a card held) is never done on a board a running mission's Manager runs.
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

const cardsOf = (nodeId: string): CarriedCard[] => terminalOf(nodesStore.getState().nodes[nodeId])?.forCards ?? [];
const setCards = (nodeId: string, cards: CarriedCard[]) => nodesStore.getState().update(nodeId, { forCards: cards.length > 0 ? cards : undefined });
const same = (a: CarriedCard, b: CarriedCard) => a.board === b.board && a.card === b.card;

/** `nodeId` carries the card from now on, its latest work; whoever else carried it does no more: one agent per card. */
function carry(nodeId: string, { board, card }: CarriedCard) {
  const carried = { board, card };
  for (const id of Object.keys(nodesStore.getState().nodes)) {
    if (id !== nodeId && cardsOf(id).some((one) => same(one, carried))) setCards(id, cardsOf(id).filter((one) => !same(one, carried)));
  }
  setCards(nodeId, [...cardsOf(nodeId).filter((one) => !same(one, carried)), carried]);
}

/** The cards `nodeId` carries, settled or not, that are still on their board and still bear its name: the user, or a later hand-over, may have given one on. */
function stillIts(nodeId: string, cards: readonly CarriedCard[]): { carried: CarriedCard; board: KanbanPayload; card: KanbanCard }[] {
  const name = nodeNameOf(nodesStore.getState().nodes[nodeId]);
  return cards.flatMap((carried) => {
    const board = boardNow(carried.board);
    const card = board?.cards[carried.card];
    return board && card?.agent && sameName(card.agent, name) ? [{ carried, board, card }] : [];
  });
}

/** An agent on a card: its node and its name. */
export interface OnCard {
  id: string;
  name: string;
}

/** The agents that carry the board's cards, at work or not, and whose name the card still bears, by card: one pass over the nodes. */
export function carriersOn(boardId: string): ReadonlyMap<string, OnCard> {
  const found = new Map<string, OnCard>();
  const { nodes } = nodesStore.getState();
  const cards = boardNow(boardId)?.cards ?? {};
  for (const id in nodes) {
    for (const { board, card, settled } of terminalOf(nodes[id])?.forCards ?? []) {
      const agent = board === boardId && !settled ? cards[card]?.agent : undefined;
      const name = agent ? nodeNameOf(nodes[id]) : "";
      if (agent && !found.has(card) && sameName(agent, name)) found.set(card, { id, name });
    }
  }
  return found;
}

/** The agent that carries the card (`carriersOn`). Read before a delete: a deleted card bears no name. */
export const carrierOf = (boardId: string, cardId: string): OnCard | undefined => carriersOn(boardId).get(cardId);

/** The agent at work that carries the card (`carrierOf`). */
export function cardCarrier(boardId: string, cardId: string): OnCard | undefined {
  const carrier = carrierOf(boardId, cardId);
  return carrier && atWork(carrier.id) ? carrier : undefined;
}

/** The agent on the card's task in the mission `fleetId` runs, unless it handed it on or left it; `done`: it reported it done. */
export function missionHolder(fleetId: string, cardId: string): (OnCard & { done: boolean }) | undefined {
  const holder = taskOfCard(fleetId, cardId)?.holder;
  const member = holder ? missionOf(nodesStore.getState().nodes[fleetId])?.members.find((one) => one.name === holder && !one.handedTo && !one.abandoned) : undefined;
  return member && holder ? { id: member.nodeId, name: holder, done: member.report?.status === "termine" } : undefined;
}

/** Who holds the card: the agent that carries it (`cardCarrier`), or the agent at work on its task in a running mission. */
function holderOf(boardId: string, cardId: string): OnCard | undefined {
  const fleetId = missionFleetOn(boardId);
  const member = fleetId ? missionHolder(fleetId, cardId) : undefined;
  return cardCarrier(boardId, cardId) ?? (member && atWork(member.id) ? member : undefined);
}

/**
 * The `card` of spawn_agent, or of a message_agent to `targetId`: the card on a board wired to the caller, by id, else by
 * a title only one card has; the refusal's text when it names none, several, or a card another agent at work holds (the
 * target itself may: more work on the card it carries). Undefined when none is given.
 */
export function cardToCarry(callerId: string, raw: unknown, targetId?: string): (CarriedCard & { title: string }) | string | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const t = messages(agentMessages);
  if (typeof raw !== "string") return t.boards.cardUnknown(String(raw));
  const wanted = raw.trim();
  if (!wanted) return undefined;
  const boards = wiredBoardsOf(callerId);
  if (boards === null) return t.links.noCanvas;
  if (boards.length === 0) return t.boards.none;
  const byId = boards.find(({ board }) => board.cards[wanted]);
  const matches = byId
    ? [{ boardId: byId.nodeId, card: byId.board.cards[wanted] }]
    : boards.flatMap(({ nodeId, board }) => Object.values(board.cards).filter((card) => sameName(card.title, wanted)).map((card) => ({ boardId: nodeId, card })));
  if (matches.length > 1) return t.boards.cardAmbiguous(wanted, matches.map((match) => match.card.id).join(", "));
  const [found] = matches;
  if (!found) return t.boards.cardUnknown(wanted);
  if (targetId !== undefined && (!linkableAgent(targetId) || isManagerNode(targetId))) return m().notCarrier(nodeNameOf(nodesStore.getState().nodes[targetId]));
  const holder = holderOf(found.boardId, found.card.id);
  // Its own card: a chunk of the work goes down without it, or the chunk's report would move the card for the whole.
  if (holder && holder.id !== targetId) return holder.id === callerId ? m().yours(found.card.title) : m().held(found.card.title, holder.name);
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
  if (!card) return { outcome: { done: false, why: u.cardGone }, touched: false };
  if (!sameCard(card, change.after)) return { outcome: { done: false, why: u.cardChanged }, touched: false };
  if (change.to && columnOf(now, card.id)?.id !== change.to.id) return { outcome: { done: false, why: u.cardMovedSince }, touched: false };
  const { from, to } = change;
  const restore = () => nodesStore.getState().update(change.boardId, { cards: { ...boardNow(change.boardId)!.cards, [card.id]: change.before } });
  restore();
  if (!from || !to || from.id === to.id) return { outcome: { done: true }, touched: true };
  if (!now.columns.some((c) => c.id === from.id)) return { outcome: { done: false, why: u.columnGone }, touched: true };
  void moveCardWithGithub(change.boardId, card.id, from.id, change.index, folder).catch(() => undefined);
  // Back in the column it was held in: the move itself lets a card go (`moveCard`).
  if (change.before.held) restore();
  return { outcome: { done: true }, touched: true };
}

/**
 * Writes the card's new fields, moves it to `to` (its GitHub issue following), and tells the change: to a running
 * mission's Manager, and to the user once with an Undo, as `actorId`'s.
 */
function changeCard(actorId: string, boardId: string, board: KanbanPayload, after: KanbanPayload, cardId: string, to: KanbanColumn | undefined, text: (actor: string, card: string, column: string) => ChangeLine): CardChange {
  const before = board.cards[cardId];
  const from = columnOf(board, cardId);
  const folder = folderOf(actorId);
  boardWritten(actorId);
  nodesStore.getState().update(boardId, { cards: after.cards });
  // The card lands at once; its issue follows in the board's GitHub queue, whose failure is the user's toast.
  if (to && from?.id !== to.id) void moveCardWithGithub(boardId, cardId, to.id, undefined, folder).catch(() => undefined);
  const record = nodesStore.getState().nodes[actorId];
  const actor = nodeNameOf(record) || messages(editMessages).someone;
  const column = (to ?? from)?.title ?? "";
  missionCardChanged(boardId, { actorId, actor, cardId, card: before.title, verb: "moved", column, before: board });
  const change: CardChange = { boardId, before, after: after.cards[cardId], from, index: from ? from.cardIds.indexOf(cardId) : 0, to: to ?? from };
  if (!record) return change;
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
  return change;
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
    carry(childId, carried);
    const to = inProgressColumn(board);
    changeCard(parentId, carried.board, board, setCardAgent(board, card.id, name), card.id, to, (actor, title, column) => messages(editMessages).change.cardTaken(actor, title, name, column));
    return to ? m().taken(card.title, to.title) : m().takenStays(card.title, columnOf(board, card.id)?.title ?? "");
  } catch (error) {
    console.warn(`card of ${name} (${childId}) not taken`, error);
    return "";
  }
}

/** What handing work over did to the cards: what the tool's answer adds, and how to take it back when the work never reached the agent. */
export interface HandedCards {
  note: string;
  takeBack: () => void;
}

const nothing = (note = ""): HandedCards => ({ note, takeBack: () => undefined });

/** Takes back what a hand-over did: who carried what, and each card as it was, unless it changed since. */
function takingBack(callerId: string, before: ReadonlyMap<string, CarriedCard[]>, changes: readonly CardChange[]): () => void {
  return () => {
    for (const [id, cards] of before) if (terminalOf(nodesStore.getState().nodes[id])) setCards(id, cards);
    for (const change of changes) undoChange(change, folderOf(callerId));
  };
}

/** Who carries the card now, and what `targetId` carries: what a hand-over changes. */
const carriersBefore = (targetId: string, carried: CarriedCard): ReadonlyMap<string, CarriedCard[]> =>
  new Map([targetId, ...Object.keys(nodesStore.getState().nodes).filter((id) => id !== targetId && cardsOf(id).some((one) => same(one, carried)))].map((id) => [id, cardsOf(id)]));

/** The board wired to the agent that carries one of its cards, as a message draws its wire: no undo step of the user's. */
function wireToBoard(agentId: string, boardId: string) {
  const workspaceId = nodesStore.getState().nodes[agentId]?.workspaceId;
  const scene = workspaceId ? sceneAccess(workspaceId) : null;
  if (!scene) return;
  const before = scene.elements();
  const wired = withBoardLink(before, agentId, boardId);
  if (wired.length === before.length) return;
  if (scene.shown) canvasStore.getState().api?.updateScene({ elements: wired, captureUpdate: CaptureUpdateAction.NEVER });
  else scene.write(wired);
}

/**
 * message_agent's `card` (checked by `cardToCarry`): the work just sent to `targetId` is that card's. It carries it from
 * now on, beside those it carries already: its name on the card, the card in progress, the board wired to it.
 */
export function handCard(callerId: string, targetId: string, carried: CarriedCard & { title: string }): HandedCards {
  const board = boardNow(carried.board);
  const card = board?.cards[carried.card];
  if (!board || !card) return nothing(m().gone(carried.title));
  const name = nodeNameOf(nodesStore.getState().nodes[targetId]);
  const before = carriersBefore(targetId, carried);
  carry(targetId, carried);
  wireToBoard(targetId, carried.board);
  const to = inProgressColumn(board);
  const from = columnOf(board, card.id);
  const after = setCardAgent(board, card.id, name);
  // Already its own, in progress: nothing to write, nothing to tell.
  if (sameCard(after.cards[card.id], card) && (!to || to.id === from?.id)) return { note: m().already(card.title), takeBack: takingBack(callerId, before, []) };
  const change = changeCard(callerId, carried.board, board, after, card.id, to, (actor, title, column) => messages(editMessages).change.cardTaken(actor, title, name, column));
  return { note: to ? m().taken(card.title, to.title) : m().takenStays(card.title, from?.title ?? ""), takeBack: takingBack(callerId, before, [change]) };
}

const quoted = (titles: readonly string[]) => titles.map((title) => `"${title}"`).join(titles.length > 2 ? ", " : " and ");

/**
 * New work that its parent `callerId` gives `targetId`, which had reported (`status`), with no `card`: the card that
 * report moved comes back in progress, its alert cleared.
 * - After "done", only for work given as such (`titled`: message_agent's title), and only when it settled one card: a
 *   word of thanks is no new work, and of several cards only the caller knows which one this is.
 * - After "blocked" or "failed", every card it still carries: the answer unblocks them all.
 * Only from where the report put it: a card moved elsewhere since stays there. Not on a running mission's board.
 */
export function reopenCards(callerId: string, targetId: string, status: TerminalReportStatus, titled: boolean): HandedCards {
  const done = status === "done";
  const its = stillIts(targetId, cardsOf(targetId)).filter(({ carried, card }) => !missionFleetOn(carried.board) && (done ? carried.settled === true : !carried.settled && card.agentStatus !== undefined));
  if (its.length === 0) return nothing();
  const titles = its.map(({ card }) => card.title);
  if (done && !titled) return nothing(m().staysDone(quoted(titles), its.length));
  if (done && its.length > 1) return nothing(m().whichCard(quoted(titles), nodeNameOf(nodesStore.getState().nodes[targetId])));
  const name = nodeNameOf(nodesStore.getState().nodes[targetId]);
  const before = new Map([[targetId, cardsOf(targetId)]]);
  const changes: CardChange[] = [];
  const notes = its.map(({ carried }) => {
    // Read again: a card of the same board may just have moved.
    const board = boardNow(carried.board)!;
    const card = board.cards[carried.card];
    const from = columnOf(board, card.id);
    const to = inProgressColumn(board);
    const put = done ? namedDoneColumn(board) : blockedColumn(board);
    if (from && from.id !== put?.id && from.id !== to?.id) return m().staysWhereMoved(card.title, from.title);
    carry(targetId, carried);
    changes.push(changeCard(callerId, carried.board, board, setCardAgent(board, card.id, name), card.id, to, (actor, title, column) => messages(editMessages).change.cardReopened(actor, title, name, column)));
    return to ? m().reopened(card.title, to.title) : m().takenStays(card.title, from?.title ?? "");
  });
  return { note: notes.join(" "), takeBack: takingBack(callerId, before, changes) };
}

/**
 * A message `callerId` sends `targetId` is its work on the cards in progress the caller holds that bear its name: named
 * and moved there before the message, while it rested on a report or slept, they were no agent's at work to carry
 * (`claimCard`). It carries them from now on. Null when there is none. Writes no column and no name.
 */
export function carryNamed(callerId: string, targetId: string): HandedCards | null {
  if (!linkableAgent(targetId) || isManagerNode(targetId)) return null;
  const name = nodeNameOf(nodesStore.getState().nodes[targetId]);
  const named = heldBy(callerId).filter(({ boardId, card }) => card.agent !== undefined && sameName(card.agent, name) && !missionFleetOn(boardId));
  if (named.length === 0) return null;
  const before = new Map([[targetId, cardsOf(targetId)]]);
  const hold = (boardId: string, cardId: string, held: KanbanCard["held"]) => {
    const board = boardNow(boardId);
    if (board) nodesStore.getState().update(boardId, { cards: updateCard(board, cardId, { held }).cards });
  };
  for (const { boardId, card } of named) {
    carry(targetId, { board: boardId, card: card.id });
    hold(boardId, card.id, undefined);
  }
  const back = takingBack(callerId, before, []);
  return {
    note: named.map(({ card }) => m().carriedNow(name, card.title)).join(" "),
    takeBack: () => {
      back();
      for (const { boardId, card } of named) hold(boardId, card.id, card.held);
    },
  };
}

/** The linked agent at work that `name` names for `callerId`, when only one does: names come back once an agent is closed. */
function agentNamed(callerId: string, name: string): string | undefined {
  const known = new Set([...(linkedAgentsOf(callerId) ?? []), ...(groupMatesOf(callerId) ?? [])].filter((agent) => sameName(agent.name, name)).map((agent) => agent.nodeId));
  const found = [...known].filter((id) => linkableAgent(id) && !isManagerNode(id) && atWork(id));
  return found.length === 1 ? found[0] : undefined;
}

/** Whether the card stands in its board's in-progress column. */
export const inProgress = (board: KanbanPayload, cardId: string): boolean => {
  const column = inProgressColumn(board);
  return column !== undefined && columnOf(board, cardId)?.id === column.id;
};

/**
 * `actorId` just changed the card with a board tool: whose the card is, if it stands in progress. The linked agent at
 * work its chip names carries it from now on; else the one that put it there (`put`) holds it, and writing on a card it
 * holds says it is still at it. What the tool's answer adds. Writes no column and no name; nothing on a board a running
 * mission's Manager runs.
 */
export function claimCard(actorId: string, boardId: string, cardId: string, put: boolean): string {
  const board = boardNow(boardId);
  const card = board?.cards[cardId];
  if (!board || !card || missionFleetOn(boardId) || !inProgress(board, cardId)) return "";
  const carrier = carrierOf(boardId, cardId);
  if (carrier && !isClosedNode(carrier.id)) return "";
  const hold = (held: KanbanCard["held"]) => nodesStore.getState().update(boardId, { cards: updateCard(boardNow(boardId)!, cardId, { held }).cards });
  // Its own name on a card its report settled: it goes on with it.
  const own = card.agent && sameName(card.agent, nodeNameOf(nodesStore.getState().nodes[actorId])) && cardsOf(actorId).some((one) => same(one, { board: boardId, card: cardId }));
  const named = own ? actorId : card.agent ? agentNamed(actorId, card.agent) : undefined;
  if (named) {
    carry(named, { board: boardId, card: cardId });
    if (card.held) hold(undefined);
    return m().carriedNow(nodeNameOf(nodesStore.getState().nodes[named]), card.title);
  }
  const mine = card.held?.by === actorId;
  if (!put && !mine) return "";
  hold({ by: actorId, at: Date.now(), ...(mine && card.held?.told ? { told: true } : {}) });
  return put ? m().heldNow : m().heldStill(card.title, columnOf(board, cardId)?.title ?? "");
}

/** The cards in progress that `nodeId` holds, on every board but those a mission runs: the titles, with their boards. */
export function heldBy(nodeId: string): { boardId: string; card: KanbanCard }[] {
  return Object.entries(nodesStore.getState().nodes).flatMap(([boardId, record]) => {
    if (record.kind !== "kanban" || isClosedNode(boardId)) return [];
    return Object.values(record.payload.cards).filter((card) => card.held?.by === nodeId && inProgress(record.payload, card.id)).map((card) => ({ boardId, card }));
  });
}

/** A summary as a card's notes take it: one line, cut. */
function short(summary: string): string {
  const line = oneLine(summary);
  return line.length > MAX_REPORT_NOTE ? `${cutWhole(line, MAX_REPORT_NOTE - 1)}…` : line;
}

/** What a report did to the cards of the agent that made it: what its parent's line adds, and what its own answer does. */
export interface ReportedCards {
  line: string;
  answer: string;
}

/**
 * Whether the card was put back to the board's first column, its to do, by a hand or an Undo, since its work was handed
 * over, which puts it in progress: nobody is on it there, whatever its agent reports. Never on a board with no in-progress
 * column, whose cards stay where they stand at the hand-over.
 */
const putBack = (board: KanbanPayload, cardId: string): boolean => {
  const doing = inProgressColumn(board);
  return doing !== undefined && doing.id !== board.columns[0]?.id && columnOf(board, cardId)?.id === board.columns[0]?.id;
};

/** Whether `nodeId` carries a card whose work is under way: its report has something to move, whoever listens. */
export const carriesCards = (nodeId: string): boolean => stillIts(nodeId, workCards(terminalOf(nodesStore.getState().nodes[nodeId]))).some(({ board, card }) => !putBack(board, card.id));

/**
 * `report` of an agent that carries cards, still its (they bear its name): each goes to Done on "done", its chip's alert
 * cleared, and to Blocked on "blocked" or "failed", its chip on alert; the summary is added to its notes. An agent
 * reports once all it was given is done, so every card it carries follows, and the answer names them for one that is
 * not. One put back to the to-do column since (`putBack`) stays there. "done" settles them: only new work given as such
 * brings one back (`reopenCards`). Never throws.
 */
export function carriedCardReported(nodeId: string, status: ReportStatus, summary: string): ReportedCards {
  try {
    const its = stillIts(nodeId, workCards(terminalOf(nodesStore.getState().nodes[nodeId]))).filter(({ board, card }) => !putBack(board, card.id));
    const name = nodeNameOf(nodesStore.getState().nodes[nodeId]);
    const done = status === "termine";
    const moved = new Map<string, string[]>();
    const stayed: string[] = [];
    for (const { carried } of its) {
      const board = boardNow(carried.board)!;
      const card = board.cards[carried.card];
      const to = done ? namedDoneColumn(board) : blockedColumn(board);
      const chip = done ? setCardAgent(board, card.id, name) : flagCard(board, card.id, status === "bloque" ? "blocked" : "failed");
      const entry = m().notes(name, outReport(status), short(summary));
      const after = updateCard(chip, card.id, { notes: card.notes.trim() ? `${card.notes.trimEnd()}\n\n${entry}` : entry });
      changeCard(nodeId, carried.board, board, after, card.id, to, messages(editMessages).change.cardReported);
      if (to) moved.set(to.title, [...(moved.get(to.title) ?? []), card.title]);
      else stayed.push(m().stays(card.title, columnOf(board, card.id)?.title ?? "", done ? "Done" : "Blocked"));
    }
    if (done && its.length > 0) setCards(nodeId, its.map(({ carried }) => ({ board: carried.board, card: carried.card, settled: true })));
    const said = [...[...moved].map(([column, titles]) => m().moved(quoted(titles), titles.length, column)), ...stayed];
    const held = heldBy(nodeId).map(({ card }) => card.title);
    return {
      line: said.join(" "),
      answer: [...said.map((text) => text[0].toUpperCase() + text.slice(1)), done && its.length > 1 ? m().notAll : "", held.length > 0 ? m().stillHeld(quoted(held), held.length) : ""].filter(Boolean).join(" "),
    };
  } catch (error) {
    console.warn(`card of ${nodeId} did not follow its report`, error);
    return { line: "", answer: "" };
  }
}

/**
 * The cards an agent that stopped or closed with no report leaves in progress: what a line about it adds, so that
 * whoever hears it moves them or gives them on. "" when it leaves none, or on a board a mission's Manager runs.
 */
export function cardsLeft(nodeId: string): string {
  const left = stillIts(nodeId, workCards(terminalOf(nodesStore.getState().nodes[nodeId]))).filter(({ carried, board, card }) => !missionFleetOn(carried.board) && inProgress(board, card.id));
  return left.length > 0 ? ` ${m().left(quoted(left.map(({ card }) => card.title)), left.length)}` : "";
}
