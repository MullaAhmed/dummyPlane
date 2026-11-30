import { describe, expect, it } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { PEN_COLORS } from "@/theme/penColors";
import {
  ARROW_GAP,
  edgePoint,
  elementSpecs,
  finishDrawing,
  INK,
  labelPoint,
  linkPoints,
  MAX_ELEMENTS,
  roomInEllipses,
  skeletonsOf,
  TITLE_GAP,
  type ElementSpec,
  type LinkSpec,
  type ShapeSpec,
} from "./drawElements";

const specs = (raw: unknown[]) => {
  const result = elementSpecs(raw);
  if (typeof result === "string") throw new Error(result);
  return result;
};
const refusal = (raw: unknown[]) => {
  const result = elementSpecs(raw);
  expect(typeof result, JSON.stringify(raw)).toBe("string");
  return result as string;
};
const shapes = (list: ElementSpec[]) => list.filter((s): s is ShapeSpec => s.type !== "text" && s.type !== "arrow" && s.type !== "line");

describe("elementSpecs", () => {
  it("refuses what it cannot draw, by the element's number", () => {
    expect(refusal([])).toContain("Nothing to draw");
    expect(refusal(Array.from({ length: MAX_ELEMENTS + 1 }, () => ({ type: "text", text: "x" })))).toContain(`${MAX_ELEMENTS + 1} elements are too many`);
    expect(refusal([{ type: "text", text: "a" }, "b"])).toContain("Element 2 is not an object");
    expect(refusal([{ type: "rectangle", id: "a" }, { type: "ellipse", id: "a" }])).toContain('Elements 1 and 2 have the same id "a"');
    expect(refusal([{ type: "rectangle", x: "abc" }])).toContain("Element 1: x must be a number");
    expect(refusal([{ type: "rectangle", width: 0 }])).toContain("width must be a number from 1");
    expect(refusal([{ type: "text", text: "a", fontSize: 200 }])).toContain("fontSize must be a number from 8 to 96");
    expect(refusal([{ type: "rectangle", fill: "gold" }])).toContain('fill "gold" is no pen color');
    expect(refusal([{ type: "text" }])).toContain("Element 1 is a text with no text");
    expect(refusal([{ type: "line", points: [[0, 0], [10, 0]], label: "x" }])).toContain("a line takes no label");
    expect(refusal([{ type: "rectangle", id: "a" }, { type: "arrow", id: "b", start: "a", end: "a" }, { type: "arrow", start: "a", end: "b" }])).toContain('Element 3: its end "b" is an arrow or a line');
    expect(refusal([{ type: "arrow", points: [[0, 0]] }])).toContain("needs start and end");
    expect(refusal([{ type: "arrow", points: [[0, "x"]] }])).toContain("points must be a list of [x, y]");
  });

  it("takes Excalidraw's skeleton forms and the aliases agents use", () => {
    const [box, , arrow] = specs([
      { type: "rectangle", id: "a", label: { text: "A" }, color: "Terracotta" },
      { type: "diamond", id: "b", text: "B?" },
      { type: "arrow", from: { id: "a" }, to: "b" },
    ]) as [ShapeSpec, ShapeSpec, LinkSpec];
    expect(box).toMatchObject({ label: "A", color: PEN_COLORS[1].scene, ref: "a" });
    expect(arrow).toMatchObject({ start: "k0", end: "k1", color: INK });
  });

  it("gives the shapes it is not told the size of one width, from the longest label, an ellipse and a diamond larger", () => {
    const list = shapes(specs([{ type: "rectangle", label: "A" }, { type: "rectangle", label: "A much longer label" }, { type: "ellipse", label: "B" }, { type: "diamond", label: "C" }]));
    const [a, long, ellipse, diamond] = list;
    expect(a.width).toBe(long.width);
    expect(a.width).toBeGreaterThanOrEqual(160);
    expect(a.width).toBeLessThanOrEqual(320);
    expect(ellipse.width).toBe(Math.round(a.width * 1.3));
    expect(diamond.width).toBe(Math.round(a.width * 1.5));
    expect(shapes(specs([{ type: "rectangle", label: "x".repeat(400) }]))[0].width).toBe(320);
    expect(shapes(specs([{ type: "rectangle", width: 50, height: 40 }]))[0]).toMatchObject({ width: 50, height: 40 });
  });

  it("lays the elements that say neither x nor y in a row, 80 apart", () => {
    const [a, b, c] = shapes(specs([{ type: "rectangle" }, { type: "rectangle" }, { type: "rectangle", x: 0, y: 500 }]));
    expect(a).toMatchObject({ x: 0, y: 0 });
    expect(b).toMatchObject({ x: a.width + 80, y: 0 });
    expect(c).toMatchObject({ x: 0, y: 500 });
    // An arrow's label between two of them widens the row, so that the arrow shows either side of it.
    const [d, e] = shapes(specs([{ type: "rectangle", id: "d" }, { type: "rectangle", id: "e" }, { type: "arrow", start: "d", end: "e", label: "a longer label" }]));
    expect(e.x - (d.x + d.width)).toBeGreaterThan(14 * 20 * 0.6);
  });
});

describe("arrow geometry", () => {
  const box = (type: string, x = 0, y = 0, width = 100, height = 60) => ({ type, x, y, width, height });

  it("leaves a shape's outline where the line from its middle crosses it, the gap further out", () => {
    for (const type of ["rectangle", "ellipse", "diamond"]) {
      const [x, y] = edgePoint(box(type), [500, 30]);
      expect(x).toBeCloseTo(100 + ARROW_GAP);
      expect(y).toBeCloseTo(30);
    }
    // A rectangle's corner, on its diagonal.
    const [x, y] = edgePoint(box("rectangle", 0, 0, 100, 100), [200, 200], 0);
    expect(x).toBeCloseTo(100);
    expect(y).toBeCloseTo(100);
  });

  it("goes from edge to edge between two shapes, through a bend when given one", () => {
    const boxes = new Map([
      ["a", box("rectangle")],
      ["b", box("rectangle", 300, 0)],
    ]);
    expect(linkPoints({ start: "a", end: "b", points: [] }, boxes)).toEqual([
      [100 + ARROW_GAP, 30],
      [300 - ARROW_GAP, 30],
    ]);
    const bent = linkPoints({ start: "a", end: "b", points: [[200, 300]] }, boxes);
    expect(bent).toHaveLength(3);
    expect(bent[1]).toEqual([200, 300]);
    // One end bound, the other free: the free end as given.
    const free = linkPoints({ start: "a", end: null, points: [[0, 0], [100 + 200, 30]] }, boxes);
    expect(free).toEqual([[100 + ARROW_GAP, 30], [300, 30]]);
    // Shapes that overlap: middle to middle.
    expect(linkPoints({ start: "a", end: "c", points: [] }, new Map([...boxes, ["c", box("rectangle", 50, 0)]]))).toEqual([
      [50, 30],
      [100, 30],
    ]);
  });

  it("puts an arrow's label where Excalidraw does: on its middle point, or its middle segment's middle", () => {
    expect(labelPoint([[0, 0], [100, 50]])).toEqual([50, 25]);
    expect(labelPoint([[0, 0], [100, 0], [100, 100]])).toEqual([100, 0]);
  });
});

describe("skeletonsOf", () => {
  it("gives every arrow its points, a vertical one straight down, never Excalidraw's 100 wide", () => {
    const list = specs([
      { type: "rectangle", id: "a", x: 0, y: 0, width: 100, height: 60 },
      { type: "rectangle", id: "b", x: 0, y: 300, width: 100, height: 60, fill: "sky", dashed: true },
      { type: "arrow", start: "a", end: "b", label: "next" },
      { type: "line", points: [[0, 500], [100, 500]] },
    ]);
    const [, b, arrow, line] = skeletonsOf(list) as unknown as Record<string, unknown>[];
    expect(arrow).toMatchObject({ type: "arrow", x: 50, y: 60 + ARROW_GAP, width: 0, start: { id: "k0" }, end: { id: "k1" }, endArrowhead: "arrow", roundness: null, label: { text: "next" } });
    expect(arrow.points).toEqual([[0, 0], [0, 300 - 2 * ARROW_GAP - 60]]);
    expect(line).not.toHaveProperty("start");
    expect(line).toMatchObject({ x: 0, y: 500, width: 100, height: 0, points: [[0, 0], [100, 0]] });
    expect(b).toMatchObject({ backgroundColor: PEN_COLORS[5].scene, fillStyle: "hachure", strokeStyle: "dashed", customData: { dummyplane: { key: "k1", ref: "b" } } });
  });
});

describe("finishDrawing", () => {
  const element = (fields: Record<string, unknown>) =>
    ({ angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", groupIds: [], frameId: null, index: "a0", isDeleted: false, version: 1, boundElements: null, ...fields }) as unknown as ExcalidrawElement;

  it("marks every element as the drawing's, in its group outermost, the converter's groups renamed, frames left out", () => {
    const converted = [
      element({ id: "t", type: "text", x: 0, y: 0, width: 200, height: 35, text: "Plan", customData: { dummyplane: { key: "title", role: "title" } } }),
      element({ id: "s", type: "rectangle", x: 500, y: 400, width: 100, height: 50, groupIds: ["subgraph_group_A"], customData: { dummyplane: { key: "k0", ref: "api" } } }),
      element({ id: "u", type: "rectangle", x: 700, y: 400, width: 100, height: 50, groupIds: ["subgraph_group_A"] }),
      element({ id: "f", type: "frame", x: 0, y: 0, width: 10, height: 10, name: "Billing" }),
    ];
    const { elements, dropped } = finishDrawing(converted, { drawing: "d1", drawnBy: "batman", title: "Plan" });
    expect(dropped).toEqual([expect.stringContaining('"Billing"')]);
    expect(elements.map((e) => e.id)).toEqual(["t", "s", "u"]);
    for (const e of elements) {
      expect(e).toMatchObject({ frameId: null, index: null, strokeColor: INK });
      expect(e.customData?.dummyplane).toMatchObject({ kind: "drawing", drawing: "d1", drawnBy: "batman", title: "Plan" });
      expect(e.customData?.dummyplane).not.toHaveProperty("key");
    }
    expect(elements[1].groupIds).toEqual(["d1.1", "d1"]);
    expect(elements[0].groupIds).toEqual(["d1"]);
    expect(elements[1].customData?.dummyplane).toMatchObject({ ref: "api" });
    expect(elements[0].customData?.dummyplane).toMatchObject({ role: "title" });
    // At its own origin: the title at 0,0, the rest under it.
    expect(elements[0]).toMatchObject({ x: 0, y: 0 });
    expect(elements[1]).toMatchObject({ x: 0, y: 35 + TITLE_GAP });
    expect(elements[2]).toMatchObject({ x: 200, y: 35 + TITLE_GAP });
  });

  it("lays its arrows out again between the shapes as converted, bound through their middles, the label on the arrow", () => {
    const list = specs([
      { type: "rectangle", id: "a", x: 0, y: 0, width: 100, height: 60 },
      { type: "rectangle", id: "b", x: 300, y: 0, width: 100, height: 60 },
      { type: "arrow", start: "a", end: "b", label: "go" },
    ]);
    const links = list.filter((s): s is LinkSpec => s.type === "arrow");
    // The converter grew b, whose label did not fit, and bound the arrow as it fell.
    const converted = [
      element({ id: "A", type: "rectangle", x: 0, y: 0, width: 100, height: 60, customData: { dummyplane: { key: "k0" } } }),
      element({ id: "B", type: "rectangle", x: 300, y: 0, width: 100, height: 120, customData: { dummyplane: { key: "k1" } } }),
      element({ id: "R", type: "arrow", x: 108, y: 30, width: 184, height: 0, points: [[0, 0], [184, 0]], startBinding: { elementId: "A", focus: 0.2, gap: 1 }, endBinding: { elementId: "B", focus: 0.4, gap: 1 }, customData: { dummyplane: { key: "k2" } } }),
      element({ id: "L", type: "text", x: 0, y: 0, width: 20, height: 25, containerId: "R", text: "go" }),
    ];
    const { elements } = finishDrawing(converted, { drawing: "d1", drawnBy: "batman", title: "", links });
    const arrow = elements.find((e) => e.id === "R") as unknown as { x: number; y: number; points: [number, number][]; startBinding: unknown; endBinding: unknown };
    expect(arrow.startBinding).toEqual({ elementId: "A", focus: 0, gap: ARROW_GAP });
    expect(arrow.endBinding).toEqual({ elementId: "B", focus: 0, gap: ARROW_GAP });
    // From A's middle (y 30) toward B's (y 60): it starts on A's right edge and ends on B's left one.
    expect(arrow.x).toBeCloseTo(100 + ARROW_GAP, 0);
    const end = [arrow.x + arrow.points[1][0], arrow.y + arrow.points[1][1]];
    expect(end[0]).toBeCloseTo(300 - ARROW_GAP, 0);
    const label = elements.find((e) => e.id === "L")!;
    expect(label.x + label.width / 2).toBeCloseTo(arrow.x + arrow.points[1][0] / 2);
    expect(label.y + label.height / 2).toBeCloseTo(arrow.y + arrow.points[1][1] / 2);
  });
});

describe("roomInEllipses", () => {
  it("grows a Mermaid circle too tight for its word around its middle, and moves the arrows' ends to its new edge", () => {
    const circle = { type: "ellipse", id: "F", x: 100, y: 0, width: 52, height: 52, label: { text: "Ship", fontSize: 20 } };
    const arrow = { type: "arrow", x: 0, y: 26, points: [[0, 0], [100, 0]], start: { id: "A" }, end: { id: "F" } };
    const wide = { type: "ellipse", id: "W", x: 0, y: 300, width: 300, height: 100, label: { text: "Plenty of room" } };
    const double = { type: "ellipse", id: "D", x: 0, y: 600, width: 40, height: 40, groupIds: ["doublecircle_D}"], label: { text: "Done" } };
    const [grown, moved, kept, twice] = roomInEllipses([circle, arrow, wide, double] as never) as unknown as Record<string, number & unknown>[];
    // Its longest word fits the rectangle inscribed in it, where Excalidraw writes its label.
    expect(Number(grown.width) * Math.SQRT1_2 - 10).toBeGreaterThanOrEqual(4 * 20 * 0.6);
    expect(grown.height).toBe(grown.width);
    expect(Number(grown.x) + Number(grown.width) / 2).toBeCloseTo(126);
    expect(Number(grown.y) + Number(grown.height) / 2).toBeCloseTo(26);
    // The arrow now ends on the grown circle's left edge, level as it was.
    const points = moved.points as unknown as [number, number][];
    expect(Number(moved.x) + points[1][0]).toBeCloseTo(Number(grown.x));
    expect(Number(moved.y) + points[1][1]).toBeCloseTo(26);
    expect(kept).toBe(wide);
    expect(twice).toBe(double);
  });
});
