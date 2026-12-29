/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/threadCommands.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { applyChange, commandOf, type Change } from "../manage/change";
import { harness } from "./changeHarness";
import { chat, NOW } from "./engineRow";

const FUTURE = "2099-01-01T00:00:00.000Z";

describe("a change to a chat", () => {
  const cases: [string, Record<string, unknown>, Change, Record<string, unknown>][] = [
    ["a settle", {}, { type: "settle" }, { settled: true }],
    ["a snooze", {}, { type: "snooze", until: FUTURE }, { snoozedUntil: FUTURE }],
    ["a pin", {}, { type: "pin" }, { pinnedAt: NOW }],
    ["an unpin", { pinnedAt: NOW, pinOrderKey: "m" }, { type: "unpin" }, { pinnedAt: null, pinOrderKey: null }],
    ["an archive", {}, { type: "archive" }, { archivedAt: NOW }],
    ["a tag", {}, { type: "tag", tag: "urgent", tagged: true }, { tags: ["urgent"] }],
    ["a new name", {}, { type: "rename", title: "New name" }, { title: "New name" }],
  ];

  it.each(cases)("shows %s before the engine answers, and takes it back when refused, with the engine's words", async (_name, row, change, shown) => {
    const h = harness(chat("a", row));
    const before = h.changes.view().a;
    const done = h.changes.change(["a"], change);
    expect(h.changes.view().a).toMatchObject(shown);
    h.sent[0].refuse("The engine says no");
    expect(await done).toMatchObject({ done: [], refused: [{ id: "a", words: "The engine says no" }], undo: null });
    expect(h.changes.view().a).toEqual(before);
  });

  it("stays shown after the engine took it, until the list says so too, and then follows the list", async () => {
    const h = harness(chat("a"));
    const done = h.changes.change(["a"], { type: "pin" });
    h.sent[0].answer();
    await done;
    // Other news of the chat must not take the pin off the screen before the engine's row has it.
    h.list(chat("a", { title: "Renamed meanwhile" }));
    expect(h.changes.view().a).toMatchObject({ pinnedAt: NOW, title: "Renamed meanwhile" });
    h.list(chat("a", { pinnedAt: "2026-04-10T12:00:01.000Z" }));
    h.list(chat("a"));
    expect(h.changes.view().a.pinnedAt).toBeNull();
  });

  it("is sent as the engine's own command for it", () => {
    const group = { id: "g", name: "Group" };
    const next = { id: "h", name: "Other" };
    const of = (change: Change, row: Record<string, unknown> = {}) => commandOf(chat("a", row), change);
    expect(of({ type: "settle" })).toEqual({ type: "thread.settle" });
    expect(of({ type: "unsettle", restoreUnsettledAt: null })).toEqual({ type: "thread.unsettle", reason: "user", restoreUnsettledAt: null });
    expect(of({ type: "unsettle" })).toEqual({ type: "thread.unsettle", reason: "user" });
    expect(of({ type: "snooze", until: FUTURE })).toEqual({ type: "thread.snooze", snoozedUntil: FUTURE });
    expect(of({ type: "unsnooze" })).toEqual({ type: "thread.unsnooze", reason: "user" });
    expect(of({ type: "pin", orderKey: null })).toEqual({ type: "thread.pin" });
    expect(of({ type: "pin", orderKey: "m" })).toEqual({ type: "thread.pin", orderKey: "m" });
    expect(of({ type: "tag", tag: "work", tagged: false })).toEqual({ type: "thread.tag.set", tag: "work", tagged: false });
    expect(of({ type: "group", group: next }, { group })).toEqual({ type: "thread.group.set", group: next, expectedGroup: group });
    expect(of({ type: "rename", title: "N" })).toEqual({ type: "thread.metadata.update", title: "N" });
    expect(of({ type: "markUnread" })).toEqual({ type: "thread.mark-unread" });
    expect(of({ type: "visit", at: NOW })).toEqual({ type: "thread.visit", visitedAt: NOW });
    expect(of({ type: "movePinned", orderKey: "m" })).toEqual({ type: "thread.pin.reorder", orderKey: "m" });
    expect(of({ type: "moveActive", orderKey: "m" })).toEqual({ type: "thread.active.reorder", orderKey: "m" });
    expect(of({ type: "autoSettle", enabled: false })).toEqual({ type: "thread.auto-settle.set", enabled: false });
    expect(of({ type: "delete" })).toEqual({ type: "thread.delete" });
  });

  it("goes through for the others when one of several is refused", async () => {
    const h = harness(chat("a"), chat("b"));
    const done = h.changes.change(["a", "b"], { type: "settle" });
    h.sent[0].refuse("Thread a is still running. Stop it before settling.");
    h.sent[1].answer();
    const result = await done;
    expect(result.done).toEqual(["b"]);
    expect(result.refused).toEqual([{ id: "a", words: expect.stringContaining("still running") }]);
    expect([h.changes.view().a.settled, h.changes.view().b.settled]).toEqual([false, true]);
  });

  it("is not sent to a chat that is so already, or that is gone", async () => {
    const h = harness(chat("a", { pinnedAt: NOW }));
    expect(await h.changes.change(["a", "gone"], { type: "pin" })).toMatchObject({ done: [], refused: [] });
    expect(h.sent).toEqual([]);
  });

  it("shows what settling and pinning clear, as the engine clears it", () => {
    const busy = chat("a", { pinnedAt: NOW, pinOrderKey: "m", activeOrderKey: "f", snoozedUntil: FUTURE, snoozedAt: NOW });
    expect(applyChange(busy, { type: "settle" }, NOW)).toMatchObject({
      settled: true,
      settledAt: NOW,
      pinnedAt: null,
      pinOrderKey: null,
      activeOrderKey: null,
      snoozedUntil: null,
    });
    const over = chat("b", { settledOverride: "settled", settledAt: NOW, snoozedUntil: FUTURE });
    expect(applyChange(over, { type: "pin" }, NOW)).toMatchObject({ settled: false, settledAt: null, unsettledAt: NOW, snoozedUntil: null });
  });
});
