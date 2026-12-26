import type { ChatGroup, ListChat } from "@/engine/manage/chat";
import { buildList, type ListView } from "@/engine/manage/list";
import { chatStatus, isSnoozed, type ChatStatus } from "@/engine/manage/status";
import type { AgentId } from "@/ipc/pty";

/** What a chat's card says of it: the agent's name, and the board column of the work it holds. */
export interface ChatCardFacts {
  nodeId: string;
  name: string;
  /** What it is on: the step under way, else its task as its card's title says it (where that is more than its name). */
  doing?: string;
  column?: string;
  /** Its agent goes on in its terminal view: the chat shows read-only until it is back (`@/engine/continueAsTerminal`). */
  terminal?: true;
  /** An agent that runs in a terminal, not a chat (`./terminalRows.ts`): its CLI. */
  agent?: AgentId;
  /** The thread of the agent that spawned it (spawn_agent), when that one has a card too. */
  parent?: string;
}

export interface ListedRow {
  chat: ListChat;
  card?: ChatCardFacts;
  status: ChatStatus;
  unread: boolean;
  /** Since when it stands as it does (ISO); for a snoozed one, when it wakes. */
  at: string | null;
  /** A sub-agent drawn under its parent's row, in their group: how many parents above it. */
  depth?: number;
}

export type SectionId = "pinned" | "needs" | "active" | "snoozed" | "settled";

/** Rows drawn together: those of one group in its frame, or one or more outside any. */
export interface ListedBlock {
  group: ChatGroup | null;
  rows: ListedRow[];
}

export interface ListedSection {
  id: SectionId;
  blocks: ListedBlock[];
  count: number;
}

export interface ChatSections {
  /** Those with a chat in them, in the order they are drawn. */
  sections: ListedSection[];
  /** Every chat drawn, in the order drawn: what a range of picked chats and the arrow keys walk. */
  order: string[];
  olderSettled: number;
}

/** Since when a chat stands as it does, from the engine's times. */
export function stateSince(chat: ListChat, now: string): string | null {
  if (chat.archivedAt) return chat.archivedAt;
  if (isSnoozed(chat, now)) return chat.snoozedUntil;
  const status = chatStatus(chat);
  if (status === "approval" || status === "question") return chat.request?.createdAt ?? chat.askedAt ?? chat.updatedAt;
  if (status === "working" || status === "waiting") return chat.runStartedAt ?? chat.runRequestedAt ?? chat.updatedAt;
  if (chat.settled) return chat.settledAt;
  return chat.runCompletedAt ?? chat.userWroteAt ?? chat.createdAt;
}

/**
 * A group's rows together, where its first one stands (a chat's group is its card's canvas group,
 * `@/chat/chatGroups`), and in it each sub-agent under its parent.
 */
export function gathered(rows: readonly ListedRow[]): ListedRow[] {
  const members = new Map<string, ListedRow[]>();
  for (const row of rows) if (row.chat.group) members.set(row.chat.group.id, [...(members.get(row.chat.group.id) ?? []), row]);
  return rows.flatMap((row) => {
    const group = row.chat.group && members.get(row.chat.group.id);
    if (!group) return [row];
    if (group[0] !== row) return [];
    return underParents(group);
  });
}

/** Rows in their order, each sub-agent (its card's `parent`) moved under its parent, when its parent is among them. */
function underParents(rows: readonly ListedRow[]): ListedRow[] {
  const ids = new Set(rows.map((row) => row.chat.id));
  const parentOf = (row: ListedRow) => (row.card?.parent && row.card.parent !== row.chat.id && ids.has(row.card.parent) ? row.card.parent : undefined);
  const children = new Map<string, ListedRow[]>();
  for (const row of rows) {
    const parent = parentOf(row);
    if (parent) children.set(parent, [...(children.get(parent) ?? []), row]);
  }
  const out: ListedRow[] = [];
  const seen = new Set<string>();
  const place = (row: ListedRow, depth: number) => {
    if (seen.has(row.chat.id)) return;
    seen.add(row.chat.id);
    out.push(depth > 0 ? { ...row, depth } : row);
    for (const child of children.get(row.chat.id) ?? []) place(child, depth + 1);
  };
  for (const row of rows) if (!parentOf(row)) place(row, 0);
  // A loop of parents (never made, but read from saved cards): its rows keep their places.
  for (const row of rows) place(row, 0);
  return out;
}

/** The rows side by side that are of one group, drawn as one block. */
function blocksOf(rows: readonly ListedRow[]): ListedBlock[] {
  const blocks: ListedBlock[] = [];
  for (const row of gathered(rows)) {
    const { group } = row.chat;
    const last = blocks.at(-1);
    if (last && last.group?.id === group?.id) last.rows.push(row);
    else blocks.push({ group, rows: [row] });
  }
  return blocks;
}

/**
 * The engine's list (`buildList`) as the chat list draws it. What waits for the person, or failed unseen, leaves the
 * active ones for a section of its own, out of its group's frame; a pinned chat keeps its place, its state says it.
 * `fresh`: the chats with a card and no thread in the engine yet (`./freshChats.ts`), first of the active ones.
 */
export function chatSections(chats: readonly ListChat[], view: ListView, cards: Readonly<Record<string, ChatCardFacts>> = {}, fresh: readonly ListChat[] = []): ChatSections {
  const list = buildList(chats, view);
  const row = (chat: ListChat): ListedRow => ({ chat, card: cards[chat.id], status: chatStatus(chat), unread: list.unread.has(chat.id), at: stateSince(chat, view.now) });
  const active = [...fresh, ...list.active].map(row);
  const asks = ({ status, unread }: ListedRow) => status === "approval" || status === "question" || (status === "failed" && unread);
  const drawn: [SectionId, ListedRow[]][] = [
    ["pinned", list.pinned.map(row)],
    ["needs", active.filter(asks)],
    ["active", active.filter((one) => !asks(one))],
    ["snoozed", list.snoozed.map(row)],
    ["settled", list.settled.map(row)],
  ];
  const sections = drawn.flatMap(([id, rows]): ListedSection[] => {
    if (rows.length === 0) return [];
    const count = id === "settled" ? rows.length + list.olderSettled : rows.length;
    return [{ id, count, blocks: id === "needs" ? [{ group: null, rows }] : blocksOf(rows) }];
  });
  const order = sections.flatMap(({ blocks }) => blocks.flatMap(({ rows }) => rows.map(({ chat }) => chat.id)));
  return { sections, order, olderSettled: list.olderSettled };
}
