/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/threadSort.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { applyChange } from "../manage/change";
import { planDrop, sortActive, sortByLastMessage, sortPinned, sortSettled } from "../manage/order";
import { generateSpreadPinOrderKeys, pinOrderKeyBetween } from "../manage/orderKeys";
import { chat, ids, NOW } from "./engineRow";

const none = { pinned: [], active: [], settled: [], snoozed: [] };
const settledOn = (day: string) => ({ settledOverride: "settled", settledAt: day });

describe("the order of chats", () => {
  it("lists a settled chat by the day it was settled, whatever moved since", () => {
    const rows = [
      chat("settled-first", { ...settledOn("2026-04-02T10:00:00.000Z"), latestUserMessageAt: "2026-04-09T10:00:00.000Z" }),
      chat("settled-last", settledOn("2026-04-03T10:00:00.000Z")),
    ];
    expect(ids(sortSettled(rows))).toEqual(["settled-last", "settled-first"]);
  });

  it("takes a finished reply as activity where no settle time is known", () => {
    const rows = [
      chat("asked", { latestUserMessageAt: "2026-04-02T10:04:00.000Z" }),
      chat("answered", { latestUserMessageAt: "2026-04-02T10:00:00.000Z", latestRunCompletedAt: "2026-04-02T10:30:00.000Z" }),
    ];
    expect(ids(sortSettled(rows))).toEqual(["answered", "asked"]);
  });

  it("goes by what the person wrote, not what agents wrote in their name, and leaves the list it was given", () => {
    const rows = Object.freeze([
      chat("a"),
      chat("z"),
      chat("agent-posted", { latestUserAuthoredMessageAt: "2026-04-02T10:00:00.000Z", latestUserMessageAt: "2026-04-02T10:30:00.000Z" }),
      chat("person-wrote", { latestUserAuthoredMessageAt: "2026-04-02T10:10:00.000Z", latestUserMessageAt: "2026-04-02T10:10:00.000Z" }),
    ]);
    expect(ids(sortByLastMessage(rows))).toEqual(["person-wrote", "agent-posted", "z", "a"]);
    expect(rows[0].id).toBe("a");
  });

  it("keeps new and reopened chats above the order arranged by hand", () => {
    const rows = [
      chat("arranged-first", { activeOrderKey: "f" }),
      chat("new", { createdAt: "2026-04-05T11:00:00.000Z" }),
      chat("arranged-last", { createdAt: "2026-04-05T12:00:00.000Z", unsettledAt: "2026-04-05T13:00:00.000Z", activeOrderKey: "t" }),
      chat("reopened", { unsettledAt: "2026-04-05T12:00:00.000Z" }),
    ];
    expect(ids(sortActive(rows))).toEqual(["reopened", "new", "arranged-first", "arranged-last"]);
  });

  it("moves a chat between two others by writing to it alone", () => {
    const active = sortActive([
      chat("newer", { createdAt: "2026-04-05T12:00:00.000Z" }),
      chat("older", { createdAt: "2026-04-05T10:00:00.000Z" }),
      chat("moved"),
    ]);
    const steps = planDrop({ shelves: { ...none, active }, moved: ["moved"], to: "active", at: 1, now: new Date(NOW) });
    expect(steps).toEqual([{ id: "moved", change: { type: "moveActive", orderKey: expect.any(String) } }]);
    const after = active.map((one) => (one.id === "moved" ? applyChange(one, steps[0].change, NOW) : one));
    expect(ids(sortActive(after))).toEqual(["newer", "moved", "older"]);
  });

  it("gives keys to pinned chats that have none, so the order asked for is kept", () => {
    const pinned = ["a", "b", "c"].map((id, at) => chat(id, { pinnedAt: NOW, createdAt: `2026-04-01T0${9 - at}:00:00.000Z` }));
    const steps = planDrop({ shelves: { ...none, pinned }, moved: ["c"], to: "pinned", at: 0, now: new Date(NOW) });
    const after = steps.reduce((rows, step) => rows.map((one) => (one.id === step.id ? applyChange(one, step.change, NOW) : one)), pinned);
    expect(ids(sortPinned(after))).toEqual(["c", "a", "b"]);
  });

  it("leaves room between the keys however many chats there are", () => {
    for (const count of [1, 676]) {
      const keys = generateSpreadPinOrderKeys(count);
      expect(keys).toHaveLength(count);
      expect([...new Set(keys)].sort()).toEqual(keys);
      keys.forEach((after, at) => {
        const before = keys[at - 1] ?? null;
        const between = pinOrderKeyBetween(before, after);
        expect(between !== null && between < after && (before === null || between > before)).toBe(true);
      });
    }
  });
});
