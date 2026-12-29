/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/threadSnoozed.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { pickSnooze, snoozeChoices, wakeDelay, wakeIn } from "../manage/snooze";
import { canSnooze, isSnoozed, isUnread, wokeAt } from "../manage/status";
import { chat, NOW } from "./engineRow";

const SNOOZED = { snoozedAt: "2026-04-10T09:00:00.000Z", snoozedUntil: "2026-04-11T09:00:00.000Z" };
const PAST = "2026-04-10T10:00:00.000Z";
const at = (time: string) => `2026-04-10T${time}.000Z`;
const asks = (kind: string, createdAt: string) => ({ pendingRuntimeRequest: { id: "r", kind, createdAt } });
const local = (day: number, hour: number, minute = 0) => new Date(2026, 3, day, hour, minute);

describe("a snoozed chat", () => {
  it("keeps a question already asked put off until the timer, and wakes for a new one", () => {
    const asked = chat("a", { ...SNOOZED, ...asks("user_input", SNOOZED.snoozedAt) });
    expect(isSnoozed(asked, NOW)).toBe(true);
    expect(wokeAt(asked, NOW)).toBeNull();
    expect(isSnoozed(asked, SNOOZED.snoozedUntil)).toBe(false);
    expect(wokeAt(asked, SNOOZED.snoozedUntil)).toBe(SNOOZED.snoozedUntil);
    const anew = chat("a", { ...SNOOZED, ...asks("user_input", PAST) });
    expect(isSnoozed(anew, NOW)).toBe(false);
    expect(wokeAt(anew, NOW)).toBe(PAST);
  });

  it("wakes at once for an approval, and for a question with no time it can tell", () => {
    expect(isSnoozed(chat("a", { ...SNOOZED, ...asks("command", "2026-04-09T10:00:00.000Z") }), NOW)).toBe(false);
    expect(isSnoozed(chat("a", { ...SNOOZED, ...asks("user_input", "invalid") }), NOW)).toBe(false);
  });

  it("wakes for a failure newer than the snooze, not for an older one", () => {
    const failed = (latestRunCompletedAt: string) => chat("a", { ...SNOOZED, status: "failed", latestRunCompletedAt, updatedAt: at("11:00:00") });
    expect(isSnoozed(failed(at("08:00:00")), NOW)).toBe(true);
    expect(isSnoozed(failed(PAST), NOW)).toBe(false);
    expect(wokeAt(failed(PAST), NOW)).toBe(PAST);
  });

  it("stays snoozed when work asked for before it finishes", () => {
    const later = chat("a", { ...SNOOZED, status: "completed", latestRunRequestedAt: "2026-04-10T09:00:00.001Z", latestRunCompletedAt: at("10:30:00") });
    expect(isSnoozed(later, NOW)).toBe(true);
    expect(wokeAt(later, NOW)).toBeNull();
  });

  it("dates an unseen failure by its run, by its start where it never ended", () => {
    const failed = (more: Record<string, unknown>) =>
      chat("a", {
        status: "failed",
        latestRunRequestedAt: at("09:00:00"),
        latestRunStartedAt: at("09:01:00"),
        latestRunCompletedAt: at("09:05:00"),
        lastVisitedAt: at("09:06:00"),
        ...more,
      });
    expect(isUnread(failed({ lastVisitedAt: null }), NOW)).toBe(true);
    expect(isUnread(failed({}), NOW)).toBe(false);
    expect(isUnread(failed({ latestRunCompletedAt: at("09:10:00") }), NOW)).toBe(true);
    expect(isUnread(failed({ latestRunCompletedAt: null }), NOW)).toBe(false);
    expect(isUnread(failed({ latestRunCompletedAt: null, lastVisitedAt: at("09:00:30") }), NOW)).toBe(true);
  });

  it("may be put off with a question, not with an approval", () => {
    expect(canSnooze(chat("a", asks("command", NOW)), NOW)).toBe(false);
    expect(canSnooze(chat("a", asks("user_input", NOW)), NOW)).toBe(true);
  });

  it("is not put off while a message has yet to start, for two minutes at most", () => {
    const sent = (time: string, more: Record<string, unknown> = {}) => canSnooze(chat("a", { latestUserMessageAt: at(time), ...more }), NOW);
    expect(sent("11:59:00")).toBe(false);
    expect(sent("11:57:00")).toBe(true);
    expect(sent("11:59:00", { status: "completed", latestRunRequestedAt: at("11:59:00") })).toBe(true);
    expect(canSnooze(chat("a", { status: "queued" }), NOW)).toBe(false);
  });

  it("says it woke at its timer, and forgets that once it was opened after", () => {
    const woke = (lastVisitedAt: string | null) => chat("a", { snoozedAt: at("09:00:00"), snoozedUntil: PAST, lastVisitedAt });
    expect(wokeAt(woke(null), NOW)).toBe(PAST);
    expect(isUnread(woke(null), NOW)).toBe(true);
    expect(isUnread(woke(PAST), NOW)).toBe(false);
    expect(isUnread(woke(at("09:59:00")), NOW)).toBe(true);
  });
});

describe("the snooze menu", () => {
  it("offers times soonest first, one row for a wake minute, and forever last", () => {
    // A Wednesday evening.
    const choices = snoozeChoices(local(8, 20), [
      { kind: "at", day: "monday", time: "18:00" },
      { kind: "at", day: "tomorrow", time: "21:00" },
      { kind: "after", minutes: 360 },
      { kind: "after", minutes: 180 },
      { kind: "at", day: "today", time: "23:00" },
    ]);
    expect(choices.map((choice) => choice.id)).toEqual(["after:180", "after:360", "at:tomorrow:21:00", "at:monday:18:00", "indefinite"]);
    expect(choices[choices.length - 1].setting).toBeNull();
  });

  it("drops a time already passed today, and moves today's weekday a week on", () => {
    // A Monday evening.
    const choices = snoozeChoices(local(13, 18, 30), [
      { kind: "at", day: "today", time: "18:00" },
      { kind: "at", day: "monday", time: "09:00" },
    ]);
    expect(choices.map((choice) => choice.id)).toEqual(["at:monday:09:00", "indefinite"]);
    expect(new Date(choices[0].until)).toEqual(local(20, 9));
    expect(choices[0].daysAhead).toBe(7);
  });

  it("starts a length of time from the moment it is picked, and keeps a set time as it was shown", () => {
    const shown = snoozeChoices(local(8, 10));
    expect(pickSnooze(shown, "after:60", local(8, 10, 5))).toBe(local(8, 11, 5).toISOString());
    expect(pickSnooze(shown, "at:today:18:00", local(8, 10, 5))).toBe(local(8, 18).toISOString());
    expect(pickSnooze(shown, "at:today:18:00", local(8, 19))).toBeNull();
  });

  it("says what is left in minutes, hours or days", () => {
    expect(wakeIn(at("12:45:00"), NOW)).toEqual({ unit: "minute", count: 45 });
    expect(wakeIn(at("13:30:00"), NOW)).toEqual({ unit: "hour", count: 2 });
    expect(wakeIn("2026-04-13T12:00:00.000Z", NOW)).toEqual({ unit: "day", count: 3 });
    expect(wakeIn(at("11:00:00"), NOW)).toEqual({ unit: "now", count: 0 });
    expect(wakeIn("9999-12-31T23:59:59.000Z", NOW)).toEqual({ unit: "never", count: 0 });
  });

  it("has the list looked at again at the next wake, never more than a minute ahead", () => {
    const soon = chat("soon", { snoozedUntil: at("12:00:20"), snoozedAt: PAST });
    const far = chat("far", { snoozedUntil: "2026-04-12T00:00:00.000Z", snoozedAt: PAST });
    expect(wakeDelay([soon, far], NOW)).toBe(20_000);
    expect(wakeDelay([far], NOW)).toBe(60_000);
    expect(wakeDelay([chat("awake")], NOW)).toBeNull();
  });
});
