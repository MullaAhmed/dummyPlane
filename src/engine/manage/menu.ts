import type { ListChat } from "./chat";
import type { SettleBlocker } from "./status";

export type MenuId =
  | "pin" | "unpin" | "settle" | "unsettle" | "snooze" | "unsnooze" | "markUnread" | "rename" | "tag"
  | "group" | "ungroup" | "autoSettleOn" | "autoSettleOff" | "archive" | "unarchive" | "delete";

export interface MenuItem {
  id: MenuId;
  /** The chats it would change. */
  ids: string[];
  /** Why it is greyed; null when it can be chosen. */
  disabled: SettleBlocker | "working" | "noReply" | "groupsOff" | null;
}

export function menuFor(_chats: readonly ListChat[], _context: { now: string; groupsOn: boolean }): MenuItem[] {
  throw new Error("menuFor is not written yet");
}
