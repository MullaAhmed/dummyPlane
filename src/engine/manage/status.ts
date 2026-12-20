import type { ListChat } from "./chat";

export type ChatStatus = "approval" | "question" | "working" | "waiting" | "failed" | "ready";
/** Why the engine would refuse to settle a chat. */
export type SettleBlocker = "request" | "running" | "queued" | "background";

export function chatStatus(_chat: ListChat): ChatStatus {
  throw new Error("chatStatus is not written yet");
}

/** Put off, and nothing woke it early. */
export function isSnoozed(_chat: ListChat, _now: string): boolean {
  throw new Error("isSnoozed is not written yet");
}

/** When a snoozed chat came back: its timer, or what woke it early. */
export function wokeAt(_chat: ListChat, _now: string): string | null {
  throw new Error("wokeAt is not written yet");
}

export function hasUnseenReply(_chat: ListChat): boolean {
  throw new Error("hasUnseenReply is not written yet");
}

/** A reply, a failure or a wake since the last visit. */
export function isUnread(_chat: ListChat, _now: string): boolean {
  throw new Error("isUnread is not written yet");
}

export function canSnooze(_chat: ListChat, _now: string): boolean {
  throw new Error("canSnooze is not written yet");
}

export function settleBlocker(_chat: ListChat): SettleBlocker | null {
  throw new Error("settleBlocker is not written yet");
}
