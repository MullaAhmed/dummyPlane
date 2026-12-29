/*
 * Code from upstream v0.1.16, packages/client-runtime/src/state/threadCommands.ts and threadUndo.ts, rewritten for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import type { ChatGroup, ListChat } from "./chat";
import { activeKey } from "./order";
import { isSnoozed } from "./status";

export type Change =
  | { type: "pin"; orderKey?: string | null }
  | { type: "unpin" }
  | { type: "settle" }
  | { type: "unsettle"; restoreUnsettledAt?: string | null }
  | { type: "snooze"; until: string }
  | { type: "unsnooze" }
  | { type: "autoSettle"; enabled: boolean }
  | { type: "archive" }
  | { type: "unarchive" }
  | { type: "delete" }
  | { type: "tag"; tag: string; tagged: boolean }
  | { type: "group"; group: ChatGroup | null }
  | { type: "rename"; title: string }
  | { type: "markUnread" }
  | { type: "visit"; at: string }
  | { type: "movePinned"; orderKey: string }
  | { type: "moveActive"; orderKey: string };

export type Command = { type: string } & Record<string, unknown>;

const AWAKE = { snoozedUntil: null, snoozedAt: null };
const before = (iso: string | null, than: string) => iso !== null && Date.parse(iso) < Date.parse(than);

/** What the engine will make of it, side effects included. */
export function applyChange(chat: ListChat, change: Change, now: string): ListChat {
  switch (change.type) {
    case "pin":
      return {
        ...chat,
        ...AWAKE,
        pinnedAt: chat.pinnedAt ?? now,
        pinOrderKey: chat.pinnedAt === null && change.orderKey ? change.orderKey : chat.pinOrderKey,
        ...(chat.settled ? { settled: false, settledAt: null, unsettledAt: now } : {}),
      };
    case "unpin":
      return { ...chat, pinnedAt: null, pinOrderKey: null };
    case "settle": {
      const settledAt = chat.settled && chat.pinnedAt === null ? (chat.settledAt ?? now) : now;
      return { ...chat, ...AWAKE, settled: true, settledAt, unsettledAt: null, pinnedAt: null, pinOrderKey: null, activeOrderKey: null, activeOrderAt: null };
    }
    case "unsettle":
      return { ...chat, settled: false, settledAt: null, unsettledAt: change.restoreUnsettledAt === undefined ? now : change.restoreUnsettledAt };
    case "snooze":
      return { ...chat, snoozedUntil: change.until, snoozedAt: now };
    case "unsnooze":
      return { ...chat, ...AWAKE };
    case "autoSettle":
      return { ...chat, autoSettle: change.enabled };
    case "archive":
      return { ...chat, archivedAt: now };
    case "unarchive":
      return { ...chat, archivedAt: null };
    case "delete":
      return { ...chat, deletedAt: now };
    case "tag": {
      const others = chat.tags.filter((tag) => tag !== change.tag);
      return { ...chat, tags: change.tagged ? [...others, change.tag] : others };
    }
    case "group":
      return { ...chat, group: change.group };
    case "rename":
      return { ...chat, title: change.title };
    case "markUnread":
      // Just before the reply ended, as the engine rewinds it.
      return chat.runCompletedAt ? { ...chat, lastVisitedAt: new Date(Date.parse(chat.runCompletedAt) - 1).toISOString() } : chat;
    case "visit":
      return { ...chat, lastVisitedAt: change.at };
    case "movePinned":
      return { ...chat, pinOrderKey: change.orderKey };
    case "moveActive":
      return { ...chat, activeOrderKey: change.orderKey, activeOrderAt: now };
  }
}

/** The row already says so. */
export function shows(chat: ListChat, change: Change): boolean {
  switch (change.type) {
    case "pin":
      return chat.pinnedAt !== null && chat.snoozedUntil === null && !chat.settled && (!change.orderKey || chat.pinOrderKey === change.orderKey);
    case "unpin":
      return chat.pinnedAt === null;
    case "settle":
      return chat.settled && chat.pinnedAt === null && chat.snoozedUntil === null;
    case "unsettle":
      return !chat.settled;
    case "snooze":
      return chat.snoozedUntil !== null && Date.parse(chat.snoozedUntil) === Date.parse(change.until);
    case "unsnooze":
      return chat.snoozedUntil === null;
    case "autoSettle":
      return chat.autoSettle === change.enabled;
    case "archive":
      return chat.archivedAt !== null;
    case "unarchive":
      return chat.archivedAt === null;
    case "delete":
      return chat.deletedAt !== null;
    case "tag":
      return chat.tags.includes(change.tag) === change.tagged;
    case "group":
      return chat.group?.id === change.group?.id && chat.group?.name === change.group?.name;
    case "rename":
      return chat.title === change.title;
    case "markUnread":
      return chat.runCompletedAt === null || before(chat.lastVisitedAt, chat.runCompletedAt);
    case "visit":
      return chat.lastVisitedAt !== null && !before(chat.lastVisitedAt, change.at);
    case "movePinned":
      return chat.pinOrderKey === change.orderKey;
    case "moveActive":
      return chat.activeOrderKey === change.orderKey;
  }
}

/** The engine's command for it; the caller adds the thread and the command id. */
export function commandOf(chat: ListChat, change: Change): Command {
  switch (change.type) {
    case "pin":
      return { type: "thread.pin", ...(change.orderKey ? { orderKey: change.orderKey } : {}) };
    case "unsettle":
      return { type: "thread.unsettle", reason: "user", ...(change.restoreUnsettledAt === undefined ? {} : { restoreUnsettledAt: change.restoreUnsettledAt }) };
    case "snooze":
      return { type: "thread.snooze", snoozedUntil: change.until };
    case "unsnooze":
      return { type: "thread.unsnooze", reason: "user" };
    case "autoSettle":
      return { type: "thread.auto-settle.set", enabled: change.enabled };
    case "tag":
      return { type: "thread.tag.set", tag: change.tag, tagged: change.tagged };
    case "group":
      return { type: "thread.group.set", group: change.group, expectedGroup: chat.group };
    case "rename":
      return { type: "thread.metadata.update", title: change.title };
    case "markUnread":
      return { type: "thread.mark-unread" };
    case "visit":
      return { type: "thread.visit", visitedAt: change.at };
    case "movePinned":
      return { type: "thread.pin.reorder", orderKey: change.orderKey };
    case "moveActive":
      return { type: "thread.active.reorder", orderKey: change.orderKey };
    default:
      return { type: `thread.${change.type}` };
  }
}

/** The changes that take `change` back, in the order to send them; none where it cannot be undone. */
export function undoOf(was: ListChat, change: Change, now: string): Change[] {
  // A snooze that ran out or woke early is not given back.
  const asleep: Change[] = was.snoozedUntil !== null && isSnoozed(was, now) ? [{ type: "snooze", until: was.snoozedUntil }] : [];
  const pin: Change = { type: "pin", orderKey: was.pinOrderKey };
  switch (change.type) {
    case "pin":
      return was.pinnedAt !== null ? asleep : [{ type: "unpin" }, ...(was.settled ? [{ type: "settle" } as const] : []), ...asleep];
    case "unpin":
      return was.pinnedAt === null ? [] : [pin, ...asleep];
    case "settle": {
      // Settling cleared the pin and the hand-given place; the engine takes no place for a pinned chat, so it goes first.
      const place: Change[] = was.activeOrderKey === null ? [] : [{ type: "moveActive", orderKey: was.activeOrderKey }];
      return [{ type: "unsettle", restoreUnsettledAt: was.unsettledAt }, ...place, ...(was.pinnedAt === null ? [] : [pin]), ...asleep];
    }
    case "unsettle":
      return was.settled ? [{ type: "settle" }] : [];
    case "snooze":
      return asleep.length > 0 ? asleep : [{ type: "unsnooze" }];
    case "unsnooze":
      return asleep;
    case "autoSettle":
      return [{ type: "autoSettle", enabled: was.autoSettle }];
    case "archive":
      return [{ type: "unarchive" }];
    case "unarchive":
      return [{ type: "archive" }];
    case "tag":
      return was.tags.includes(change.tag) === change.tagged ? [] : [{ type: "tag", tag: change.tag, tagged: !change.tagged }];
    case "group":
      return [{ type: "group", group: was.group }];
    case "rename":
      return [{ type: "rename", title: was.title }];
    case "markUnread":
      return was.runCompletedAt ? [{ type: "visit", at: was.runCompletedAt }] : [];
    case "movePinned":
      // A key cannot be taken off: pinned anew, it has none again.
      return was.pinOrderKey ? [{ type: "movePinned", orderKey: was.pinOrderKey }] : [{ type: "unpin" }, { type: "pin" }];
    case "moveActive":
      return [{ type: "moveActive", orderKey: activeKey(was) }];
    default:
      return [];
  }
}
