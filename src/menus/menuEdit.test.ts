// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { hideRingKey, hideRow, isDefault, isDefaultRing, moveRingKey, moveRow, moveToMore, pinRow, pinToRing, ringRoom, showRingKey, showRow, toSaved, unpinRow, type RingStep } from "./menuEdit";
import { resolveList, resolveRing, type SavedRing } from "./menuLayout";
import type { MenuDef } from "./menus";

vi.mock("@excalidraw/excalidraw", () => ({}));

const def: MenuDef = {
  id: "menu.terminal",
  kind: "list",
  ring: [],
  more: [],
  sections: [
    { id: "one", keys: ["a", "b", "c"] },
    { id: "two", keys: ["d", "e"] },
  ],
  pool: [{ key: "x", section: "two" }],
  locks: { e: "Always here" },
  known: [],
};
const start = () => resolveList(def);
/** Applies a step the way Settings does: the saved layout it gives is what the menu then is. */
const then = (saved: ReturnType<typeof toSaved> | null) => resolveList(def, saved ?? undefined);

describe("editing a list menu", () => {
  it("hides a row, never a locked one, and shows it again where the default has it", () => {
    const hidden = then(hideRow(def, start(), "b"));
    expect(hidden.sections[0].keys).toEqual(["a", "c"]);
    expect(hidden.hidden).toContain("b");
    expect(hideRow(def, start(), "e")).toBeNull();
    const back = then(showRow(def, hidden, "b"));
    expect(back.sections[0].keys).toEqual(["a", "b", "c"]);
  });

  it("shows a row of the pool at the end of its section", () => {
    const shown = then(showRow(def, start(), "x"));
    expect(shown.sections[1].keys).toEqual(["d", "e", "x"]);
    expect(shown.hidden).not.toContain("x");
  });

  it("pins a row to the top, and unpins it back to its place", () => {
    const pinned = then(pinRow(start(), "c"));
    expect(pinned.pinned).toEqual(["c"]);
    expect(pinned.sections[0].keys).toEqual(["a", "b"]);
    expect(pinRow(pinned, "c")).toBeNull();
    const back = then(unpinRow(def, pinned, "c"));
    expect(back.pinned).toEqual([]);
    expect(back.sections[0].keys).toEqual(["a", "b", "c"]);
  });

  it("moves a row one place within its section or the Pinned block, and refuses past an end", () => {
    const down = then(moveRow(start(), "a", 1));
    expect(down.sections[0].keys).toEqual(["b", "a", "c"]);
    expect(moveRow(start(), "a", -1)).toBeNull();
    expect(moveRow(start(), "e", 1)).toBeNull();
    const pinned = then(pinRow(pinRow(start(), "a")! && then(pinRow(start(), "a")), "b"));
    expect(then(moveRow(pinned, "b", -1)).pinned).toEqual(["b", "a"]);
  });

  it("knows a layout that says the default", () => {
    expect(isDefault(def, toSaved(start()))).toBe(true);
    expect(isDefault(def, hideRow(def, start(), "b")!)).toBe(false);
  });
});

describe("editing a ring", () => {
  const ringDef: MenuDef = {
    id: "ring.terminal",
    kind: "ring",
    ring: ["a", "b", "c", "d", "e", "f", "g"],
    more: ["m1", "m2"],
    sections: [],
    pool: [{ key: "x" }],
    locks: {},
    known: [],
  };
  const ring = (saved?: SavedRing) => resolveRing(ringDef, saved);
  /** Applies a step the way Settings does: what it saves is what the ring then is. */
  const apply = (step: RingStep) => (step && "saved" in step ? resolveRing(ringDef, step.saved) : null);

  it("holds 8 places, or 7 and More while More holds anything", () => {
    expect([ringRoom([]), ringRoom(["m"])]).toEqual([8, 7]);
  });

  it("hides a chip of the ring or of More, and shows it again on the ring when there is room, else in More", () => {
    const hidden = apply(hideRingKey(ring(), "c"))!;
    expect(hidden.ring).toEqual(["a", "b", "d", "e", "f", "g"]);
    expect(hidden.hidden).toContain("c");
    const back = apply(showRingKey(hidden, "c"))!;
    expect(back.ring).toEqual(["a", "b", "d", "e", "f", "g", "c"]);
    // A full ring (7 and More) sends it to More.
    const full = apply(showRingKey(ring(), "x"))!;
    expect(full.more).toEqual(["m1", "m2", "x"]);
    expect(apply(hideRingKey(ring(), "m1"))!.more).toEqual(["m2"]);
    expect(hideRingKey(ring(), "x")).toBeNull();
  });

  it("pins a chip of More onto the ring while there is room, and refuses past 7 and More", () => {
    expect(pinToRing(ring(), "m1")).toEqual({ refused: "full" });
    const room = apply(hideRingKey(ring(), "g"))!;
    const pinned = apply(pinToRing(room, "m1"))!;
    expect(pinned.ring).toEqual(["a", "b", "c", "d", "e", "f", "m1"]);
    expect(pinned.more).toEqual(["m2"]);
    // The last of More pinned: More is gone and the ring may hold 8.
    const one = apply(moveToMore(apply(hideRingKey(ring(), "m2"))!, "g"))!;
    expect(one.more).toEqual(["m1", "g"]);
    expect(apply(pinToRing(apply(hideRingKey(ring(), "m2"))!, "m1"))).toMatchObject({ ring: ["a", "b", "c", "d", "e", "f", "g", "m1"], more: [] });
    expect(pinToRing(ring(), "a")).toBeNull();
  });

  it("pins a hidden chip, the pool's included, and moves one of the ring to More", () => {
    const room = apply(hideRingKey(ring(), "g"))!;
    expect(apply(pinToRing(room, "x"))!.ring).toContain("x");
    expect(pinToRing(ring(), "x")).toEqual({ refused: "full" });
    expect(apply(moveToMore(ring(), "b"))).toMatchObject({ ring: ["a", "c", "d", "e", "f", "g"], more: ["m1", "m2", "b"] });
    expect(moveToMore(ring(), "m1")).toBeNull();
  });

  it("moves a chip one place along the ring or along More, never past an end", () => {
    expect(apply(moveRingKey(ring(), "b", -1))!.ring.slice(0, 2)).toEqual(["b", "a"]);
    expect(apply(moveRingKey(ring(), "m1", 1))!.more).toEqual(["m2", "m1"]);
    expect(moveRingKey(ring(), "a", -1)).toBeNull();
    expect(moveRingKey(ring(), "m2", 1)).toBeNull();
  });

  it("knows a layout that says the default: nothing to keep", () => {
    expect(isDefaultRing(ringDef, { ring: [...ringDef.ring], more: [...ringDef.more], hidden: ["x"] })).toBe(true);
    expect(isDefaultRing(ringDef, apply(hideRingKey(ring(), "a")) ? { ...ring(), hidden: ["a", "x"], ring: ringDef.ring.slice(1) } : ring())).toBe(false);
  });
});
