/*
 * Cases ported from upstream v0.1.16, apps/web/src/components/Sidebar.logic.test.ts (order keys, group moves,
 * drops and what can settle), rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { applyChange } from "../manage/change";
import type { ListChat } from "../manage/chat";
import { planDrop, sortActive, sortPinned, type Shelf, type Step } from "../manage/order";
import { pinOrderKeyBetween } from "../manage/orderKeys";
import { settleBlocker } from "../manage/status";
import { chat, ids, NOW } from "./engineRow";

const day = (n: number) => `2026-04-0${n}T09:00:00.000Z`;
const made = (id: string, n: number, more: Record<string, unknown> = {}) => chat(id, { createdAt: day(n), ...more });
const none = { pinned: [], active: [], settled: [], snoozed: [] };
const drop = (shelves: Partial<Record<Shelf, ListChat[]>>, moved: string[], to: "pinned" | "active" | "settled", at: number) =>
  planDrop({ shelves: { ...none, ...shelves }, moved, to, at, now: new Date(NOW) });
const after = (chats: ListChat[], steps: Step[]) =>
  steps.reduce((rows, step) => rows.map((one) => (one.id === step.id ? applyChange(one, step.change, NOW) : one)), chats);
const one = { id: "1", name: "One" };
const two = { id: "2", name: "Two" };

describe("order keys", () => {
  it("stay strictly ordered under repeated insertion at the top", () => {
    let head: string | null = null;
    for (let n = 0; n < 100; n += 1) {
      const key: string | null = pinOrderKeyBetween(null, head);
      expect(key !== null && (head === null || key < head)).toBe(true);
      head = key;
    }
  });

  it("stay strictly ordered under repeated insertion in the middle", () => {
    let low = pinOrderKeyBetween(null, null) ?? "";
    let high = pinOrderKeyBetween(low, null) ?? "";
    for (let n = 0; n < 100; n += 1) {
      const key = pinOrderKeyBetween(low, high) ?? "";
      expect(low < key && key < high).toBe(true);
      if (n % 2 === 0) low = key;
      else high = key;
    }
  });
});

describe("moving chats in the list", () => {
  it("lists pinned chats with a key first, then those without, newest first", () => {
    const rows = [made("keyless-old", 1), made("second", 2, { pinOrderKey: "t" }), made("keyless-new", 4), made("first", 1, { pinOrderKey: "g" })];
    expect(ids(sortPinned(rows))).toEqual(["first", "second", "keyless-new", "keyless-old"]);
  });

  it("says what stops a settle, as the engine would refuse it", () => {
    const blocker = (more: Record<string, unknown>) => settleBlocker(chat("a", more));
    const asks = (kind: string, blocking?: boolean) => ({ pendingRuntimeRequest: { id: "r", kind, createdAt: NOW, blocking } });
    expect(blocker(asks("command"))).toBe("request");
    expect(blocker(asks("user_input", true))).toBe("request");
    expect(blocker(asks("user_input", false))).toBeNull();
    expect(blocker({ status: "running" })).toBe("running");
    expect(blocker({ status: "queued" })).toBe("queued");
    expect(blocker({ status: "completed", pendingBackgroundTasks: [{ kind: "subagent" }] })).toBe("background");
    expect(blocker({ status: "completed" })).toBeNull();
  });

  const groups = () => [made("solo", 5), made("1a", 3, { group: one }), made("1b", 4, { group: one }), made("2a", 1, { group: two }), made("2b", 2, { group: two })];

  it("lists a group's chats together, at the place of its oldest", () => {
    expect(ids(sortActive(groups()))).toEqual(["solo", "1a", "1b", "2a", "2b"]);
  });

  it("moves a group as one block, and drops nothing into another group", () => {
    const active = sortActive(groups());
    const lifted = drop({ active }, ["2a", "2b"], "active", 0);
    expect(ids(sortActive(after(active, lifted)))).toEqual(["2a", "2b", "solo", "1a", "1b"]);
    // Let go between the two chats of group one, it lands below them.
    const between = drop({ active }, ["solo"], "active", 1);
    expect(ids(sortActive(after(active, between)))).toEqual(["1a", "1b", "solo", "2a", "2b"]);
  });

  it("pins a chat dropped among the pinned, at that place", () => {
    const pinned = [made("p1", 1, { pinnedAt: NOW, pinOrderKey: "g" }), made("p2", 2, { pinnedAt: NOW, pinOrderKey: "t" })];
    const steps = drop({ pinned, active: [made("a", 3)] }, ["a"], "pinned", 1);
    expect(steps).toEqual([{ id: "a", change: { type: "pin", orderKey: expect.any(String) } }]);
    const rows = after([...pinned, made("a", 3)], steps);
    expect(ids(sortPinned(rows))).toEqual(["p1", "a", "p2"]);
  });

  it("pins, rather than reorders, the chats of a pinned group that are not pinned themselves", () => {
    const pin = (key: string) => ({ pinnedAt: NOW, pinOrderKey: key });
    const pinned = sortPinned([made("p", 1, { ...pin("g"), group: one }), made("u", 2, { group: one }), made("q", 3, pin("t"))]);
    expect(ids(pinned)).toEqual(["p", "u", "q"]);
    const steps = drop({ pinned }, ["p"], "pinned", 1);
    expect(steps.map((step) => [step.id, step.change.type])).toEqual([
      ["p", "movePinned"],
      ["u", "pin"],
    ]);
    expect(ids(sortPinned(after(pinned, steps)))).toEqual(["q", "p", "u"]);
  });

  it("unsettles a chat dropped back among the active, at that place", () => {
    const active = [made("x", 5), made("y", 4)];
    const settled = [made("s", 1, { settledOverride: "settled", settledAt: day(2) })];
    const steps = drop({ active, settled }, ["s"], "active", 1);
    expect(steps.map((step) => step.change.type)).toEqual(["unsettle", "moveActive"]);
    expect(ids(sortActive(after([...active, ...settled], steps)))).toEqual(["x", "s", "y"]);
  });

  it("wakes a snoozed chat dropped among the active, and unpins a pinned one", () => {
    const snoozed = [made("z", 1, { snoozedUntil: "2099-01-01T00:00:00.000Z", snoozedAt: NOW })];
    const pinned = [made("p", 2, { pinnedAt: NOW })];
    const active = [made("x", 5)];
    expect(drop({ active, snoozed }, ["z"], "active", 1).map((step) => step.change.type)).toEqual(["unsnooze", "moveActive"]);
    expect(drop({ active, pinned }, ["p"], "active", 1).map((step) => step.change.type)).toEqual(["unpin", "moveActive"]);
  });

  it("settles a chat dropped on the settled, and writes nothing where it already was", () => {
    const pinned = [made("p", 2, { pinnedAt: NOW })];
    const active = [made("x", 5), made("y", 4)];
    const settled = [made("s", 1, { settledOverride: "settled", settledAt: day(2) })];
    expect(drop({ active }, ["x"], "settled", 0)).toEqual([{ id: "x", change: { type: "settle" } }]);
    expect(drop({ settled }, ["s"], "settled", 0)).toEqual([]);
    expect(drop({ pinned }, ["p"], "pinned", 0)).toEqual([]);
    expect(drop({ active }, ["y"], "active", 1)).toEqual([]);
  });

  it("keeps a chat dropped on top below whatever comes after", () => {
    const active = [made("x", 5), made("y", 4)];
    const moved = after(active, drop({ active }, ["y"], "active", 0));
    const later = chat("later", { createdAt: "2026-04-10T12:00:01.000Z" });
    expect(ids(sortActive([...moved, later]))).toEqual(["later", "y", "x"]);
  });
});
