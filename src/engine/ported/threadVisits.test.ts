/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/threadVisits.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyChange } from "../manage/change";
import { hasUnseenReply } from "../manage/status";
import { VISIT_RETRY_MS, VISIT_THROTTLE_MS, watchVisit } from "../manage/visits";
import { chat, NOW } from "./engineRow";

const at = (seconds: number) => `2026-01-01T00:00:${String(seconds).padStart(2, "0")}.000Z`;

/** A chat in sight; `first` undefined: the list has not told of it yet. */
function watch(first?: Record<string, unknown>, online = true) {
  vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
  let row = first;
  let reachable = online;
  const listeners = new Set<() => void>();
  const visits: { visitedAt: string; opened?: true }[] = [];
  const stop = watchVisit({
    chat: () => (row ? chat("a", row) : undefined),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    send: (visit) => {
      if (!reachable) return Promise.reject(new Error("disconnected"));
      visits.push(visit);
      return Promise.resolve();
    },
  });
  const update = (more: Record<string, unknown>) => {
    row = { ...row, ...more };
    for (const listener of listeners) listener();
  };
  const connect = () => (reachable = true);
  return { stop, visits, update, connect };
}

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const open = { updatedAt: at(10), lastVisitedAt: at(0) };

afterEach(() => void vi.useRealTimers());

describe("telling the engine a chat was seen", () => {
  it("records the open once, then at most one visit a minute while a reply streams", async () => {
    const t = watch(open);
    expect(t.visits).toEqual([{ visitedAt: at(10), opened: true }]);
    await pass(1_000);
    t.update({ updatedAt: at(11) });
    t.update({ updatedAt: at(12) });
    expect(t.visits).toHaveLength(1);
    await pass(VISIT_THROTTLE_MS);
    expect(t.visits.slice(1)).toEqual([{ visitedAt: at(12) }]);
  });

  it("tells of a finished reply at once", async () => {
    const t = watch(open);
    await pass(1_000);
    t.update({ updatedAt: at(20), latestRunCompletedAt: at(20), status: "completed" });
    expect(t.visits.slice(1)).toEqual([{ visitedAt: at(20) }]);
  });

  it("leaves a chat marked unread so until something new happens in it", async () => {
    const t = watch(open);
    await pass(1_000);
    t.update({ lastVisitedAt: at(10) });
    t.update({ lastVisitedAt: at(5) });
    await pass(VISIT_THROTTLE_MS);
    expect(t.visits).toHaveLength(1);
    t.update({ updatedAt: at(30) });
    expect(t.visits.slice(1)).toEqual([{ visitedAt: at(30) }]);
  });

  it("waits for the list to tell of the chat", () => {
    const t = watch();
    expect(t.visits).toEqual([]);
    t.update(open);
    expect(t.visits).toEqual([{ visitedAt: at(10), opened: true }]);
  });

  it("says nothing more once the chat is out of sight", async () => {
    const t = watch(open);
    await pass(1_000);
    t.update({ updatedAt: at(11) });
    t.stop();
    await pass(VISIT_THROTTLE_MS);
    expect(t.visits).toHaveLength(1);
  });

  it("tries a visit that failed again, not sooner than ten seconds", async () => {
    const t = watch(open, false);
    await pass(0);
    t.connect();
    await pass(VISIT_RETRY_MS - 1);
    expect(t.visits).toEqual([]);
    await pass(1);
    expect(t.visits).toEqual([{ visitedAt: at(10), opened: true }]);
  });

  it("waits longer each time a visit keeps failing", async () => {
    const t = watch(open, false);
    await pass(VISIT_RETRY_MS);
    t.connect();
    await pass(2 * VISIT_RETRY_MS - 1);
    expect(t.visits).toEqual([]);
    await pass(1);
    expect(t.visits).toHaveLength(1);
  });

  it("does not wait an hour because the PC's clock was set back one", async () => {
    const t = watch(open);
    await pass(1_000);
    vi.setSystemTime(Date.now() - 3_600_000);
    t.update({ updatedAt: at(11) });
    expect(t.visits.slice(1)).toEqual([{ visitedAt: at(11) }]);
    const down = watch(open, false);
    await pass(1_000);
    vi.setSystemTime(Date.now() - 3_600_000);
    down.connect();
    await pass(VISIT_RETRY_MS);
    down.update({});
    expect(down.visits).toHaveLength(1);
  });

  it("tells at once that a chat which woke was seen", async () => {
    const t = watch({ ...open, lastVisitedAt: at(10), snoozedAt: at(1), snoozedUntil: "2027-01-01T00:00:00.000Z" });
    await pass(5_000);
    t.update({ updatedAt: at(15), pendingRuntimeRequest: { id: "q", kind: "user_input", createdAt: at(15) } });
    expect(t.visits.slice(1)).toEqual([{ visitedAt: at(15) }]);
  });
});

describe("an unread reply", () => {
  const reply = { status: "completed", latestRunCompletedAt: at(20), lastVisitedAt: at(10) };

  it("is one that finished after the last visit, not one that was stopped", () => {
    const unread = (more: Record<string, unknown>) => hasUnseenReply(chat("a", { ...reply, ...more }));
    expect(unread({})).toBe(true);
    expect(unread({ lastVisitedAt: at(30) })).toBe(false);
    expect(unread({ lastVisitedAt: null })).toBe(false);
    expect(unread({ status: "interrupted" })).toBe(false);
    expect(unread({ status: "cancelled" })).toBe(false);
  });

  it("reads as unread again once marked so", () => {
    const read = chat("a", { ...reply, lastVisitedAt: at(30) });
    expect(hasUnseenReply(applyChange(read, { type: "markUnread" }, NOW))).toBe(true);
  });
});
