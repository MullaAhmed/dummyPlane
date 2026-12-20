import type { ChatGroup, ListChat } from "./chat";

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

/** What the engine will make of it, side effects included. */
export function applyChange(_chat: ListChat, _change: Change, _now: string): ListChat {
  throw new Error("applyChange is not written yet");
}

/** The row already says so. */
export function shows(_chat: ListChat, _change: Change): boolean {
  throw new Error("shows is not written yet");
}

export function commandOf(_chat: ListChat, _change: Change): Command {
  throw new Error("commandOf is not written yet");
}

/** In the order to send them; none where it cannot be undone. */
export function undoOf(_before: ListChat, _change: Change, _now: string): Change[] {
  throw new Error("undoOf is not written yet");
}
