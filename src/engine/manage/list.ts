/*
 * Code from upstream v0.1.16, packages/client-runtime/src/state/threadListV2.ts and threadTagFilter.ts, rewritten for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import type { ChatGroup, ListChat } from "./chat";
import { createInbox, sortInbox, type Inbox } from "./inbox";
import { sortPinned, sortSettled } from "./order";
import { chatStatus, isSnoozed, isUnread } from "./status";

export interface ListView {
  now: string;
  /** The chat open now: kept in sight in a shortened shelf. */
  openId?: string | null;
  /** Chats with one of these tags are hidden, with what runs under them. */
  hiddenTags?: readonly string[] | null;
  projectId?: string | null;
  settledShown?: number;
  /** What the list remembers of its chats from one reading to the next (`./inbox.ts`): without it, each is read afresh. */
  inbox?: Inbox;
}

export interface ChatList {
  pinned: ListChat[];
  active: ListChat[];
  snoozed: ListChat[];
  settled: ListChat[];
  /** Settled chats not shown yet. */
  olderSettled: number;
  /** Every chat shown, in order: what a range selection and the keyboard walk. */
  order: string[];
  unread: ReadonlySet<string>;
  /** How many wait on the person. */
  waiting: number;
}

export const SETTLED_PAGE = 20;

export function hiddenByTags(chats: readonly ListChat[], hiddenTags: readonly string[] | null): ReadonlySet<string> {
  const hidden = new Set<string>();
  if (!hiddenTags?.length) return hidden;
  const byId = new Map(chats.map((chat) => [chat.id, chat]));
  const isHidden = (chat: ListChat, seen: Set<string>): boolean => {
    // A sub-agent, a side chat or a handed-over task is seen as its parent is. One whose parent is not here stays hidden.
    const parentId = chat.inside ? chat.parentId : chat.delegatedFrom;
    if (parentId === null || seen.has(chat.id)) return chat.tags.some((tag) => hiddenTags.includes(tag));
    const parent = byId.get(parentId);
    return parent ? isHidden(parent, seen.add(chat.id)) : true;
  };
  for (const chat of chats) if (isHidden(chat, new Set())) hidden.add(chat.id);
  return hidden;
}

export function buildList(chats: readonly ListChat[], view: ListView): ChatList {
  const { now } = view;
  const hidden = hiddenByTags(chats, view.hiddenTags ?? null);
  const listed = chats.filter(
    (chat) => !chat.inside && chat.archivedAt === null && chat.deletedAt === null && !hidden.has(chat.id) && (!view.projectId || chat.projectId === view.projectId),
  );
  const snoozed = listed.filter((chat) => isSnoozed(chat, now)).sort((a, b) => Date.parse(a.snoozedUntil ?? "") - Date.parse(b.snoozedUntil ?? ""));
  const asleep = new Set(snoozed);
  const awake = listed.filter((chat) => !asleep.has(chat));
  // A pinned group keeps its other chats beside the pinned one.
  const pinnedGroups = new Set(awake.flatMap((chat) => (chat.pinnedAt !== null && chat.group ? chat.group.id : [])));
  const isPinned = (chat: ListChat) => chat.pinnedAt !== null || (!chat.settled && pinnedGroups.has(chat.group?.id ?? ""));
  const pinned = sortPinned(awake.filter(isPinned));
  const active = sortInbox(
    awake.filter((chat) => !isPinned(chat) && !chat.settled),
    listed,
    view.inbox ?? createInbox(),
  );
  const allSettled = sortSettled(awake.filter((chat) => !isPinned(chat) && chat.settled));
  const settled = allSettled.slice(0, view.settledShown ?? SETTLED_PAGE);
  const open = allSettled.find((chat) => chat.id === view.openId);
  if (open && !settled.includes(open)) settled.push(open);
  return {
    pinned,
    active,
    snoozed,
    settled,
    olderSettled: allSettled.length - settled.length,
    order: [...pinned, ...active, ...snoozed, ...settled].map((chat) => chat.id),
    unread: new Set(listed.filter((chat) => isUnread(chat, now)).map((chat) => chat.id)),
    // A snoozed chat's question was put off: it is not counted.
    waiting: awake.filter((chat) => ["approval", "question"].includes(chatStatus(chat))).length,
  };
}

/** The archive as read once, kept current by the list's news; the last archived first. */
export function archivedList(
  loaded: readonly ListChat[],
  news: { archived: readonly ListChat[]; active: readonly ListChat[] },
  hiddenTags?: readonly string[] | null,
): ListChat[] {
  const rows = new Map(loaded.map((chat) => [chat.id, chat]));
  for (const chat of news.archived) rows.set(chat.id, chat);
  for (const chat of news.active) rows.delete(chat.id);
  const hidden = hiddenByTags([...news.active, ...rows.values()], hiddenTags ?? null);
  return [...rows.values()]
    .filter((chat) => chat.archivedAt !== null && chat.deletedAt === null && !chat.inside && !hidden.has(chat.id))
    .sort((a, b) => Date.parse(b.archivedAt ?? "") - Date.parse(a.archivedAt ?? "") || a.id.localeCompare(b.id));
}

export function tagsOf(chats: readonly ListChat[]): string[] {
  return [...new Set(chats.flatMap((chat) => chat.tags))].sort((a, b) => a.localeCompare(b));
}

export function groupsOf(chats: readonly ListChat[]): ChatGroup[] {
  const groups = new Map(chats.flatMap((chat) => (chat.group ? [[chat.group.id, chat.group] as const] : [])));
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
}
