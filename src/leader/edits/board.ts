/**
 * A browser's changes to a board and to a quick note, made on the record as it stands now: a card's change touches that card
 * alone, so that two people on one board keep both their work. What it replaces is named with it, and a change over
 * somebody else's words is refused. A mission's columns stay where the mission finds them, as for an agent's change.
 */
import type { UndoOutcome } from "@/agents/agentChanges";
import { missionFleetOn } from "@/agents/boardLinks";
import { removeNodes } from "@/agents/nodeRemoval";
import { nodesTopic, type Topic } from "@/follower/doc";
import type { CardWords, EditArgs } from "@/follower/editWire";
import { addCard, addColumn, moveColumn, removeColumn, renameColumn, updateCard } from "@/kanban/board";
import { createIssueForCard, moveCardWithGithub } from "@/kanban/github";
import { missionColumnsMoved } from "@/kanban/missionLink";
import { removeCardUndoable, removeColumnUndoable } from "@/kanban/undoable";
import { addNote, noteText as textOf } from "@/nodes/note/notes";
import { MAX_NOTE_TEXT, type KanbanCard, type KanbanPayload } from "@/nodes/types";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { projectIdOf } from "@/store/places";
import { Refused } from "../acts/run";
import { editMessages as t } from "./messages";
import type { Done, Editing } from "./run";
import { tellGone, tellOver, type Part } from "./tell";

function topicOf(nodeId: string): Topic | null {
  const projectId = projectIdOf(nodesStore.getState().nodes[nodeId]?.workspaceId);
  return projectId ? nodesTopic(projectId) : null;
}

/** A record that stands: a closed one is an undo's alone. */
const standing = (nodeId: string) => {
  const { nodes, isClosed } = nodesStore.getState();
  return isClosed(nodeId) ? undefined : nodes[nodeId];
};

function boardOf(nodeId: string): KanbanPayload {
  const record = standing(nodeId);
  if (record?.kind !== "kanban") throw new Refused(t.boardGone);
  return record.payload;
}
function cardOf(board: KanbanPayload, cardId: string): KanbanCard {
  const card = board.cards[cardId];
  if (!card) throw new Refused(t.cardGone);
  return card;
}
function columnIn(board: KanbanPayload, columnId: string) {
  const column = board.columns.find((one) => one.id === columnId);
  if (!column) throw new Refused(t.columnGone);
  return column;
}

/** The most a browser fills a board to, its columns and cards as they are saved: hundreds of long cards, and still saved at once. */
export const BOARD_MOST = 2_000_000;
const weighs = ({ columns, cards }: KanbanPayload) => JSON.stringify([columns, cards]).length;

/** Refuses words that make a full board fuller; those that make it lighter are taken, or it could never be mended. */
function keepRoom(before: KanbanPayload, after: KanbanPayload) {
  const now = weighs(after);
  if (now > BOARD_MOST && now > weighs(before)) throw new Refused(t.boardFull);
}

function noteOf(text: string): string {
  if (text.length > MAX_NOTE_TEXT) throw new Refused(t.noteLong);
  return text;
}

function save(nodeId: string, next: KanbanPayload): Done {
  nodesStore.getState().update(nodeId, { columns: next.columns, cards: next.cards });
  return { topic: topicOf(nodeId) };
}

/** Refuses a change after which a running mission would find one of its columns elsewhere. */
function keepMission(nodeId: string, before: KanbanPayload, after: KanbanPayload) {
  const fleetId = missionFleetOn(nodeId);
  if (fleetId && missionColumnsMoved(before, after, fleetId)) throw new Refused(t.mission);
}

/** An Undo's end, for the notice on the PC. */
const outcome = (back: boolean): UndoOutcome => (back ? { done: true } : { done: false, why: t.notUndone });

const wordsOf = ({ title, notes, priority, due }: KanbanCard): CardWords => ({ title, notes, priority, due: due ?? null });

export function cardAdd({ nodeId, cardId, columnId, words }: EditArgs["cardAdd"]): Done {
  const board = boardOf(nodeId);
  columnIn(board, columnId);
  if (board.cards[cardId]) throw new Refused(t.differs);
  const next = addCard(board, columnId, { title: words.title, notes: words.notes, priority: words.priority, ...(words.due ? { due: words.due } : {}) }, () => cardId);
  keepRoom(board, next);
  return save(nodeId, next);
}

/** A card's own words: what a browser replaces of them can be put back. */
const TEXTS = ["title", "notes"] as const;

function putBackCard(nodeId: string, cardId: string, parts: ReadonlyMap<string, Part<string>>): number {
  const record = standing(nodeId);
  const card = record?.kind === "kanban" ? record.payload.cards[cardId] : undefined;
  if (record?.kind !== "kanban" || !card) return parts.size;
  const back = Object.fromEntries(TEXTS.flatMap((field) => {
    const part = parts.get(field);
    return part && part.before !== null && card[field] === part.after ? [[field, part.before]] : [];
  }));
  const count = Object.keys(back).length;
  if (count > 0) save(nodeId, updateCard(record.payload, cardId, back));
  return parts.size - count;
}

export function cardEdit({ nodeId, cardId, set, was }: EditArgs["cardEdit"], { browser }: Editing): Done {
  const board = boardOf(nodeId);
  const now = wordsOf(cardOf(board, cardId));
  for (const field of Object.keys(set) as (keyof CardWords)[]) if (now[field] !== was[field] && now[field] !== set[field]) throw new Refused(t.differs);
  const { due, ...rest } = set;
  const next = updateCard(board, cardId, { ...rest, ...("due" in set ? { due: due ?? undefined } : {}) });
  keepRoom(board, next);
  const saved = save(nodeId, next);
  // As the board holds them now: words it had none of were nobody's.
  const after = boardOf(nodeId).cards[cardId];
  const { workspaceId } = nodesStore.getState().nodes[nodeId];
  tellOver(browser, {
    thing: `card:${nodeId}:${cardId}`,
    parts: new Map(TEXTS.flatMap((field) => (field in set ? [[field, { before: now[field] || null, after: after[field] }] as const] : []))),
    deed: (parts) => ({ workspaceId, nodeId, what: parts.get("title")?.before || after.title, did: t.told.cardText }),
    putBack: (parts) => putBackCard(nodeId, cardId, parts),
  });
  return saved;
}

export function cardMove({ nodeId, cardId, columnId, before }: EditArgs["cardMove"], { late }: Editing): Done {
  const board = boardOf(nodeId);
  cardOf(board, cardId);
  const others = columnIn(board, columnId).cardIds.filter((id) => id !== cardId);
  const at = before === null ? -1 : others.indexOf(before);
  // On GitHub its issue follows, as for a move on the PC: the card stands where it was put meanwhile, whatever comes of it.
  void moveCardWithGithub(nodeId, cardId, columnId, at < 0 ? undefined : at, undefined, () => late(t.notOnGithub));
  return { topic: topicOf(nodeId) };
}

export function cardGone({ nodeId, cardId, was }: EditArgs["cardGone"], { browser, undo }: Editing): Done {
  const card = cardOf(boardOf(nodeId), cardId);
  if (card.title !== was.title || card.notes !== was.notes) throw new Refused(t.differs);
  const removed = removeCardUndoable(nodeId, cardId);
  if (!removed) throw new Refused(t.cardGone);
  const back = () => removed.restore() === "back";
  undo(back);
  tellGone(browser, { workspaceId: nodesStore.getState().nodes[nodeId].workspaceId, nodeId, what: card.title, did: t.told.card, undo: () => outcome(back()) });
  return { topic: topicOf(nodeId) };
}

export async function cardIssue({ nodeId, cardId }: EditArgs["cardIssue"]): Promise<Done> {
  const board = boardOf(nodeId);
  if (cardOf(board, cardId).github || !board.github) throw new Refused(t.noRepo);
  if (!(await createIssueForCard(nodeId, cardId))) throw new Refused(t.notOnGithub);
  return { topic: topicOf(nodeId) };
}

export function columnAdd({ nodeId, columnId, title }: EditArgs["columnAdd"]): Done {
  const board = boardOf(nodeId);
  if (board.columns.some((one) => one.id === columnId)) throw new Refused(t.differs);
  const next = addColumn(board, title.trim(), () => columnId);
  keepRoom(board, next);
  keepMission(nodeId, board, next);
  return save(nodeId, next);
}

export function columnName({ nodeId, columnId, title, was }: EditArgs["columnName"]): Done {
  const board = boardOf(nodeId);
  const { title: now } = columnIn(board, columnId);
  if (now !== was && now !== title.trim()) throw new Refused(t.differs);
  const next = renameColumn(board, columnId, title.trim());
  keepRoom(board, next);
  keepMission(nodeId, board, next);
  return save(nodeId, next);
}

export function columnMove({ nodeId, columnId, before }: EditArgs["columnMove"]): Done {
  const board = boardOf(nodeId);
  columnIn(board, columnId);
  const at = board.columns.filter((one) => one.id !== columnId).findIndex((one) => one.id === before);
  const next = moveColumn(board, columnId, at < 0 ? board.columns.length : at);
  keepMission(nodeId, board, next);
  return save(nodeId, next);
}

export function columnGone({ nodeId, columnId, cardIds }: EditArgs["columnGone"], { browser, undo }: Editing): Done {
  const board = boardOf(nodeId);
  const column = columnIn(board, columnId);
  if (board.columns.length === 1) throw new Refused(t.lastColumn);
  // A card the person did not see there is not theirs to delete.
  if (column.cardIds.some((id) => !cardIds.includes(id))) throw new Refused(t.columnFuller);
  keepMission(nodeId, board, removeColumn(board, columnId));
  const removed = removeColumnUndoable(nodeId, columnId);
  if (!removed) throw new Refused(t.columnGone);
  undo(() => {
    const restored = removed.restore();
    if (restored === "mission") throw new Refused(t.missionUndo);
    return restored === "back";
  });
  const atThePc = (): UndoOutcome => {
    const restored = removed.restore();
    return restored === "mission" ? { done: false, why: t.missionUndo } : outcome(restored === "back");
  };
  tellGone(browser, { workspaceId: nodesStore.getState().nodes[nodeId].workspaceId, nodeId, what: column.title, did: t.told.column(column.cardIds.length), undo: atThePc });
  return { topic: topicOf(nodeId) };
}

// ---- quick notes ----

export async function note({ hostId, text }: EditArgs["note"]): Promise<Done> {
  const host = standing(hostId);
  const made = host ? await addNote(hostId, { text: noteOf(text), focus: false, undoable: false }) : null;
  if (!host || !made) throw new Refused(t.hostGone);
  return { topic: topicOf(hostId), made };
}

export function noteText({ nodeId, text, was }: EditArgs["noteText"], { browser }: Editing): Done {
  const record = standing(nodeId);
  if (record?.kind !== "note") throw new Refused(t.gone);
  const now = textOf(nodeId);
  const next = noteOf(text);
  if (now !== was && now !== next) throw new Refused(t.differs);
  if (now !== next) {
    nodesStore.getState().update(nodeId, { text: next });
    tellOver(browser, {
      thing: `note:${nodeId}`,
      parts: new Map([["text", { before: now.trim() ? now : null, after: next }]]),
      deed: (parts) => ({
        workspaceId: record.workspaceId,
        nodeId,
        what: nodeNameOf(record) || (parts.get("text")?.before ?? "").trim().split("\n")[0],
        did: parts.get("text")?.after?.trim() ? t.told.noteText : t.told.noteEmptied,
      }),
      putBack: (parts) => {
        const part = parts.get("text");
        if (!part || part.before === null || standing(nodeId)?.kind !== "note" || textOf(nodeId) !== part.after) return parts.size;
        nodesStore.getState().update(nodeId, { text: part.before });
        return 0;
      },
    });
  }
  return { topic: topicOf(nodeId) };
}

export function noteGone({ nodeId, was }: EditArgs["noteGone"], { browser, undo }: Editing): Done {
  const record = standing(nodeId);
  if (record?.kind !== "note") throw new Refused(t.gone);
  if (record.payload.text !== was) throw new Refused(t.differs);
  const topic = topicOf(nodeId);
  const removal = removeNodes(record.workspaceId, [nodeId], { undoable: false });
  if (!removal) throw new Refused(t.gone);
  const back = () => removal.restore() === "back";
  undo(back);
  tellGone(browser, { workspaceId: record.workspaceId, nodeId, what: nodeNameOf(record) || was.trim().split("\n")[0], did: t.told.note, undo: () => outcome(back()) });
  return { topic };
}

/** Takes back what this browser deleted, wherever it was: every document of its project is told by itself. */
export function undo({ edit }: EditArgs["undo"], { takeBack }: Editing): Done {
  if (!takeBack(edit)) throw new Refused(t.notUndone);
  return { topic: null };
}
