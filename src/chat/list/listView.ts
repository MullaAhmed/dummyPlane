import type { ChatGroup, ListChat } from "@/engine/manage/chat";
import { buildList, type ListView } from "@/engine/manage/list";
import { chatStatus, isSnoozed, type ChatStatus } from "@/engine/manage/status";

/** What a chat's card says of it: the agent's name, and the board column of the work it holds. */
export interface ChatCardFacts {
  nodeId: string;
  name: string;
  column?: string;
}

export interface ListedRow {
  chat: ListChat;
  card?: ChatCardFacts;
  status: ChatStatus;
  unread: boolean;
  /** Since when it stands as it does (ISO); for a snoozed one, when it wakes. */
  at: string | null;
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

/** The rows side by side that are of one group, drawn as one block. */
function blocksOf(rows: readonly ListedRow[]): ListedBlock[] {
  const blocks: ListedBlock[] = [];
  for (const row of rows) {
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
  return { sections, order: drawn.flatMap(([, rows]) => rows.map(({ chat }) => chat.id)), olderSettled: list.olderSettled };
}
