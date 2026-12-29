/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/olderSettledThreads.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { buildList, SETTLED_PAGE } from "../manage/list";
import { chat, ids, NOW } from "./engineRow";

/** `s-24` settled last. Made in the test: reading a row is part of what is tried. */
const many = () => Array.from({ length: 25 }, (_, n) => chat(`s-${n}`, { settledOverride: "settled", settledAt: new Date(Date.UTC(2026, 3, 1, 0, n)).toISOString() }));

describe("a long list of settled chats", () => {
  it("shows the newest and says how many more there are", () => {
    const list = buildList(many(), { now: NOW });
    expect(list.settled).toHaveLength(SETTLED_PAGE);
    expect(list.settled[0].id).toBe("s-24");
    expect(list.olderSettled).toBe(25 - SETTLED_PAGE);
  });

  it("keeps the open chat in sight though it is further down", () => {
    const list = buildList(many(), { now: NOW, openId: "s-0" });
    expect(list.settled).toHaveLength(SETTLED_PAGE + 1);
    expect(list.settled[SETTLED_PAGE].id).toBe("s-0");
    expect(list.olderSettled).toBe(4);
  });

  it("shows more on demand, in the same order", () => {
    const more = buildList(many(), { now: NOW, settledShown: 40 });
    expect(more.settled).toHaveLength(25);
    expect(more.olderSettled).toBe(0);
    expect(ids(more.settled).slice(0, SETTLED_PAGE)).toEqual(ids(buildList(many(), { now: NOW }).settled));
  });
});
