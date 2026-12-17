import { describe, expect, it } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { boxOfElements, drawingMembers } from "@/canvas/drawings";
import { NODE_SIZE, toStoredKind, type NodeKind } from "@/canvas/nodeElement";
import { arrangedElements, type ArrangeInput } from "./arrange";
import { ARRANGE_LAYOUTS, columnHeightsOf, type ArrangeLayout } from "./arrangeLayout";
import { anchorsOf } from "./attachments";
import { MAX_ROWS, NODE_GAP, overlap } from "./groupLayout";

/**
 * Arrange lays out everything an agent made, in every layout but the tree (the user, 2026-12-18: "quick notes stay near
 * terminals but all the other nodes need to adhere to arrange settings"): an output, a board, any other node attached to a
 * terminal and a drawing it drew are each a piece of a group's grid (a block on the canvas), right after their agent in the
 * layout's order. A quick note stays beside its terminal. Kept with their agent as before: in the tree layout, what the user
 * dragged by hand (`byHand`), and the work of an agent laid out in one piece with a sub-agent (the canvas's Arrange).
 */

const element = (id: string, type: string, x: number, y: number, width: number, height: number, fields: Record<string, unknown> = {}) =>
  ({ id, type, x, y, width, height, angle: 0, isDeleted: false, frameId: null, groupIds: [], version: 1, ...fields }) as unknown as ExcalidrawElement;

const node = (id: string, kind: NodeKind, x: number, y: number, fields: Record<string, unknown> = {}, data: Record<string, unknown> = {}) =>
  element(id, "embeddable", x, y, NODE_SIZE[kind].width, NODE_SIZE[kind].height, {
    link: `dummyplane://${toStoredKind(kind)}/${id}`,
    customData: { kind: toStoredKind(kind), ...data },
    ...fields,
  });

const terminal = (id: string, x: number, y: number, fields: Record<string, unknown> = {}) => node(id, "terminal", x, y, fields);
/** An output or a board `agent` made, wherever it stands (`attachedTo`, as open_board marks a board). */
const made = (kind: "output" | "kanban", id: string, x: number, y: number, agent: string, fields: Record<string, unknown> = {}, data: Record<string, unknown> = {}) =>
  node(id, kind, x, y, fields, { attachedTo: agent, ...data });
/** A quick note kept beside `host` (16 right of it, tops level), standing at (x, y) in no frame. */
const note = (id: string, host: string, x: number, y: number) => node(id, "note", x, y, {}, { note: { of: host, x: "right", dx: 16, y: "top", dy: 0 } });
const group = (id: string, x: number, y: number, width: number, height: number, info: Record<string, unknown> = {}) =>
  element(id, "frame", x, y, width, height, { customData: { dummyplane: { kind: "group", role: "general", pantheon: "olympus", ...info } } });
/** What `agent` drew (draw): a shape and a label in it, one Excalidraw group whose id is the drawing's own, all marked. */
const drawn = (id: string, x: number, y: number, agent: string, fields: Record<string, unknown> = {}) => {
  const marked = { groupIds: [id], customData: { dummyplane: { kind: "drawing", drawing: id, drawnBy: agent } }, ...fields };
  return [element(`${id}-box`, "rectangle", x, y, 300, 180, marked), element(`${id}-text`, "text", x + 20, y + 20, 200, 30, { containerId: null, ...marked })];
};

const input = (elements: ExcalidrawElement[], rest: Partial<ArrangeInput> = {}): ArrangeInput => ({
  elements,
  parentOf: () => null,
  isMinimized: () => false,
  attachedTo: anchorsOf(elements),
  aspect: 16 / 10,
  ...rest,
});

type Result = ReturnType<typeof arrangedElements>;
/** A result, or a scene as it stands (just its elements). */
type Scene = { elements: readonly ExcalidrawElement[] } | null;
type Arranger = (elements: ExcalidrawElement[], layout: ArrangeLayout) => Result;
/** The group's own Arrange (its ring, or the group selected: "g"), and the canvas's. */
const byGroup: Arranger = (elements, layout) => arrangedElements(input(elements, { only: ["g"], layout, clearTreeMarks: layout !== "tree" }));
const byCanvas: Arranger = (elements, layout) => arrangedElements(input(elements, { layout }));
const ways: [string, Arranger][] = [
  ["a group's Arrange", byGroup],
  ["the canvas's Arrange", byCanvas],
];

const get = (result: { elements: readonly ExcalidrawElement[] } | null, id: string) => result!.elements.find((e) => e.id === id)!;
const rect = (e: ExcalidrawElement) => ({ x: e.x, y: e.y, width: e.width, height: e.height });
const inside = (inner: ReturnType<typeof rect>, outer: ReturnType<typeof rect>) =>
  inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;
/** The box of a node, or of the drawing "d" (all its elements). */
const boxOf = (result: Scene, id: string) => (id === "d" ? boxOfElements(drawingMembers(result!.elements, "d")) : rect(get(result, id)));
const near = (actual: number, expected: number, what: string) => expect(Math.abs(actual - expected), `${what}: ${actual} vs ${expected}`).toBeLessThanOrEqual(0.5);

const TERMINAL = NODE_SIZE.terminal;

const layouts = ARRANGE_LAYOUTS.filter((layout) => layout !== "tree");

describe.each(layouts.flatMap((layout) => ways.map(([name, arrange]) => [layout, name, arrange] as const)))(
  "layout %s, %s: what an agent made is a piece of its own, after it",
  (layout, _name, arrange) => {
    // Group g: a, then b far under it; a's output and drawing and b's board scattered in the frame (o before d in column
    // order), a's quick note beside it, out of the frame.
    const scene = () => [
      terminal("a", 40, 60, { frameId: "g" }),
      terminal("b", 40, 700, { frameId: "g" }),
      made("output", "o", 1500, 100, "a", { frameId: "g" }),
      ...drawn("d", 1500, 700, "a", { frameId: "g" }),
      made("kanban", "k", 2300, 300, "b", { frameId: "g" }),
      note("n", "a", 40 + TERMINAL.width + 16, 60),
      group("g", 0, 0, 3000, 1400),
    ];

    it("lays [a, its output, its drawing, b, its board] in the layout's columns", () => {
      const result = arrange(scene(), layout);
      expect(result).not.toBeNull();
      const sequence = ["a", "o", "d", "b", "k"];
      let next = 0;
      const columns = columnHeightsOf(sequence.length, layout, MAX_ROWS).map((rows) => {
        const column = sequence.slice(next, next + rows);
        next += rows;
        return column;
      });
      const top = boxOf(result, "a").y;
      columns.forEach((column, c) => {
        const first = boxOf(result, column[0]);
        // Every column starts at the same top, and the columns go left to right.
        near(first.y, top, `${column[0]} top`);
        if (c > 0) expect(first.x, `column ${c} left of column ${c - 1}`).toBeGreaterThan(boxOf(result, columns[c - 1][0]).x);
        column.forEach((id, r) => {
          const box = boxOf(result, id);
          near(box.x, first.x, `${id} left`);
          if (r === 0) return;
          const above = boxOf(result, column[r - 1]);
          expect(box.y, `${id} under ${column[r - 1]}`).toBeGreaterThanOrEqual(above.y + above.height - 0.5);
        });
      });
    });

    it("keeps what it laid out in the frame, clear of one another, and the quick note beside its agent", () => {
      const result = arrange(scene(), layout);
      const frame = rect(get(result, "g"));
      for (const id of ["o", "k"]) {
        expect(get(result, id).frameId, id).toBe("g");
        expect(inside(rect(get(result, id)), frame), id).toBe(true);
      }
      const drawing = drawingMembers(result!.elements, "d");
      expect(drawing).toHaveLength(2);
      for (const e of drawing) expect(e.frameId, e.id).toBe("g");
      expect(inside(boxOfElements(drawing), frame)).toBe(true);

      const ids = ["o", "k", "d", "a", "b", "n"];
      for (const [i, one] of ids.entries()) for (const other of ids.slice(i + 1)) expect(overlap(boxOf(result, one), boxOf(result, other)), `${one} on ${other}`).toBe(0);

      const a = get(result, "a");
      const n = get(result, "n");
      expect(n.frameId).toBeNull();
      expect(n.x).toBe(a.x + a.width + 16);
      expect(n.y).toBe(a.y);
    });

    it("settles: arranging again moves nothing", () => {
      const first = arrange(scene(), layout);
      expect(first).not.toBeNull();
      expect(arrange(first!.elements, layout)).toBeNull();
    });
  },
);

describe.each(["row", "column"] as const)("on the canvas in the %s layout, an agent's work is a block of its own", (layout) => {
  // A loose terminal a, its output o, board k and drawing d scattered below it (read in that order), its quick note, and b.
  const scene = () => [
    terminal("a", 0, 0),
    made("output", "o", 2000, 1000, "a"),
    made("kanban", "k", -500, 2000, "a"),
    ...drawn("d", 900, 3000, "a"),
    note("n", "a", TERMINAL.width + 16, 0),
    terminal("b", 100, 4000),
  ];
  const order = ["a", "o", "k", "d", "b"];

  it("puts each of them in the layout's row or column, in the order", () => {
    const result = byCanvas(scene(), layout);
    expect(result).not.toBeNull();
    const boxes = order.map((id) => boxOf(result, id));
    boxes.forEach((box, i) => {
      if (layout === "row") {
        near(box.y, boxes[0].y, `${order[i]} top`);
        if (i > 0) expect(box.x, `${order[i]} right of ${order[i - 1]}`).toBeGreaterThan(boxes[i - 1].x);
      } else {
        near(box.x, boxes[0].x, `${order[i]} left`);
        if (i > 0) expect(box.y, `${order[i]} under ${order[i - 1]}`).toBeGreaterThanOrEqual(boxes[i - 1].y + boxes[i - 1].height - 0.5);
      }
    });
    for (const [i, one] of order.entries()) for (const other of order.slice(i + 1)) expect(overlap(boxes[i], boxOf(result, other)), `${one} on ${other}`).toBe(0);
  });

  it("keeps the quick note beside its terminal", () => {
    const result = byCanvas(scene(), layout);
    const a = get(result, "a");
    const n = get(result, "n");
    expect(n.x).toBe(a.x + a.width + 16);
    expect(n.y).toBe(a.y);
    expect(n.frameId).toBeNull();
  });

  it("settles: arranging again moves nothing", () => {
    const first = byCanvas(scene(), layout);
    expect(first).not.toBeNull();
    expect(byCanvas(first!.elements, layout)).toBeNull();
  });
});

describe("what stays with its agent", () => {
  /** An output's and a drawing's place relative to their agent, `a`. */
  const offsetsOf = (result: Scene) => {
    const a = get(result, "a");
    const o = get(result, "o");
    const d = boxOf(result, "d");
    return { o: [o.x - a.x, o.y - a.y], d: [d.x - a.x, d.y - a.y] };
  };
  /** Group g of a and b, with a's output and drawing in it, standing where an arrange moves a. */
  const work = (outputData: Record<string, unknown> = {}) => [
    terminal("a", 300, 300, { frameId: "g" }),
    terminal("b", 300, 1300, { frameId: "g" }),
    made("output", "o", 1100, 350, "a", { frameId: "g" }, outputData),
    ...drawn("d", 1100, 1000, "a", { frameId: "g" }),
    group("g", 0, 0, 3000, 2000),
  ];

  describe.each(ways)("in the tree layout, %s", (_name, arrange) => {
    it("keeps an output and a drawing where they stand beside their agent", () => {
      const before = offsetsOf({ elements: work() });
      const result = arrange(work(), "tree");
      expect(result).not.toBeNull();
      // Something moved: the offsets are kept by moving them with it.
      const a = get(result, "a");
      expect([a.x, a.y]).not.toEqual([300, 300]);
      expect(offsetsOf(result)).toEqual(before);
    });
  });

  it("keeps an output the user dragged by hand (byHand) where they put it, in a group's Arrange", () => {
    const before = offsetsOf({ elements: work() }).o;
    const kept = byGroup(work({ byHand: true }), "row");
    expect(kept).not.toBeNull();
    const a = get(kept, "a");
    expect([a.x, a.y]).not.toEqual([300, 300]);
    expect(offsetsOf(kept).o).toEqual(before);
    // Without the mark the output is a piece of its own, right of its agent in the row: it moved from there.
    const free = byGroup(work(), "row");
    expect(offsetsOf(free).o).not.toEqual(before);
  });

  it("keeps the work of an agent laid out in one piece with its sub-agent, in the canvas's Arrange", () => {
    const family = (withKid: boolean) => [...work(), ...(withKid ? [terminal("kid", 300, 2200, { frameId: "g" })] : [])];
    const parentOf = (id: string) => (id === "kid" ? "a" : null);
    const before = offsetsOf({ elements: family(true) }).o;
    const result = arrangedElements(input(family(true), { layout: "row", parentOf }));
    expect(result).not.toBeNull();
    const a = get(result, "a");
    expect([a.x, a.y]).not.toEqual([300, 300]);
    expect(offsetsOf(result).o).toEqual(before);
    // The same scene with no sub-agent: the output is a piece of its own, and moves from where it stood.
    const alone = arrangedElements(input(family(true), { layout: "row" }));
    expect(offsetsOf(alone).o).not.toEqual(before);
  });
});

describe.each(ways)("a node attached to nothing in a group, %s", (_name, arrange) => {
  it("follows the row like any piece: tops level with the terminal", () => {
    const elements = [
      terminal("a", 40, 60, { frameId: "g" }),
      terminal("b", 40, 700, { frameId: "g" }),
      node("f", "file", 1500, 400, { frameId: "g" }),
      group("g", 0, 0, 3000, 1400),
    ];
    const result = arrange(elements, "row");
    expect(result).not.toBeNull();
    const a = get(result, "a");
    const f = get(result, "f");
    near(get(result, "b").y, a.y, "b top");
    near(f.y, a.y, "f top");
    expect(f.frameId).toBe("g");
    expect(overlap(rect(f), rect(get(result, "b")))).toBe(0);
    expect(f.x).toBeGreaterThanOrEqual(a.x + a.width + NODE_GAP - 0.5);
  });
});
