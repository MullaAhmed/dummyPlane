/*
 * Code from upstream v0.1.16, packages/client-runtime/src/state/threadInbox.ts, threadSort.ts (a group's place) and
 * threadGroups.ts, rewritten for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 *
 * The order of the active chats, the same in the app's own list as in the Chat view's page (t3/listPlace.test.ts holds
 * the two together): the groups first, each at its first chat's place, then the others; the chat last written to, or last
 * come back, on top; one at work keeps its place.
 */
import type { ListChat } from "./chat";
import { byAge, compare, keyAt, time } from "./order";
import { chatStatus } from "./status";
import { chatPlaces } from "./workPlace";

/** What an open list remembers of its chats: the engine keeps only the times of the last run. */
export interface Inbox {
  /** The moment a chat is placed by. */
  placeOf: (chat: ListChat) => number;
  /** When a group's first chat had last come back as the group formed: its later runs do not move the group. */
  originOf: (chat: ListChat, formedAt: number) => number;
}

/** At work: a run is under way, or its own background work holds it. One that asks the person something is not. */
export const isAtWork = (chat: ListChat) => ["working", "waiting"].includes(chatStatus(chat));

/** One for as long as the app runs, or a chat at work would lose its place each time the list is opened. */
export function createInbox(clock: () => number = Date.now): Inbox {
  const place = chatPlaces();
  const seen = new Map<string, { working: boolean; ended: string | null; moved: string | null; back: number }>();
  const origins = new Map<string, number>();
  return {
    placeOf: (chat) => {
      const working = isAtWork(chat);
      const before = seen.get(chat.id);
      // A place given by hand since ends what was seen before it.
      const known = before?.moved === chat.activeOrderAt ? before : undefined;
      let back = known?.back ?? 0;
      // It came back while the list was watched: its turn ended, or it asks the person something, which ends no run.
      if (known?.working && !working) back = chat.runCompletedAt !== known.ended ? time(chat.runCompletedAt) : time(chat.request?.createdAt ?? chat.askedAt) || clock();
      seen.set(chat.id, { working, ended: chat.runCompletedAt, moved: chat.activeOrderAt, back });
      const last = Math.max(madeAt(chat), time(chat.runRequestedAt), time(chat.runCompletedAt), back);
      return place({ id: chat.id, createdAt: chat.createdAt, unsettledAt: chat.unsettledAt, activeOrderAt: chat.activeOrderAt, latestRun: { requestedAt: chat.runRequestedAt }, latestUserAuthoredMessageAt: chat.userWroteAt }, working, last);
    },
    originOf: (chat, formedAt) => {
      const runs = [time(chat.runRequestedAt), time(chat.runCompletedAt)];
      const key = `${chat.id}:${formedAt}`;
      // A run since hides the return before it: the one seen then, else the moment the group formed.
      if (runs.some((at) => at > formedAt)) return origins.get(key) ?? formedAt;
      const last = Math.max(...runs);
      if (formedAt !== Number.POSITIVE_INFINITY) origins.set(key, last);
      return last;
    },
  };
}

const madeAt = (chat: ListChat) => Math.max(time(chat.createdAt), time(chat.unsettledAt));

/** The place the person gave a chat by hand, unless it was written to or came back since. */
function handKey(chat: ListChat, since: number): string | null {
  const placed = time(chat.activeOrderAt);
  if (chat.activeOrderKey === null || placed === 0 || since > placed) return null;
  // A hand-given key above the first row can sort far into the future; a later return must still beat it.
  const top = keyAt(placed + 60_000);
  return chat.activeOrderKey < top ? top : chat.activeOrderKey;
}

/**
 * The keys of the chats in a group: its first chat's place, and under it, in the order they were made, those nobody
 * placed. `among`: the group's chats in the other sections too, so that one that settles does not move the rest.
 */
function groupKeys(chats: readonly ListChat[], among: readonly ListChat[], inbox: Inbox): Map<string, string> {
  const keys = new Map<string, string>();
  const groups = new Map<string, Map<string, ListChat>>();
  for (const chat of [...among, ...chats]) {
    if (!chat.group || chat.archivedAt !== null) continue;
    if (!groups.has(chat.group.id)) groups.set(chat.group.id, new Map());
    groups.get(chat.group.id)!.set(chat.id, chat);
  }
  const listed = new Set(chats.map((chat) => chat.id));
  for (const group of groups.values()) {
    const members = [...group.values()].sort(byAge);
    if (!members.some((chat) => listed.has(chat.id))) continue;
    const [first] = members;
    const formedAt = members.length > 1 ? time(members[1].createdAt) : Number.POSITIVE_INFINITY;
    const firstAt = Math.max(madeAt(first), inbox.originOf(first, formedAt));
    const byHand = (chat: ListChat) => handKey(chat, chat === first ? firstAt : madeAt(chat));
    const placed = members.flatMap((chat) => {
      const key = byHand(chat);
      return key === null ? [] : [{ chat, key, at: time(chat.activeOrderAt) }];
    });
    const firstKey = byHand(first) ?? keyAt(firstAt);
    let floor = placed.some((row) => row.chat === first) ? placed.reduce((least, row) => (row.key < least ? row.key : least), firstKey) : firstKey;
    for (const chat of members) {
      let key = chat === first ? firstKey : byHand(chat);
      if (key === null) {
        const above = placed.filter((row) => row.at < time(chat.createdAt)).reduce((most, row) => (row.key > most ? row.key : most), floor);
        // "n" sorts right under it, with room on both sides for one dropped there later.
        key = floor = `${above}n`;
      }
      if (listed.has(chat.id)) keys.set(chat.id, key);
    }
  }
  return keys;
}

/** The active chats in the inbox order. `among`: every chat of the list, whatever its section. */
export function sortInbox(chats: readonly ListChat[], among: readonly ListChat[], inbox: Inbox): ListChat[] {
  const grouped = groupKeys(chats, among, inbox);
  const keys = new Map(
    chats.map((chat) => {
      const place = inbox.placeOf(chat);
      return [chat.id, grouped.get(chat.id) ?? handKey(chat, place) ?? keyAt(place)];
    }),
  );
  const sorted = [...chats].sort((a, b) => compare(keys.get(a.id)!, keys.get(b.id)!) || a.id.localeCompare(b.id));
  const groups = new Map<string, ListChat[]>();
  for (const chat of sorted) if (chat.group) groups.set(chat.group.id, [...(groups.get(chat.group.id) ?? []), chat]);
  return [...[...groups.values()].flat(), ...sorted.filter((chat) => !chat.group)];
}
