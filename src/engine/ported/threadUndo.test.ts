/*
 * Cases ported from upstream v0.1.16, apps/web/src/hooks/useThreadActions.undo.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { undoOf } from "../manage/change";
import { harness } from "./changeHarness";
import { chat, NOW } from "./engineRow";

const PAST = "2026-04-10T10:00:00.000Z";
const FUTURE = "2026-04-11T09:00:00.000Z";
const snoozed = { snoozedUntil: FUTURE, snoozedAt: PAST };

describe("Undo", () => {
  it("puts a settled chat back where it was: unsettled, then its order, its pin and its snooze", () => {
    const before = chat("a", { ...snoozed, pinnedAt: NOW, pinOrderKey: "m", activeOrderKey: "f" });
    expect(undoOf(before, { type: "settle" }, NOW)).toEqual([
      { type: "unsettle", restoreUnsettledAt: null },
      { type: "moveActive", orderKey: "f" },
      { type: "pin", orderKey: "m" },
      { type: "snooze", until: FUTURE },
    ]);
  });

  it("wakes a chat just snoozed, or gives it back the snooze it had", () => {
    expect(undoOf(chat("a"), { type: "snooze", until: FUTURE }, NOW)).toEqual([{ type: "unsnooze" }]);
    expect(undoOf(chat("a", snoozed), { type: "snooze", until: "2100-01-01T00:00:00.000Z" }, NOW)).toEqual([{ type: "snooze", until: FUTURE }]);
  });

  it("gives an unpinned chat its place back, and then its snooze", () => {
    const before = chat("a", { ...snoozed, pinnedAt: NOW, pinOrderKey: "m" });
    expect(undoOf(before, { type: "unpin" }, NOW)).toEqual([
      { type: "pin", orderKey: "m" },
      { type: "snooze", until: FUTURE },
    ]);
  });

  it("does not give back a snooze whose time has passed or that woke early", () => {
    const expired = chat("a", { snoozedUntil: PAST, snoozedAt: PAST });
    expect(undoOf(expired, { type: "snooze", until: FUTURE }, NOW)).toEqual([{ type: "unsnooze" }]);
    const woke = chat("a", { ...snoozed, pinnedAt: NOW, pendingRuntimeRequest: { id: "q", kind: "user_input", createdAt: NOW } });
    expect(undoOf(woke, { type: "snooze", until: FUTURE }, NOW)).toEqual([{ type: "unsnooze" }]);
    expect(undoOf(woke, { type: "unpin" }, NOW)).toEqual([{ type: "pin", orderKey: null }]);
  });

  it("takes back what the engine accepted, and only once", async () => {
    const h = harness(chat("a"), chat("b"));
    const done = h.changes.change(["a", "b"], { type: "archive" });
    h.sent[0].answer();
    h.sent[1].refuse("no");
    const result = await done;
    h.list(chat("a", { archivedAt: NOW }));
    const undone = result.undo?.();
    expect(h.sent[2]).toMatchObject({ threadId: "a", command: { type: "thread.unarchive" } });
    h.sent[2].answer();
    await undone;
    expect(h.changes.view().a.archivedAt).toBeNull();
    await result.undo?.();
    expect(h.sent).toHaveLength(3);
  });

  it("sends its steps one after another and stops at a refusal; a delete has none", async () => {
    const h = harness(chat("a", { pinnedAt: NOW, pinOrderKey: "m" }), chat("b"));
    const settle = h.changes.change(["a"], { type: "settle" });
    h.sent[0].answer();
    const result = await settle;
    h.list(chat("a", { settledOverride: "settled", settledAt: NOW }));
    const undone = result.undo?.();
    expect(h.sent.map((one) => one.command.type)).toEqual(["thread.settle", "thread.unsettle"]);
    h.sent[1].refuse("no");
    expect((await undone)?.refused).toEqual([{ id: "a", words: "no" }]);
    expect(h.sent).toHaveLength(2);
    const gone = h.changes.change(["b"], { type: "delete" });
    h.sent[2].answer();
    expect((await gone).undo).toBeNull();
  });
});
