/*
 * Code from upstream v0.1.16, packages/client-runtime/src/state/threadSort.ts and threadInbox.ts, and the drop rules of
 * apps/web/src/components/Sidebar.logic.ts, rewritten for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import type { Change } from "./change";
import type { ListChat } from "./chat";
import { generateSpreadPinOrderKeys, pinOrderKeyBetween } from "./orderKeys";

export type Shelf = "pinned" | "active" | "settled" | "snoozed";

export interface Step {
  id: string;
  change: Change;
}

const time = (iso: string | null) => (iso === null ? 0 : Date.parse(iso) || 0);
const byId = (a: ListChat, b: ListChat) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byAge = (a: ListChat, b: ListChat) => time(a.createdAt) - time(b.createdAt) || byId(a, b);

const KEY_WIDTH = 10;
const KEY_MAX = 26 ** KEY_WIDTH - 1;

/** The key of a chat nobody placed: the newer the moment, the higher, in a tier above every hand-given key. */
function keyAt(moment: number): string {
  let value = KEY_MAX - Math.min(Math.max(moment, 0), KEY_MAX);
  let digits = "";
  for (let at = 0; at < KEY_WIDTH; at += 1) {
    digits = String.fromCharCode(97 + (value % 26)) + digits;
    value = Math.floor(value / 26);
  }
  // A last "a" would leave no room to place a chat right above.
  return `0${digits}n`;
}

/**
 * The sort key of an active chat. `byReturn`: it goes to the top when it comes back, over a place given by hand before
 * that; else it keeps the place of the day it was made or reopened.
 */
export function activeKey(chat: ListChat, byReturn?: boolean): string {
  const made = Math.max(time(chat.createdAt), time(chat.unsettledAt));
  if (!byReturn) return chat.activeOrderKey ?? keyAt(made);
  const returned = Math.max(made, time(chat.runRequestedAt), time(chat.runCompletedAt));
  const placed = time(chat.activeOrderAt);
  if (chat.activeOrderKey === null || returned > placed) return keyAt(returned);
  // A hand-given key above the first row can sort far into the future; a later return must still beat it.
  const top = keyAt(placed + 60_000);
  return chat.activeOrderKey < top ? top : chat.activeOrderKey;
}

/** A group's chats stand together at the place of its oldest one; inside it, by hand-given keys, else oldest first. */
function grouped(sorted: ListChat[], handKey: (chat: ListChat) => string | null): ListChat[] {
  const groups = new Map<string, ListChat[]>();
  for (const chat of sorted) {
    if (chat.group) groups.set(chat.group.id, [...(groups.get(chat.group.id) ?? []), chat]);
  }
  if (groups.size === 0) return sorted;
  return sorted.flatMap((chat) => {
    const members = chat.group ? groups.get(chat.group.id) : undefined;
    if (!members) return [chat];
    if (chat !== [...members].sort(byAge)[0]) return [];
    return [...members].sort((a, b) => compare(handKey(a) ?? "~", handKey(b) ?? "~") || byAge(a, b));
  });
}

/** By the keys given by hand, then the newest; a group's chats stand together. */
export function sortPinned(chats: readonly ListChat[]): ListChat[] {
  const sorted = [...chats].sort(
    (a, b) => compare(a.pinOrderKey ?? "~", b.pinOrderKey ?? "~") || time(b.createdAt) - time(a.createdAt) || byId(a, b),
  );
  return grouped(sorted, (chat) => chat.pinOrderKey);
}

/** New and reopened chats above the arranged ones; `byReturn`: the one that finished last on top. */
export function sortActive(chats: readonly ListChat[], byReturn?: boolean): ListChat[] {
  const sorted = [...chats].sort((a, b) => compare(activeKey(a, byReturn), activeKey(b, byReturn)) || byId(a, b));
  return grouped(sorted, (chat) => chat.activeOrderKey);
}

function settledTime(chat: ListChat): number {
  const settled = time(chat.settledAt);
  if (settled > 0) return settled;
  const activity = Math.max(time(chat.messagedAt), time(chat.runRequestedAt), time(chat.runStartedAt), time(chat.runCompletedAt));
  return activity || time(chat.updatedAt);
}

export function sortSettled(chats: readonly ListChat[]): ListChat[] {
  return [...chats].sort((a, b) => settledTime(b) - settledTime(a) || byId(a, b));
}

/** The one the person wrote in last, first. */
export function sortByLastMessage(chats: readonly ListChat[]): ListChat[] {
  return [...chats].sort((a, b) => time(b.userWroteAt ?? b.createdAt) - time(a.userWroteAt ?? a.createdAt) || byId(b, a));
}

/** The rows a chat moves with: itself, or its whole group. */
function blocksOf(rows: readonly ListChat[]): ListChat[][] {
  const blocks: ListChat[][] = [];
  for (const chat of rows) {
    const last = blocks[blocks.length - 1];
    if (chat.group && last?.[0].group?.id === chat.group.id) last.push(chat);
    else blocks.push([chat]);
  }
  return blocks;
}

/** `count` keys in a row between two neighbours; null when there is no room. */
function keysBetween(lower: string | null, upper: string | null, count: number): string[] | null {
  const keys: string[] = [];
  let last = lower;
  while (keys.length < count) {
    const key = pinOrderKeyBetween(last, upper);
    if (key === null) return null;
    keys.push(key);
    last = key;
  }
  return keys;
}

/** The changes a drag and drop makes; none when nothing moves. */
export function planDrop(drop: {
  shelves: Readonly<Record<Shelf, readonly ListChat[]>>;
  /** One chat, or a group's members. */
  moved: readonly string[];
  to: Exclude<Shelf, "snoozed">;
  /** Where among the chats of `to` that are not moved. */
  at: number;
  now: Date;
  byReturn?: boolean;
}): Step[] {
  const { shelves, to, byReturn } = drop;
  const all = (Object.keys(shelves) as Shelf[]).flatMap((shelf) => shelves[shelf].map((chat) => ({ chat, shelf })));
  // A group moves as one.
  const groups = new Set(all.filter((row) => drop.moved.includes(row.chat.id)).flatMap((row) => row.chat.group?.id ?? []));
  const lifted = all.filter((row) => drop.moved.includes(row.chat.id) || (row.shelf === to && groups.has(row.chat.group?.id ?? "")));
  if (lifted.length === 0) return [];
  if (to === "settled") return lifted.filter((row) => row.shelf !== "settled").map((row) => ({ id: row.chat.id, change: { type: "settle" } }));

  const ids = new Set(lifted.map((row) => row.chat.id));
  const blocks = blocksOf(shelves[to].filter((chat) => !ids.has(chat.id)));
  // Never into a group: below it instead.
  let index = 0;
  for (let count = 0; index < blocks.length && count < drop.at; index += 1) count += blocks[index].length;
  const chats = lifted.map((row) => row.chat);
  const order = [...blocks.slice(0, index), chats, ...blocks.slice(index)].flat();
  const stayed = lifted.every((row) => row.shelf === to) && order.every((chat, at) => chat.id === shelves[to][at]?.id);
  if (stayed) return [];

  const keyOf = (chat: ListChat) => (to === "pinned" ? chat.pinOrderKey : activeKey(chat, byReturn));
  // What places a block is its oldest chat's key.
  const anchor = (block: ListChat[] | undefined) => (block ? keyOf([...block].sort(byAge)[0]) : null);
  const above = anchor(blocks[index - 1]);
  const below = anchor(blocks[index]);
  // Room is left above the first active row for what comes back later.
  const top = keyAt(drop.now.getTime());
  const lower = to === "active" && index === 0 && (below === null || top < below) ? top : above;
  // A row above with no key cannot be bounded: the whole shelf is then written.
  const keys = index > 0 && above === null ? null : keysBetween(lower, below, chats.length);
  const writes = new Map<string, string>();
  if (keys) chats.forEach((chat, at) => writes.set(chat.id, keys[at]));
  else generateSpreadPinOrderKeys(order.length).forEach((key, at) => writes.set(order[at].id, key));

  const wake: Partial<Record<Shelf, Change>> = { snoozed: { type: "unsnooze" }, settled: { type: "unsettle" }, pinned: { type: "unpin" } };
  return order.flatMap((chat): Step[] => {
    const orderKey = writes.get(chat.id);
    const from = lifted.find((row) => row.chat.id === chat.id)?.shelf ?? to;
    const steps: Change[] = [];
    if (to === "pinned") {
      // A pinned group lists chats not pinned themselves; the engine orders only pinned ones, so those are pinned.
      if (from !== "pinned" || (chat.pinnedAt === null && orderKey)) steps.push({ type: "pin", orderKey });
      else if (orderKey) steps.push({ type: "movePinned", orderKey });
    } else {
      const leave = from === "active" ? undefined : wake[from];
      if (leave) steps.push(leave);
      if (orderKey) steps.push({ type: "moveActive", orderKey });
    }
    return steps.map((change) => ({ id: chat.id, change }));
  });
}
