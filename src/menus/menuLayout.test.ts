// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { fitRing, loadMenuLayout, menuLayoutStore, readLayouts, resetAllMenus, resetMenu, resolveList, resolveRing, ringOf, setMenuLayout } from "./menuLayout";
import { menuDef, type MenuDef } from "./menus";

vi.mock("@excalidraw/excalidraw", () => ({}));

let stored: unknown;
let writes: unknown[];
beforeEach(() => {
  stored = null;
  writes = [];
  menuLayoutStore.setState({ layouts: {}, loaded: false });
  mockIPC((cmd, args) => {
    if (cmd === "get_setting") return stored;
    if (cmd === "set_setting") {
      writes.push((args as { value: unknown }).value);
      stored = (args as { value: unknown }).value;
    }
  });
});
afterEach(() => clearMocks());

const ring: MenuDef = {
  id: "ring.terminal",
  kind: "ring",
  ring: ["a", "b", "c", "d", "e", "f", "g"],
  more: ["h", "i"],
  sections: [],
  pool: [{ key: "x" }],
  locks: {},
  known: [],
};
const list: MenuDef = {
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

describe("a ring's layout", () => {
  it("is the default with none saved, the pool hidden", () => {
    expect(resolveRing(ring)).toEqual({ ring: ["a", "b", "c", "d", "e", "f", "g"], more: ["h", "i"], hidden: ["x"] });
  });

  it("drops a hidden chip and keeps the rest in place, the count following", () => {
    const out = resolveRing(ring, { ring: ["a", "c", "d", "e", "f", "g"], more: ["h", "i"], hidden: ["b"] });
    expect(out.ring).toEqual(["a", "c", "d", "e", "f", "g"]);
    expect(out.hidden).toEqual(["b", "x"]);
  });

  it("pins an entry of More onto the ring, and holds a ring of 7 and More: what does not fit goes to More's front", () => {
    const out = resolveRing(ring, { ring: ["h", "a", "b", "c", "d", "e", "f", "g"], more: ["i"], hidden: [] });
    expect(out.ring).toEqual(["h", "a", "b", "c", "d", "e", "f"]);
    expect(out.more).toEqual(["g", "i"]);
    // With More empty the ring holds 8.
    expect(fitRing({ ring: ["a", "b", "c", "d", "e", "f", "g", "h"], more: [], hidden: [] }).ring).toHaveLength(8);
  });

  it("shows an entry of the pool when the person puts it on the ring", () => {
    expect(resolveRing(ring, { ring: ["x", "a"], more: [], hidden: [] }).ring).toContain("x");
  });

  it("drops the keys that no longer exist and merges a new default after its predecessor, in its tier", () => {
    const newer: MenuDef = { ...ring, ring: ["a", "b", "n", "c", "d", "e", "f"], more: ["h", "m", "i"] };
    const out = resolveRing(newer, { ring: ["b", "a", "c", "gone"], more: ["i", "h"], hidden: ["d"] });
    // The person's order stands; the new default n goes after b, its nearest predecessor still present.
    expect(out.ring.slice(0, 3)).toEqual(["b", "n", "a"]);
    expect(out.ring).not.toContain("gone");
    expect(out.ring).toContain("n");
    expect(out.ring.indexOf("n")).toBe(out.ring.indexOf("b") + 1);
    // e and f were not mentioned: they come back where the default puts them.
    expect(out.ring).toEqual(expect.arrayContaining(["e", "f"]));
    expect(out.more).toEqual(expect.arrayContaining(["m"]));
    expect(out.hidden).toContain("d");
  });

  it("sends a new default to More when the ring is full", () => {
    const grown: MenuDef = { ...ring, ring: ["a", "b", "c", "d", "e", "f", "g", "n"], more: ["h"] };
    const out = resolveRing(grown, { ring: ["a", "b", "c", "d", "e", "f", "g"], more: ["h"], hidden: [] });
    expect(out.ring).toHaveLength(7);
    expect(out.more).toContain("n");
  });
});

describe("a list menu's layout", () => {
  it("is the default with none saved", () => {
    expect(resolveList(list)).toEqual({ pinned: [], sections: [{ id: "one", keys: ["a", "b", "c"] }, { id: "two", keys: ["d", "e"] }], hidden: ["x"] });
  });

  it("puts a pinned row first, out of its section, and hides a hidden one", () => {
    const out = resolveList(list, { pinned: ["c"], order: [], hidden: ["b"] });
    expect(out.pinned).toEqual(["c"]);
    expect(out.sections[0].keys).toEqual(["a"]);
    expect(out.hidden).toContain("b");
  });

  it("keeps a row's order inside its section, sections in their order", () => {
    const out = resolveList(list, { pinned: [], order: ["c", "a", "b", "e", "d"], hidden: [] });
    expect(out.sections.map((s) => s.keys)).toEqual([["c", "a", "b"], ["e", "d"]]);
  });

  it("never hides a locked row, even when the saved layout says so", () => {
    const out = resolveList(list, { pinned: [], order: [], hidden: ["e", "a"] });
    expect(out.sections[1].keys).toContain("e");
    expect(out.hidden).not.toContain("e");
    expect(out.sections[0].keys).not.toContain("a");
  });

  it("shows an entry of the pool in its section when the person puts it in the menu", () => {
    const out = resolveList(list, { pinned: [], order: ["d", "x", "e"], hidden: [] });
    expect(out.sections[1].keys).toEqual(["d", "x", "e"]);
    expect(out.hidden).not.toContain("x");
  });

  it("merges a new default row where the default puts it", () => {
    const newer: MenuDef = { ...list, sections: [{ id: "one", keys: ["a", "n", "b", "c"] }, list.sections[1]!] };
    const out = resolveList(newer, { pinned: [], order: ["c", "b", "a"], hidden: [] });
    // n follows its nearest default predecessor still present, a, which the person put last.
    expect(out.sections[0].keys).toEqual(["c", "b", "a", "n"]);
  });
});

describe("the saved layouts", () => {
  it("are read by menu and key, unknown ones dropped, and nothing of a wrong version or shape kept", () => {
    const real = menuDef("ring.canvas");
    const raw = { version: 1, menus: { "ring.canvas": { ring: [real.ring[1], "gone"], more: [], hidden: [real.ring[0]] }, "menu.nowhere": { pinned: ["a"] } } };
    expect(readLayouts(raw)).toEqual({ "ring.canvas": { ring: [real.ring[1]], more: [], hidden: [real.ring[0]] } });
    expect(readLayouts({ version: 2, menus: {} })).toEqual({});
    expect(readLayouts("garbage")).toEqual({});
    expect(readLayouts(null)).toEqual({});
  });

  it("drop Compose a group from a canvas ring saved while it was offered: the ring keeps its other places, with no hole", () => {
    const real = menuDef("ring.canvas");
    const saved = { version: 1, menus: { "ring.canvas": { ring: [real.ring[0], "group.compose", real.ring[1]], more: ["group.compose"], hidden: [] } } };
    const layouts = readLayouts(saved);
    expect(layouts["ring.canvas"]).toEqual({ ring: [real.ring[0], real.ring[1]], more: [], hidden: [] });
    const ring = ringOf("ring.canvas", layouts);
    expect([...ring.ring, ...ring.more, ...ring.hidden]).not.toContain("group.compose");
    expect(ring.ring.slice(0, 2)).toEqual([real.ring[0], real.ring[1]]);
  });

  it("are saved by menu, read back at boot, and reset by one menu or all", async () => {
    const id = "ring.canvas";
    const first = menuDef(id).ring[0]!;
    await setMenuLayout(id, { ring: menuDef(id).ring.slice(1), more: [], hidden: [first] });
    expect(writes[writes.length - 1]).toEqual({ version: 1, menus: { [id]: { ring: menuDef(id).ring.slice(1), more: [], hidden: [first] } } });
    expect(ringOf(id).hidden).toContain(first);
    // Boot reads it again.
    menuLayoutStore.setState({ layouts: {} });
    await loadMenuLayout();
    expect(menuLayoutStore.getState().loaded).toBe(true);
    expect(ringOf(id).ring).not.toContain(first);
    await resetMenu(id);
    expect(writes[writes.length - 1]).toBeNull();
    expect(ringOf(id).ring).toContain(first);
    await setMenuLayout(id, { ring: [], more: [], hidden: [] });
    await resetAllMenus();
    expect(menuLayoutStore.getState().layouts).toEqual({});
  });

  it("keep the defaults when the stored value cannot be read", async () => {
    stored = { version: 9 };
    await loadMenuLayout();
    expect(menuLayoutStore.getState().layouts).toEqual({});
    expect(menuLayoutStore.getState().loaded).toBe(true);
  });
});
