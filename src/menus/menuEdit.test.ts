// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { hideRow, isDefault, moveRow, pinRow, showRow, toSaved, unpinRow } from "./menuEdit";
import { resolveList } from "./menuLayout";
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
