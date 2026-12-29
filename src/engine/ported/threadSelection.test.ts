/*
 * Cases ported from upstream v0.1.16, apps/web/src/threadSelectionStore.test.ts and the sweep cases of
 * apps/web/src/components/Sidebar.logic.test.ts, rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { keepListed, noSelection, rangeTo, sweep, toggle, type Selection } from "../manage/select";

const order = ["a", "b", "c", "d", "e"];
const picked = (selection: Selection) => [...selection.ids].sort();

describe("picking several chats", () => {
  it("picks the same ones by adding one at a time or by a range from the open chat", () => {
    expect(picked(toggle(toggle(noSelection, "c", "b"), "d", "b"))).toEqual(["b", "c", "d"]);
    expect(picked(rangeTo(noSelection, "d", order, "b"))).toEqual(["b", "c", "d"]);
  });

  it("keeps what was picked outside a range", () => {
    const two = toggle(toggle(noSelection, "a"), "b");
    expect(picked(rangeTo(two, "d", order))).toEqual(["a", "b", "c", "d"]);
  });

  it("does not pick again a chat that was taken out", () => {
    const out = toggle(toggle(noSelection, "e", "a"), "e", "a");
    expect(picked(rangeTo(out, "c", order, "a"))).toEqual(["a", "c"]);
  });

  it("lets go of what left the list", () => {
    const some = toggle(toggle(noSelection, "a"), "x");
    expect(keepListed(some, order)).toEqual({ ids: new Set(["a"]), anchor: null });
  });

  it("applies a row's action to the rows dragged over, leaving out those it cannot change", () => {
    const can = (id: string) => id !== "e";
    expect(sweep(order, "c", "e", can)).toEqual(["c", "d"]);
    expect(sweep(order, "e", "c", can)).toEqual(["c", "d"]);
    expect(sweep(order, "gone", "a", can)).toEqual([]);
  });
});
