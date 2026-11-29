import { describe, expect, it } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createNodeElement } from "@/canvas/nodeElement";
import { PEN_COLORS } from "@/theme/penColors";
import { INK } from "./drawElements";
import { drawingsOf, readDrawings } from "./drawRead";

const el = (id: string, type: string, x: number, y: number, fields: Record<string, unknown> = {}) =>
  ({ id, type, x, y, width: 100, height: 50, angle: 0, strokeColor: INK, backgroundColor: "transparent", strokeStyle: "solid", groupIds: [], frameId: null, isDeleted: false, version: 1, boundElements: null, ...fields }) as unknown as ExcalidrawElement;
const mark = (drawing: string, drawnBy: string, extra: Record<string, unknown> = {}) => ({ groupIds: [drawing], customData: { dummyplane: { kind: "drawing", drawing, drawnBy, ...extra } } });
const text = (id: string, x: number, y: number, value: string, fields: Record<string, unknown> = {}) => el(id, "text", x, y, { height: 25, text: value, originalText: value, fontSize: 20, containerId: null, ...fields });
const arrow = (id: string, x: number, y: number, to: [number, number], start: string | null, end: string | null, fields: Record<string, unknown> = {}) =>
  el(id, "arrow", x, y, {
    points: [[0, 0], to],
    startBinding: start ? { elementId: start, focus: 0, gap: 8 } : null,
    endBinding: end ? { elementId: end, focus: 0, gap: 8 } : null,
    startArrowhead: null,
    endArrowhead: "arrow",
    ...fields,
  });

/** An agent's drawing: a title, two boxes, an arrow between them, a label in the first box. */
const agentDrawing = (drawing: string, by: string, x: number, y: number) => [
  text(`${drawing}-t`, x, y, "Plan", mark(drawing, by, { role: "title", title: "Plan" })),
  el(`${drawing}-a`, "rectangle", x, y + 60, mark(drawing, by, { ref: "api", title: "Plan" })),
  text(`${drawing}-al`, x + 10, y + 70, "API", { ...mark(drawing, by, { title: "Plan" }), containerId: `${drawing}-a` }),
  el(`${drawing}-b`, "rectangle", x + 300, y + 60, mark(drawing, by, { title: "Plan" })),
  arrow(`${drawing}-r`, x + 108, y + 85, [184, 0], `${drawing}-a`, `${drawing}-b`, mark(drawing, by, { title: "Plan" })),
];
const ids = (drawings: { members: ExcalidrawElement[] }[]) => drawings.map((d) => d.members.map((m) => m.id).sort());

describe("drawingsOf", () => {
  it("takes an agent's drawing whole, by its id, and a copy of it as the user's", () => {
    const original = agentDrawing("d1", "batman", 0, 0);
    // A copy keeps the mark, with group ids of its own.
    const copy = original.map((e) => ({ ...e, id: `copy-${e.id}`, x: e.x + 5000, groupIds: ["g-copy"], ...("containerId" in e && e.containerId ? { containerId: `copy-${e.containerId}` } : {}) }) as ExcalidrawElement);
    const drawings = drawingsOf([...original, ...copy]);
    expect(drawings.map((d) => [d.id, d.agent])).toEqual([
      ["d1", true],
      ["copy-d1-t", false],
    ]);
    expect(drawings[1].members).toHaveLength(5);
  });

  it("gathers the user's elements that hold together: a group, a label and its shape, an arrow and its ends, strokes that nearly touch", () => {
    const elements = [
      el("g1", "rectangle", 0, 0, { groupIds: ["G"] }),
      el("g2", "ellipse", 900, 900, { groupIds: ["G"] }),
      el("box", "rectangle", 3000, 0),
      text("box-l", 3010, 10, "Label", { containerId: "box" }),
      el("far", "rectangle", 3600, 0),
      arrow("link", 3100, 25, [500, 0], "box", "far"),
      el("s1", "freedraw", 6000, 0),
      el("s2", "freedraw", 6110, 0),
      el("alone", "rectangle", 9000, 0),
    ];
    expect(ids(drawingsOf(elements))).toEqual([["g1", "g2"], ["box", "box-l", "far", "link"], ["s1", "s2"], ["alone"]]);
  });

  it("leaves out wires, nodes, frames and deleted elements", () => {
    const wire = el("w", "arrow", 0, 0, { points: [[0, 0], [10, 0]], customData: { dummyplane: { kind: "wire" } } });
    const terminal = createNodeElement("terminal", { x: 0, y: 0 }) as unknown as ExcalidrawElement;
    const frame = el("f", "frame", 0, 0);
    const gone = el("gone", "rectangle", 0, 0, { isDeleted: true });
    expect(drawingsOf([wire, terminal, frame, gone])).toEqual([]);
  });

  it("reads a label the user typed in an agent's shape as that shape's", () => {
    const drawing = agentDrawing("d1", "batman", 0, 0);
    const typed = text("typed", 310, 70, "Worker", { containerId: "d1-b" });
    const [read] = readDrawings([...drawing, typed], { callerId: "batman", nameOf: () => "" });
    expect(read.elements.find((e) => e.label === "Worker")).toMatchObject({ type: "rectangle", x: 300, y: 0 });
  });
});

describe("readDrawings", () => {
  const nameOf = (id: string) => ({ robin: "Robin" })[id] ?? "";

  it("says who drew each, its title, its box, and its elements relative to it", () => {
    const elements = [...agentDrawing("d1", "batman", 1000, 2000), ...agentDrawing("d2", "robin", 1000, 4000), el("u", "rectangle", 1000, 6000)];
    const [mine, robins, users] = readDrawings(elements, { callerId: "batman", nameOf });
    expect(mine).toMatchObject({ drawing: "d1", by: "you", title: "Plan", x: 1000, y: 2060, width: 400, height: 50 });
    expect(robins.by).toBe("Robin");
    expect(users).toMatchObject({ drawing: "u", by: "user" });
    // The title is the drawing's, neither an element nor part of its box.
    expect(mine.elements).toEqual([
      { id: "api", type: "rectangle", x: 0, y: 0, width: 100, height: 50, label: "API" },
      { id: "e1", type: "rectangle", x: 300, y: 0, width: 100, height: 50 },
      { id: "e2", type: "arrow", from: [108, 25], to: [292, 25], start: "api", end: "e1" },
    ]);
  });

  it("never gives an element an id the agent gave another", () => {
    const elements = [el("a", "rectangle", 0, 0, mark("d1", "batman")), el("b", "rectangle", 200, 0, mark("d1", "batman", { ref: "e1" }))];
    expect(readDrawings(elements, { callerId: "batman", nameOf }).flatMap((d) => d.elements.map((e) => e.id))).toEqual(["e2", "e1"]);
  });

  it("names an arrow's end in another drawing by that drawing, and on a node by the node's name", () => {
    const terminal = { ...createNodeElement("terminal", { x: 5000, y: 0 }), id: "robin" } as unknown as ExcalidrawElement;
    const elements = [...agentDrawing("d1", "batman", 0, 0), el("u", "rectangle", 0, 3000), arrow("ua", 50, 2990, [0, -2880], "u", "d1-a"), arrow("un", 150, 3000, [4500, -2800], null, "robin"), terminal];
    const users = readDrawings(elements, { callerId: "batman", nameOf }).filter((d) => d.by === "user");
    const ends = users.flatMap((d) => d.elements).filter((e) => e.type === "arrow").map((e) => [e.start, e.end]);
    expect(ends).toContainEqual(["e1", "d1/api"]);
    expect(ends).toContainEqual([undefined, "node Robin"]);
  });

  it("says colors other than ink by their pen name, others as they are, and cuts long texts", () => {
    const elements = [
      el("a", "rectangle", 0, 0, { strokeColor: PEN_COLORS[1].scene, backgroundColor: PEN_COLORS[5].scene }),
      el("b", "rectangle", 0, 1000, { strokeColor: "#123456", strokeStyle: "dashed" }),
      el("c", "rectangle", 0, 2000, { strokeColor: "#1e1e1e" }),
      text("d", 0, 3000, "x".repeat(500)),
    ];
    const [a, b, c, d] = readDrawings(elements, { callerId: "batman", nameOf }).map((drawing) => drawing.elements[0]);
    expect(a).toMatchObject({ color: "terracotta", fill: "sky" });
    expect(b).toMatchObject({ color: "#123456", stroke: "dashed" });
    expect(c).not.toHaveProperty("color");
    expect(c).not.toHaveProperty("fill");
    expect(String(d.text).length).toBeLessThan(320);
  });

  it("reads only what is selected, in the drawings that hold it, in reading order", () => {
    const elements = [el("low", "rectangle", 0, 5000), el("high", "rectangle", 5000, 0), el("other", "rectangle", 9000, 9000), ...agentDrawing("d1", "batman", 0, 2000)];
    const read = readDrawings(elements, { callerId: "batman", nameOf, only: new Set(["low", "high", "d1-al"]) });
    expect(read.map((d) => d.drawing)).toEqual(["high", "d1", "low"]);
    // A label selected stands for its shape.
    expect(read[1].elements.map((e) => e.id)).toEqual(["api"]);
  });
});
