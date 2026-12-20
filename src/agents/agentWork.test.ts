import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { boxOfElements, drawingMembers } from "@/canvas/drawings";
import { createGroupFrame, groupInfoOf, type Rect } from "@/canvas/groups";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { withDrawingPlaced, withItemPlaced } from "./agentWork";
import { arrangedElements } from "./arrange";
import { anchorsOf } from "./attachments";
import { frameAround, NODE_GAP, overlap, ROW_GAP } from "./groupLayout";
import type { LinkGroupOptions } from "./linkGroup";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: { version: number }, patch: object) => ({ ...e, ...patch, version: e.version + 1 }),
}));

/**
 * What an agent makes goes in its group, in a column beside it (2026-12-17, the user on Wanda's RAM plan: "it should
 * have been in a group and arranged better"): Wanda showed an output, which went above her terminal, and drew four
 * drawings across the canvas, one beside Spiderman, in no group.
 */

const { width: W, height: H } = NODE_SIZE.terminal;
const options: LinkGroupOptions = { pantheon: () => "marvel", parentOf: () => undefined, isManager: () => false, missionGroups: new Set() };

const node = (kind: "terminal" | "output", id: string, x: number, y: number) =>
  ({ ...(createNodeElement(kind, { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y, frameId: null }) as ExcalidrawElement;

/** A drawing `id` of `by`, of `size`, at (x, y): a box and a text in it, grouped and marked as draw makes them. */
function drawing(id: string, by: string, size: { width: number; height: number }, x = 0, y = 0): ExcalidrawElement[] {
  const mark = { dummyplane: { kind: "drawing", drawing: id, drawnBy: by } };
  const base = { angle: 0, groupIds: [id], frameId: null, isDeleted: false, locked: false, boundElements: null, version: 1, versionNonce: 1, updated: 1, customData: mark };
  return [
    { ...base, id: `${id}-box`, type: "rectangle", x, y, ...size },
    { ...base, id: `${id}-text`, type: "text", x: x + 10, y: y + 10, width: 100, height: 20, text: id },
  ] as unknown as ExcalidrawElement[];
}

const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id && !e.isDeleted)!;
const groups = (elements: readonly ExcalidrawElement[]) => elements.filter((e) => !e.isDeleted && e.type === "frame" && groupInfoOf(e) !== null);
const boxOfDrawing = (elements: readonly ExcalidrawElement[], id: string) => boxOfElements(drawingMembers(elements, id));
const inside = (inner: Rect, outer: Rect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const apart = (rects: readonly [string, Rect][]) =>
  rects.forEach(([a, ra], i) => rects.slice(i + 1).forEach(([b, rb]) => expect(overlap(ra, rb), `${a} over ${b}`).toBe(0)));

function terminalRecord(): { workspaceId: string; kind: "terminal"; payload: TerminalPayload } {
  return { workspaceId: "w", kind: "terminal", payload: { title: "", name: "", agent: "claude", cwd: "/", shell: "default", command: "" } };
}

beforeEach(() => {
  nodesStore.setState({
    nodes: {
      wanda: terminalRecord(),
      spiderman: terminalRecord(),
      vision: terminalRecord(),
      out: { workspaceId: "w", kind: "output", payload: { title: "RAM", source: "wanda", ui: "", updatedAt: 1 } },
    },
  });
});

const SKETCHES = [
  { id: "before-after", size: { width: 600, height: 420 } },
  { id: "low-memory", size: { width: 660, height: 200 } },
  { id: "two-slots", size: { width: 520, height: 220 } },
  { id: "processes", size: { width: 900, height: 160 } },
];

describe("an agent's work", () => {
  it("forms a group around an agent in none, and lays its output and drawings in a column beside it in the order they came, clear of another agent", () => {
    let scene: readonly ExcalidrawElement[] = [node("terminal", "wanda", 0, 0), node("terminal", "spiderman", W + 1100, 0)];
    scene = withItemPlaced(scene, node("output", "out", 0, 0), "wanda", options);
    const [group] = groups(scene);
    expect(group).toBeDefined();
    expect(get(scene, "wanda").frameId).toBe(group.id);
    expect(get(scene, "out").frameId).toBe(group.id);
    // Right of Wanda, its top level with hers.
    expect([get(scene, "out").x, get(scene, "out").y]).toEqual([W + NODE_GAP, 0]);

    for (const { id, size } of SKETCHES) scene = withDrawingPlaced(scene, drawing(id, "wanda", size), "wanda", options)!;
    expect(groups(scene)).toHaveLength(1);
    const frame = get(scene, group.id);
    // A column under the output, in the order they came, each a frieze and air under the one above.
    let above: Rect = get(scene, "out");
    for (const { id } of SKETCHES) {
      const box = boxOfDrawing(scene, id);
      for (const m of drawingMembers(scene, id)) expect(m.frameId, m.id).toBe(group.id);
      expect(box.x, id).toBe(above.x);
      expect(box.y, id).toBe(above.y + above.height + ROW_GAP);
      expect(inside(box, frame), `${id} in the frame`).toBe(true);
      above = box;
    }
    // Nothing over anything; Spiderman out from under the frame.
    const spiderman = get(scene, "spiderman");
    apart([["wanda", get(scene, "wanda")], ["out", get(scene, "out")], ["spiderman", spiderman], ...SKETCHES.map(({ id }) => [id, boxOfDrawing(scene, id)] as [string, Rect])]);
    expect(overlap(frame, spiderman)).toBe(0);
  });

  it("takes in the drawings it made before, scattered loose, when its group forms: into the column, none left beside another agent", () => {
    let scene: readonly ExcalidrawElement[] = [
      node("terminal", "wanda", 0, 0),
      node("terminal", "spiderman", 3000, 1500),
      ...drawing("before-after", "wanda", SKETCHES[0].size, 1200, -900),
      ...drawing("two-slots", "wanda", SKETCHES[2].size, 3000, 2200),
      // Spiderman's own drawing stays his.
      ...drawing("his", "spiderman", { width: 300, height: 200 }, 3000, 2600),
    ];
    scene = withItemPlaced(scene, node("output", "out", 0, 0), "wanda", options);
    const [group] = groups(scene);
    const out = get(scene, "out");
    const first = boxOfDrawing(scene, "before-after");
    const second = boxOfDrawing(scene, "two-slots");
    for (const id of ["before-after", "two-slots"]) for (const m of drawingMembers(scene, id)) expect(m.frameId, m.id).toBe(group.id);
    expect([first.x, first.y]).toEqual([out.x, out.y + out.height + ROW_GAP]);
    expect([second.x, second.y]).toEqual([out.x, first.y + first.height + ROW_GAP]);
    expect(drawingMembers(scene, "his").every((m) => m.frameId === null && m.x >= 3000)).toBe(true);
  });

  it("joins the group its agent already stands in, under its earlier work, the frame grown, its other member untouched", () => {
    const wanda = { ...node("terminal", "wanda", 32, 48) };
    const vision = { ...node("terminal", "vision", 32, 48 + H + ROW_GAP) };
    const frame = { ...(createGroupFrame(frameAround([wanda, vision]), "Marvel", { role: "general", pantheon: "marvel" }) as unknown as ExcalidrawElement), id: "g" } as ExcalidrawElement;
    let scene: readonly ExcalidrawElement[] = [{ ...wanda, frameId: "g" }, { ...vision, frameId: "g" }, frame];
    scene = withItemPlaced(scene, node("output", "out", 0, 0), "wanda", options);
    scene = withDrawingPlaced(scene, drawing("before-after", "wanda", SKETCHES[0].size), "wanda", options)!;
    expect(groups(scene).map((g) => g.id)).toEqual(["g"]);
    const out = get(scene, "out");
    const box = boxOfDrawing(scene, "before-after");
    expect(out.frameId).toBe("g");
    expect([box.x, box.y]).toEqual([out.x, out.y + out.height + ROW_GAP]);
    expect(inside(box, get(scene, "g"))).toBe(true);
    expect([get(scene, "vision").x, get(scene, "vision").y]).toEqual([vision.x, vision.y]);
    apart([["wanda", get(scene, "wanda")], ["vision", get(scene, "vision")], ["out", out], ["before-after", box]]);
  });

  it("keeps its work clear of another agent's drawing, of a sketch of the user's and of an occupied lane on its way", () => {
    const lane = { x: W + 1400, y: -2000, width: 400, height: 6000 };
    let scene: readonly ExcalidrawElement[] = [
      node("terminal", "wanda", 0, 0),
      // Spiderman's drawing right where Wanda's column starts, and a box the user drew under it.
      ...drawing("his", "spiderman", { width: 300, height: 200 }, W + NODE_GAP, 0),
      { ...drawing("mine", "", { width: 200, height: 120 }, W + NODE_GAP, 300)[0], customData: undefined, groupIds: [] } as ExcalidrawElement,
    ];
    scene = withItemPlaced(scene, node("output", "out", 0, 0), "wanda", options, [lane]);
    for (const { id, size } of SKETCHES) scene = withDrawingPlaced(scene, drawing(id, "wanda", size), "wanda", options, [lane])!;
    const his = boxOfDrawing(scene, "his");
    const mine = get(scene, "mine-box");
    const work: [string, Rect][] = [["out", get(scene, "out")], ...SKETCHES.map(({ id }) => [id, boxOfDrawing(scene, id)] as [string, Rect])];
    for (const [id, box] of work) {
      expect(overlap(box, his), `${id} over Spiderman's drawing`).toBe(0);
      expect(overlap(box, mine), `${id} over the user's box`).toBe(0);
      expect(box.x + box.width, `${id} left of the lane`).toBeLessThanOrEqual(lane.x);
    }
    apart(work);
  });

  it("keeps a mission's Manager out of a new group: its drawing stands beside it, in none", () => {
    const scene = withDrawingPlaced([node("terminal", "wanda", 0, 0)], drawing("plan", "wanda", SKETCHES[0].size), "wanda", { ...options, isManager: () => true })!;
    expect(groups(scene)).toHaveLength(0);
    const box = boxOfDrawing(scene, "plan");
    expect([box.x, box.y]).toEqual([W + NODE_GAP, 0]);
  });

  it("takes its group's layout when the group is arranged, each thing a piece of its own right after its agent; the tree keeps the column", () => {
    let scene: readonly ExcalidrawElement[] = [node("terminal", "wanda", 0, 0)];
    scene = withItemPlaced(scene, node("output", "out", 0, 0), "wanda", options);
    scene = withDrawingPlaced(scene, drawing("before-after", "wanda", SKETCHES[0].size), "wanda", options)!;
    scene = withDrawingPlaced(scene, drawing("low-memory", "wanda", SKETCHES[1].size), "wanda", options)!;
    const offsets = (elements: readonly ExcalidrawElement[]) => {
      const w = get(elements, "wanda");
      return ["before-after", "low-memory"].map((id) => {
        const box = boxOfDrawing(elements, id);
        return [box.x - w.x, box.y - w.y];
      });
    };
    const was = offsets(scene);
    const [group] = groups(scene);
    const arranged = (layout: "grid" | "column" | "row" | "tree") =>
      arrangedElements({ elements: scene, parentOf: () => undefined, isMinimized: () => false, attachedTo: anchorsOf(scene), only: [group.id], layout, clearTreeMarks: true })?.elements ?? scene;
    const work = (elements: readonly ExcalidrawElement[]): Rect[] => [get(elements, "out"), boxOfDrawing(elements, "before-after"), boxOfDrawing(elements, "low-memory")];
    // The tree: one piece with its agent, the column beside it kept.
    expect(offsets(arranged("tree"))).toEqual(was);
    // A node of its own in the other layouts (the user, 2026-12-18): one column (the grid's, four high, too), one under
    // another under Wanda, lefts level; one row, tops level, left to right in the order they came.
    for (const layout of ["column", "grid"] as const) {
      const after = arranged(layout);
      const w = get(after, "wanda");
      let y = w.y + H + ROW_GAP;
      for (const box of work(after)) {
        expect([box.x, box.y], layout).toEqual([w.x, y]);
        y = box.y + box.height + ROW_GAP;
      }
      expect(inside(boxOfDrawing(after, "low-memory"), get(after, group.id)), layout).toBe(true);
    }
    const row = arranged("row");
    const w = get(row, "wanda");
    let x = w.x + W + NODE_GAP;
    for (const box of work(row)) {
      expect([box.x, box.y]).toEqual([x, w.y]);
      x = box.x + box.width + NODE_GAP;
    }
    expect(inside(boxOfDrawing(row, "low-memory"), get(row, group.id))).toBe(true);
  });
});
