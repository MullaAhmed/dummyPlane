/** What the menu of one chat, or of several picked, offers. The words are the screen's. */
import type { ListChat } from "./chat";
import { canSnooze, isBusy, isSnoozed, settleBlocker, type SettleBlocker } from "./status";

export type MenuId =
  | "pin"
  | "unpin"
  | "settle"
  | "unsettle"
  | "snooze"
  | "unsnooze"
  | "markUnread"
  | "rename"
  | "tag"
  | "group"
  | "ungroup"
  | "autoSettleOn"
  | "autoSettleOff"
  | "archive"
  | "unarchive"
  | "delete";

export interface MenuItem {
  id: MenuId;
  /** The chats it would change. */
  ids: string[];
  /** Why it is greyed; null when it can be chosen. */
  disabled: SettleBlocker | "working" | "noReply" | "groupsOff" | null;
}

export function menuFor(chats: readonly ListChat[], context: { now: string; groupsOn: boolean; onCanvas?: (chat: ListChat) => boolean }): MenuItem[] {
  const { now, groupsOn } = context;
  // A chat with a card is grouped on the canvas, never here (`@/chat/chatGroups`).
  const loose = (chat: ListChat) => !context.onCanvas?.(chat);
  const items: MenuItem[] = [];
  /** An item for those it would change; greyed only when it can change none of them. */
  const add = (id: MenuId, wants: (chat: ListChat) => boolean, blocked: (chat: ListChat) => MenuItem["disabled"] = () => null) => {
    const some = chats.filter(wants);
    if (some.length === 0) return;
    const able = some.filter((chat) => blocked(chat) === null);
    items.push({ id, ids: (able.length > 0 ? able : some).map((chat) => chat.id), disabled: able.length > 0 ? null : blocked(some[0]) });
  };
  const here = (chat: ListChat) => chat.archivedAt === null;
  const busy = (chat: ListChat) => (isBusy(chat) ? "working" : null);
  const groups = () => (groupsOn ? null : "groupsOff");

  add("pin", (chat) => here(chat) && chat.pinnedAt === null);
  add("unpin", (chat) => here(chat) && chat.pinnedAt !== null);
  add("settle", (chat) => here(chat) && !chat.settled, settleBlocker);
  add("unsettle", (chat) => here(chat) && chat.settled);
  add(
    "snooze",
    (chat) => here(chat) && !chat.settled && !isSnoozed(chat, now),
    (chat) => (canSnooze(chat, now) ? null : chat.request ? "request" : "queued"),
  );
  add("unsnooze", (chat) => here(chat) && isSnoozed(chat, now));
  // At work, its latest reply is not there to mark yet: the Chat view's page has no Mark unread then either.
  add("markUnread", here, (chat) => busy(chat) ?? (chat.runCompletedAt && chat.status !== "interrupted" && chat.status !== "cancelled" ? null : "noReply"));
  if (chats.length === 1) add("rename", here);
  add("tag", here);
  add("group", (chat) => here(chat) && loose(chat), groups);
  add("ungroup", (chat) => here(chat) && loose(chat) && chat.group !== null, groups);
  add("autoSettleOff", (chat) => here(chat) && chat.autoSettle);
  add("autoSettleOn", (chat) => here(chat) && !chat.autoSettle);
  add("archive", here, busy);
  add("unarchive", (chat) => !here(chat));
  add("delete", () => true, busy);
  return items;
}
