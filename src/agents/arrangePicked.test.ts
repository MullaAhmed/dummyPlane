import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { arrangedLayoutOf, type Rect } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { isFoldedIn } from "@/canvas/strips";
import { nodesStore } from "@/store/nodes";
import { agentsArranged, arrangedElements, arrangesWholeCanvas, type ArrangeInput } from "./arrange";
import { arrangeWorkspace } from "./arrangeCanvas";
import { arrangeRecords, arrangeScene, FAMILY, LEAD, NOTES, PAIR } from "./arrangeFixture";
import { ARRANGE_LAYOUTS, type ArrangeLayout } from "./arrangeLayout";
import { anchorsOf } from "./attachments";
import { familiesSettled } from "./families";
import { isByHand } from "./familyLayout";
import { overlap } from "./groupLayout";
import { isPinned } from "./spawnLayout";
import { spawnLayoutOf } from "./spawnTree";
import { isWire } from "./wires";

/**
 * Arrange with several nodes picked (the user, 2026-12-30: "multip select and arrage should only arrange the selelcted and
 * its connected nodes and not all"): members of a group picked used to tidy the whole group.
 */

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));
type Scene = readonly ExcalidrawElement[];
let scene: Scene = [];
vi.mock("./sceneAccess", () => ({ sceneAccess: () => ({ shown: false, elements: () => scene, write: (next: Scene) => void (scene = next) }) }));

const W = 720;
const H = 440;
const node = (id: string, x: number, y: number, frameId: string | null = "g", fields: Record<string, unknown> = {}) =>
  ({ id, type: "embeddable", x, y, width: W, height: H, isDeleted: false, frameId, version: 1, link: `dummyplane://terminal/${id}`, customData: { kind: "terminal" }, ...fields }) as unknown as ExcalidrawElement;
const frame = (id: string, x: number, y: number, width: number, height: number, layout?: ArrangeLayout) =>
  ({ id, type: "frame", x, y, width, height, isDeleted: false, frameId: null, version: 1, customData: { dummyplane: { kind: "group", role: "general", pantheon: "olympus" }, ...(layout ? { arranged: layout } : {}) } }) as unknown as ExcalidrawElement;
const output = (id: string, of: string, x: number, y: number, frameId: string | null = "g") =>
  node(id, x, y, frameId, { width: 560, height: 300, link: `dummyplane://output/${id}`, customData: { kind: "output", attachedTo: of } });
const note = (id: string, of: string, x: number, y: number) =>
  node(id, x, y, null, { width: 280, height: 200, link: `dummyplane://note/${id}`, customData: { kind: "note", note: { of, x: "right", dx: 16, y: "top", dy: 0 } } });

const get = (of: Scene, id: string) => of.find((e) => e.id === id)!;
const rect = (e: Rect): Rect => ({ x: Math.round(e.x), y: Math.round(e.y), width: Math.round(e.width), height: Math.round(e.height) });
const input = (elements: Scene, only: readonly string[], rest: Partial<ArrangeInput> = {}): ArrangeInput => ({
  elements,
  parentOf: () => null,
  isMinimized: () => false,
  attachedTo: anchorsOf(elements),
  clearTreeMarks: true,
  only,
  ...rest,
});
const inside = (e: Rect, f: Rect) => e.x >= f.x - 0.5 && e.y >= f.y - 0.5 && e.x + e.width <= f.x + f.width + 0.5 && e.y + e.height <= f.y + f.height + 0.5;
/** No two of the nodes shown on each other, and each group holding its own. */
function clear(of: Scene) {
  const shown = of.filter((e) => !e.isDeleted && nodeKindOf(e) !== null && !isFoldedIn(e));
  shown.forEach((a, i) => shown.slice(i + 1).forEach((b) => expect(overlap(a, b), `${a.id} on ${b.id}`).toBe(0)));
  for (const e of shown) if (e.frameId) expect(inside(e, get(of, e.frameId)), `${e.id} in ${e.frameId}`).toBe(true);
}

/** Six terminals of one group, out of line, and one outside. */
const six = (layout?: ArrangeLayout) => [
  node("m1", 40, 60),
  node("m2", 900, 160),
  node("m3", 1800, 90),
  node("m4", 60, 800),
  node("m5", 1000, 900),
  node("m6", 1900, 760),
  frame("g", 0, 0, 2800, 1500, layout),
  node("far", 5000, 5000, null),
];

describe("some members of a group picked", () => {
  for (const layout of ARRANGE_LAYOUTS) {
    for (const scope of ["auto", "selection"] as const) {
      it(`lays out those alone, the others exactly where they were (${layout}, ${scope})`, () => {
        for (const only of [["m2", "m5"], ["m1", "m3", "m4"], ["m1", "m2", "m3", "m4", "m5"]]) {
          const before = six();
          const result = arrangedElements(input(before, only, { layout, scope }));
          expect(arrangesWholeCanvas(input(before, only, { layout, scope }))).toBe(false);
          const after: Scene = result?.elements ?? before;
          for (const e of before) if (e.type !== "frame" && !only.includes(e.id)) expect(get(after, e.id), `${only.join()}: ${e.id}`).toBe(e);
          clear(after);
          // A second press moves nothing.
          expect(arrangedElements(input(after, only, { layout, scope })), only.join()).toBeNull();
        }
      });
    }
  }

  it("lines them up from where they stood", () => {
    const before = six();
    const row = arrangedElements(input(before, ["m2", "m3"], { layout: "row" }))!.elements;
    expect([get(row, "m2").x, get(row, "m2").y, get(row, "m3").y]).toEqual([900, 90, 90]);
    const column = arrangedElements(input(before, ["m2", "m5"], { layout: "column" }))!.elements;
    expect(get(column, "m5").x).toBe(get(column, "m2").x);
  });

  it("is the group's Arrange with one member picked, or all of them", () => {
    const whole = arrangedElements(input(six(), ["g"], { layout: "row" }))!.elements.map(rect);
    expect(arrangedElements(input(six(), ["m2"], { layout: "row" }))!.elements.map(rect)).toEqual(whole);
    expect(arrangedElements(input(six(), ["m1", "m2", "m3", "m4", "m5", "m6"], { layout: "row" }))!.elements.map(rect)).toEqual(whole);
  });

  it("takes along what hangs from them: quick notes, outputs, sub-agents; never who opened them, nor another's", () => {
    const parents: Record<string, string> = { m2: "m1", m5: "m1", kid: "m5" };
    const parentOf = (id: string) => parents[id] ?? null;
    const before = [...six().slice(0, 5), node("kid", 1900, 900), output("o5", "m5", 1000, 1500), output("o4", "m4", 60, 1500), frame("g", 0, 0, 3000, 2000), note("n2", "m2", 1636, 160), note("n3", "m3", 2536, 90)];
    for (const layout of ARRANGE_LAYOUTS) {
      const after = arrangedElements(input(before, ["m2", "m5"], { layout, parentOf }))!.elements;
      for (const id of ["m1", "m3", "m4", "o4", "n3"]) expect(get(after, id), `${layout}: ${id}`).toBe(get(before, id));
      const from = (a: string, b: string, of: Scene) => ({ x: get(of, b).x - get(of, a).x, y: get(of, b).y - get(of, a).y });
      expect(from("m2", "n2", after), layout).toEqual(from("m2", "n2", before));
      expect(from("m5", "kid", after), layout).toEqual(from("m5", "kid", before));
      expect(overlap(get(after, "o5"), get(after, "m5"))).toBe(0);
      clear(after);
    }
  });

  it("leaves the sub-agents of a picked agent that are not picked, when some of them are", () => {
    const parentOf = (id: string) => (id !== "m1" && /^m/.test(id) ? "m1" : null);
    const before = six();
    const after = arrangedElements(input(before, ["m1", "m2", "m5"], { layout: "column", parentOf }))!.elements;
    for (const id of ["m3", "m4", "m6", "far"]) expect(get(after, id), id).toBe(get(before, id));
    clear(after);
  });

  it("grows the frame to hold them, never shrinks it", () => {
    const before = six();
    const after = arrangedElements(input(before, ["m1", "m2", "m3", "m4"], { layout: "row" }))!.elements;
    expect(get(after, "g").width).toBeGreaterThan(2800);
    expect(get(after, "g").height).toBeGreaterThanOrEqual(1500);
    for (const id of ["m5", "m6", "far"]) expect(get(after, id), id).toBe(get(before, id));
  });

  it("goes where the frame reaches nothing around it: inside it as it is, else where it grows over nothing", () => {
    // A column of three with room at its left, a neighbour close at the right: m1 and m3 in a row fit under m2, inside.
    const column = () => [node("lead", 40, 60), node("m1", 1200, 60), node("m2", 1200, 560), node("m3", 1200, 1060), frame("g", 0, 0, 1960, 1560), node("right", 2056, 0, null)];
    const inside = arrangedElements(input(column(), ["m1", "m3"], { layout: "row" }))!.elements;
    expect(rect(get(inside, "g"))).toEqual({ x: 0, y: 0, width: 1960, height: 1560 });
    for (const id of ["lead", "m2", "right"]) expect(get(inside, id), id).toEqual(column().find((e) => e.id === id));
    clear(inside);
    // No room inside: down, where nothing stands.
    const tight = () => [node("m1", 40, 60), node("m2", 792, 60), node("m3", 40, 560), node("m4", 792, 560), frame("g", 0, 0, 1552, 1040), node("right", 1648, 0, null)];
    const down = arrangedElements(input(tight(), ["m1", "m4"], { layout: "column" }))!.elements;
    expect(get(down, "g").width).toBe(1552);
    expect(get(down, "g").height).toBeGreaterThan(1040);
    for (const id of ["m2", "m3", "right"]) expect(get(down, id), id).toEqual(tight().find((e) => e.id === id));
    clear(down);
  });

  it("makes room for the frame, as a group's Arrange does, only where it can grow nowhere else", () => {
    const before = [node("m1", 40, 60), node("m2", 792, 60), node("m3", 40, 560), node("m4", 792, 560), frame("g", 0, 0, 1552, 1040), node("right", 1648, 0, null), node("under", 0, 1136, null)];
    const after = arrangedElements(input(before, ["m1", "m4"], { layout: "column" }))!.elements;
    for (const id of ["m2", "m3"]) expect(get(after, id), id).toBe(get(before, id));
    for (const id of ["right", "under"]) expect(overlap(get(after, "g"), get(after, id)), id).toBe(0);
    clear(after);
  });
});

describe("members of several groups picked, or of a group and loose nodes", () => {
  const two = () => [...six(), node("k1", 40, 6060, "h"), node("k2", 900, 6200, "h"), node("k3", 1800, 6060, "h"), frame("h", 0, 6000, 2700, 800), node("a", 9000, 0, null), node("b", 9900, 300, null), node("c", 9000, 3000, null)];

  it("lays each lot out where it stands, and nothing else", () => {
    const before = two();
    const only = ["m1", "m2", "k1", "k2", "a", "b"];
    const after = arrangedElements(input(before, only, { layout: "row" }))!.elements;
    for (const e of before) if (e.type !== "frame" && !only.includes(e.id)) expect(get(after, e.id), e.id).toBe(e);
    for (const [one, other] of [["m1", "m2"], ["k1", "k2"], ["a", "b"]]) expect(get(after, one).y, one).toBe(get(after, other).y);
    clear(after);
  });

  it("takes a group picked by all its members as one block of the selection", () => {
    const before = two();
    const byMembers = arrangedElements(input(before, ["k1", "k2", "k3", "a"], { layout: "row" }))!.elements;
    expect(byMembers.map(rect)).toEqual(arrangedElements(input(before, ["h", "a"], { layout: "row" }))!.elements.map(rect));
    for (const id of ["m1", "m2", "g", "c"]) expect(get(byMembers, id), id).toBe(get(before, id));
  });

  it("names the agents it lays out, for their work alone to be gathered first", () => {
    expect(agentsArranged(input(two(), ["m1", "m2", "a", "b"])).sort()).toEqual(["a", "b", "m1", "m2"]);
    expect(agentsArranged(input(two(), ["m1", "m2"])).sort()).toEqual(["m1", "m2"]);
  });
});

describe("a family's group, as the app arranges it", () => {
  const opened = () => familiesSettled(arrangeScene());
  beforeEach(() => nodesStore.setState({ nodes: arrangeRecords() } as never));
  const press = (from: Scene, only: readonly string[], layout: ArrangeLayout) => {
    scene = from;
    return arrangeWorkspace("w", { only, layout, undoable: true });
  };

  it("moves the sub-agents picked, with their notes, in every layout, and none of the rest", () => {
    for (const layout of ARRANGE_LAYOUTS) {
      const before = opened().map((e) => (e.id === "s2" ? ({ ...e, x: e.x + 37, y: e.y + 21 } as ExcalidrawElement) : e));
      press(before, ["s1", "s2"], layout);
      for (const e of before) {
        if (isWire(e) || ["s1", "s2", "n-s1", FAMILY, PAIR, "p1", "p2", "n-p1", "solo", "alone", "n-solo"].includes(e.id)) continue;
        expect(rect(get(scene, e.id)), `${layout}: ${e.id}`).toEqual(rect(e));
      }
      const link = (of: Scene) => ({ x: get(of, "n-s1").x - get(of, NOTES["n-s1"]).x, y: get(of, "n-s1").y - get(of, NOTES["n-s1"]).y });
      expect(link(scene), layout).toEqual(link(before));
      clear(scene);
    }
  });

  it("keeps them there when the family is laid out again, as after a drag", () => {
    press(opened(), ["s1", "s2"], "row");
    const picked = ["s1", "s2"].map((id) => get(scene, id));
    expect(picked.map((e) => [isPinned(e), isByHand(e)])).toEqual([[true, true], [true, true]]);
    const again = spawnLayoutOf(scene, LEAD) ?? scene;
    for (const e of picked) expect(rect(get(again, e.id)), e.id).toEqual(rect(e));
  });

  it("makes the layout the group's own Arrange gave it give way", () => {
    press(opened(), [FAMILY], "columns-2");
    expect(arrangedLayoutOf(get(scene, FAMILY))).toBe("columns-2");
    const before = scene;
    press(before, ["s1", "s5"], "row");
    expect(arrangedLayoutOf(get(scene, FAMILY))).toBeNull();
    for (const id of [LEAD, "s2", "out", "board"]) expect(rect(get(scene, id)), id).toEqual(rect(get(before, id)));
  });
});
