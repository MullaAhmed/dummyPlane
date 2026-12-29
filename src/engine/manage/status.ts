/*
 * Code from upstream v0.1.16, packages/client-runtime/src/state/threadSettled.ts and threadStatus.ts, cut down for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import type { ListChat } from "./chat";

export type ChatStatus = "approval" | "question" | "working" | "waiting" | "failed" | "ready";
/** Why the engine would refuse to settle a chat. */
export type SettleBlocker = "request" | "running" | "queued" | "background";

const RUNNING = ["preparing", "starting", "running", "waiting"];
/** A message no run has taken yet holds its chat this long at most: a start that failed must not hold it for good. */
const START_GRACE_MS = 2 * 60_000;

const ms = (iso: string | null) => (iso === null ? Number.NaN : Date.parse(iso));
const approval = (chat: ListChat) => chat.request !== null && chat.request.kind !== "user_input";
const asking = (chat: ListChat) => chat.request?.kind === "user_input" || chat.askedAt !== null;

/** A run is under way or waits its turn, or background work holds the chat. */
export const isBusy = (chat: ListChat) => chat.held || chat.status === "queued" || RUNNING.includes(chat.status);

export function chatStatus(chat: ListChat): ChatStatus {
  if (approval(chat)) return "approval";
  if (asking(chat)) return "question";
  if (chat.held) return "waiting";
  if (isBusy(chat)) return "working";
  return chat.status === "failed" ? "failed" : "ready";
}

/** When the latest run failed; null when it never ended, undefined when nothing failed. */
function failedAt(chat: ListChat): string | null | undefined {
  if (chat.status !== "failed") return undefined;
  return chat.runCompletedAt ?? (chat.latestRunId ? null : chat.updatedAt);
}

/** When the newest question was asked. */
function questionAt(chat: ListChat): string | null {
  const own = chat.request?.kind === "user_input" ? chat.request.createdAt : null;
  return [own ?? "", chat.askedAt ?? ""].sort()[1] || null;
}

/** Only a request for the person or a fresh failure ends a snooze early. A reply that finished never does. */
function raisedHand(chat: ListChat): boolean {
  if (approval(chat)) return true;
  // Snoozing a question already asked means "later"; one with no time to tell by stays in sight.
  if (asking(chat) && !(ms(questionAt(chat)) <= ms(chat.snoozedAt))) return true;
  const failed = failedAt(chat);
  return failed !== undefined && (chat.snoozedAt === null || ms(failed) > ms(chat.snoozedAt));
}

/** Put off, and nothing woke it early. */
export function isSnoozed(chat: ListChat, now: string): boolean {
  return ms(chat.snoozedUntil) > ms(now) && !raisedHand(chat);
}

/** When a snoozed chat came back: its timer, or what woke it early. */
export function wokeAt(chat: ListChat, now: string): string | null {
  const until = ms(chat.snoozedUntil);
  if (Number.isNaN(until)) return null;
  if (!raisedHand(chat)) return until <= ms(now) ? chat.snoozedUntil : null;
  const failed = failedAt(chat);
  const asked = questionAt(chat);
  const freshFailure = failed && !(ms(failed) <= ms(chat.snoozedAt)) ? failed : null;
  const freshQuestion = asked && ms(asked) > ms(chat.snoozedAt) ? asked : null;
  if (freshFailure && !(ms(freshQuestion) > ms(freshFailure))) return freshFailure;
  return freshQuestion ?? chat.updatedAt;
}

export function hasUnseenReply(chat: ListChat): boolean {
  if (chat.status === "interrupted" || chat.status === "cancelled" || chat.lastVisitedAt === null) return false;
  const done = ms(chat.runCompletedAt);
  return !Number.isNaN(done) && !(done <= ms(chat.lastVisitedAt));
}

function hasUnseenFailure(chat: ListChat): boolean {
  if (chat.status !== "failed") return false;
  return !(ms(chat.runCompletedAt ?? chat.runStartedAt ?? chat.runRequestedAt) <= ms(chat.lastVisitedAt));
}

/** A reply, a failure or a wake since the last visit. */
export function isUnread(chat: ListChat, now: string): boolean {
  if (hasUnseenReply(chat) || hasUnseenFailure(chat)) return true;
  const woke = ms(wokeAt(chat, now));
  if (Number.isNaN(woke) || chat.settled) return false;
  // A reply that ended after the wake was watched as it ran.
  return ![chat.lastVisitedAt, chat.runCompletedAt].some((seen) => ms(seen) >= woke);
}

/** A message sent and not taken by a run yet. */
function starting(chat: ListChat, now: string): boolean {
  if (chat.status === "preparing" || chat.status === "queued" || chat.status === "starting") return true;
  const sent = ms(chat.messagedAt);
  // Both ways: the message's time is the clock of whoever sent it.
  if (chat.status === "failed" || !(Math.abs(ms(now) - sent) <= START_GRACE_MS)) return false;
  return ![chat.runRequestedAt, chat.runStartedAt, chat.runCompletedAt].some((at) => ms(at) >= sent);
}

export function canSnooze(chat: ListChat, now: string): boolean {
  return !approval(chat) && !starting(chat, now);
}

export function settleBlocker(chat: ListChat): SettleBlocker | null {
  // A question the run works on past (not blocking) does not hold it.
  if (chat.request && (approval(chat) || chat.request.blocking)) return "request";
  if (RUNNING.includes(chat.status)) return "running";
  if (chat.status === "queued") return "queued";
  return chat.held ? "background" : null;
}
