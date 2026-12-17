import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore } from "@/canvas/canvasStore";
import { ERASER_MARK } from "@/canvas/eraserLock";
import { createNodeElement } from "@/canvas/nodeElement";
import { foldedIn, foldedInOf, isFoldedIn, withFoldedIn } from "@/canvas/strips";
import { withBoardWidth } from "@/kanban/place";
import { noteChanges, noteLinkOf, relinkNotes, settleNotes } from "@/nodes/note/link";
import { withOutputSize } from "@/nodes/output/size";
import { nodesStore } from "@/store/nodes";
import { withItemPlaced } from "./agentWork";
import { familiesSettled, withFamilyLaidOut, withFamilyTree, withStripOpen, withWiresSettled } from "./families";
import { byHandData } from "./familyLayout";
import { BOARD, FRAME, messyFamily, messyRecords, NOTE, ROOT, SUBS } from "./familyFixture";
import { overlap } from "./groupLayout";
import { withWire } from "./wires";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

type Scene = readonly ExcalidrawElement[];
const get = (scene: Scene, id: string) => scene.find((e) => e.id === id)!;
const rect = (e: ExcalidrawElement) => ({ x: e.x, y: e.y, width: e.width, height: e.height });
const edit = (scene: Scene, id: string, fields: object): Scene => scene.map((e) => (e.id === id ? ({ ...e, ...fields } as ExcalidrawElement) : e));
/** No two nodes of the group stand on each other, those of one strip aside. */
const apart = (scene: Scene) => {
  const nodes = scene.filter((e) => e.type === "embeddable" && !e.isDeleted);
  for (const [i, a] of nodes.entries()) for (const b of nodes.slice(i + 1)) if (!(isFoldedIn(a) && isFoldedIn(b))) expect(overlap(a, b), `${a.id} on ${b.id}`).toBe(0);
};
const inFrame = (scene: Scene, id: string) => {
  const [frame, e] = [get(scene, FRAME), get(scene, id)];
  return e.x >= frame.x && e.y >= frame.y && e.x + e.width <= frame.x + frame.width && e.y + e.height <= frame.y + frame.height;
};

/** An output of the parent's, its node kept as show_output keeps it. */
const newOutput = () => {
  nodesStore.setState((s) => ({ nodes: { ...s.nodes, out: { workspaceId: "w", kind: "output", payload: { title: "T", ui: "", source: ROOT } } } }) as never);
  return { ...createNodeElement("output", { x: 0, y: 0 }), id: "out" } as ExcalidrawElement;
};

let scene: Scene;
beforeEach(() => {
  nodesStore.setState({ nodes: messyRecords(SUBS.filter((id) => !["k3", "k7"].includes(id))) as never });
  scene = familiesSettled(messyFamily(["k3", "k7"]));
});
afterEach(() => canvasStore.setState({ activeNode: null }));

describe("what the user puts somewhere stays there", () => {
  it("a sub-agent dragged out of the group, which does not stretch to reach it", () => {
    const { x, y } = get(scene, "k3");
    const before = get(scene, FRAME);
    const out = edit(scene, "k3", { x: x + 3000, y, frameId: null, customData: { ...byHandData(get(scene, "k3").customData), pinned: true } });
    for (const after of [withFamilyLaidOut(out, "k7")!, familiesSettled(out)]) {
      expect(get(after, "k3")).toMatchObject({ x: x + 3000, y, frameId: null });
      expect(get(after, FRAME).width).toBe(before.width);
      expect(get(after, "k7").y).toBeLessThan(get(scene, "k7").y);
    }
    // One saved before the mark was written had only its pin.
    const old = edit(out, "k3", { customData: { ...get(scene, "k3").customData, pinned: true } });
    expect(get(familiesSettled(old), "k3").frameId).toBeNull();
  });

  it("the parent's note, near or far, until the group is arranged as a tree, and goes back when it was only nudged", () => {
    const seen = new Map<string, ReturnType<typeof rect>>();
    expect(noteChanges(scene, seen).size).toBe(0);
    const home = rect(get(scene, NOTE));
    for (const [dx, dy] of [[0, 300], [9000, 0], [-900, 40], [300, 0]]) {
      const dropped = edit(scene, NOTE, { x: home.x + dx, y: home.y + dy });
      const kept = settleNotes(relinkNotes(dropped, noteChanges(dropped, new Map(seen))));
      const after = withFamilyLaidOut(kept, ROOT) ?? kept;
      expect([get(after, NOTE).x, get(after, NOTE).y], `${dx} ${dy}`).toEqual([home.x + dx, home.y + dy]);
    }
    const far = edit(scene, NOTE, { x: home.x + 9000 });
    const tidied = withFamilyTree(relinkNotes(far, noteChanges(far, new Map(seen))), FRAME)!;
    expect([get(tidied, NOTE).x, get(tidied, NOTE).y]).toEqual([home.x, home.y]);
    const nudged = edit(scene, NOTE, { x: home.x + 7 });
    const back = settleNotes(relinkNotes(nudged, noteChanges(nudged, new Map(seen))));
    expect(get(back, NOTE).x).toBe(home.x);
  });
});

describe("an undo of the opened strip", () => {
  it("gives an agent whose terminal opened since its size, not the strip's", () => {
    const strip = rect(get(scene, "k6"));
    const opened = withStripOpen(scene, ROOT, true)!;
    nodesStore.getState().update("k6", { minimized: undefined });
    const shown = withFamilyLaidOut(edit(opened, "k6", { width: 720, height: 440 }), "k6")!;
    expect(get(shown, "k6")).toMatchObject({ width: 720, height: 440 });
    // What the history kept of it: its box in the strip, and its mark.
    const undone = edit(shown, "k6", { ...strip, locked: true, customData: withFoldedIn(get(shown, "k6").customData, foldedInOf(get(scene, "k6"))) });
    const after = withFamilyLaidOut(undone, ROOT)!;
    expect(get(after, "k6")).toMatchObject({ width: 720, height: 440, locked: false });
    expect(isFoldedIn(get(after, "k6"))).toBe(false);
    apart(after);
  });
});

describe("what stands under the parent changes size", () => {
  it("a board that grows pushes the sub-agents' column, and gives the room back", () => {
    const wider = withBoardWidth(scene, BOARD, get(scene, BOARD).width + 252)!;
    expect(get(wider, "k3").x).toBe(get(scene, "k3").x + 252);
    expect(inFrame(wider, "k3")).toBe(true);
    apart(wider);
    const back = withBoardWidth(wider, BOARD, get(scene, BOARD).width)!;
    expect(get(back, "k3").x).toBe(get(scene, "k3").x);
  });

  it("an output its agent sizes pushes what stands under it", () => {
    const output = newOutput();
    const made = withItemPlaced(scene, output, ROOT, {} as never);
    apart(made);
    const taller = withOutputSize(made, "out", { width: 900, height: 900 });
    expect(rect(get(taller, "out"))).toMatchObject({ width: 900, height: 900 });
    expect(inFrame(taller, "out")).toBe(true);
    apart(taller);
  });
});

it("the line to what a parent makes goes straight down from the start", () => {
  const output = newOutput();
  const made = withWiresSettled(withWire(withItemPlaced(scene, output, ROOT, {} as never), ROOT, "out"));
  const wire = made.find((e) => e.type === "arrow" && e.startBinding?.elementId === ROOT && e.endBinding?.elementId === "out") as ExcalidrawArrowElement;
  expect(wire.points).toHaveLength(2);
  expect(Math.abs(wire.points[1][0])).toBeLessThan(0.5);
});

it("a layout while the eraser is the tool changes nothing it would not change without it", () => {
  const erasing = scene.map((e) => (e.type === "embeddable" && !e.locked ? ({ ...e, locked: true, customData: { ...e.customData, [ERASER_MARK]: true } } as ExcalidrawElement) : e));
  expect(withFamilyLaidOut(erasing, ROOT)).toBeNull();
});

it("an elbow arrow the user drew between two nodes follows them", () => {
  const plain = withWire(scene, "k3", "k7").find((e) => !scene.some((was) => was.id === e.id)) as ExcalidrawArrowElement;
  const drawn = { ...plain, id: "mine", customData: undefined } as unknown as ExcalidrawElement;
  const before = [...scene, drawn];
  // k3 shrinks to its card: k7 moves up.
  nodesStore.getState().update("k3", { minimized: true });
  const after = withFamilyLaidOut(edit(before, "k3", { width: 280, height: 68 }), "k3")!;
  const arrow = get(after, "mine") as ExcalidrawArrowElement;
  const [k3, k7] = [get(after, "k3"), get(after, "k7")];
  const [dx, dy] = arrow.points[arrow.points.length - 1];
  const end = { x: arrow.x + dx, y: arrow.y + dy };
  const near = (p: { x: number; y: number }, e: ExcalidrawElement) => p.x >= e.x - 10 && p.x <= e.x + e.width + 10 && p.y >= e.y - 10 && p.y <= e.y + e.height + 10;
  expect(near(arrow, k3)).toBe(true);
  expect(near(end, k7)).toBe(true);
});

it("the note of a folded agent goes where its strip goes", () => {
  const note = { ...get(scene, NOTE), id: "n5", customData: { ...get(scene, NOTE).customData, note: { of: "k5", x: "right", dx: 16, y: "top", dy: 0 } } } as ExcalidrawElement;
  const folded = withFamilyLaidOut([...scene, note], ROOT) ?? [...scene, note];
  const laid = settleNotes(isFoldedIn(get(folded, "n5")) ? folded : familiesSettled(folded));
  expect(isFoldedIn(get(laid, "n5"))).toBe(true);
  const moved = settleNotes(laid.map((e) => (e.id === FRAME || e.frameId === FRAME ? ({ ...e, x: e.x + 5000 } as ExcalidrawElement) : e)));
  expect(rect(get(moved, "n5"))).toEqual(rect(get(moved, "k5")));
  expect(noteLinkOf(get(moved, "n5"))).toEqual(noteLinkOf(get(laid, "n5")));
});

it("one that comes out of the strip leaves the terminal the user types in where it is", () => {
  // k3 shrank to its card, its group not closed up yet: the user types in k7, under it.
  nodesStore.getState().update("k3", { minimized: true });
  const shrunk = edit(scene, "k3", { width: 280, height: 68 });
  canvasStore.setState({ activeNode: "k7" });
  nodesStore.getState().update("k5", { minimized: undefined, lastReport: undefined });
  const after = withFamilyLaidOut(edit(shrunk, "k5", { width: 720, height: 440 }), "k5")!;
  expect(rect(get(after, "k7"))).toEqual(rect(get(scene, "k7")));
  expect(isFoldedIn(get(after, "k5"))).toBe(false);
  expect(foldedIn(after, ROOT)).toHaveLength(6);
  apart(after);
  canvasStore.setState({ activeNode: null });
  const closed = withFamilyLaidOut(after, ROOT)!;
  expect(get(closed, "k7").y).toBeLessThan(get(scene, "k7").y);
  apart(closed);
});

it("two families in one group settle in one load", () => {
  const second = messyFamily([], { x: 700, y: 2600 })
    .filter((e) => ["root", "k1", "k2"].includes(e.id) || ["w-k1", "w-k2"].includes(e.id))
    .map((e) => ({
      ...e,
      id: `${e.id}-b`,
      ...(e.type === "arrow" ? { startBinding: { ...e.startBinding!, elementId: `${e.startBinding!.elementId}-b` }, endBinding: { ...e.endBinding!, elementId: `${e.endBinding!.elementId}-b` } } : {}),
    })) as ExcalidrawElement[];
  const nodes = nodesStore.getState().nodes as Record<string, { payload: object }>;
  const more = Object.fromEntries(["root", "k1", "k2"].map((id) => [`${id}-b`, { ...nodes[id], payload: { ...nodes[id].payload, minimized: undefined, lastReport: undefined, ...(id === "root" ? {} : { spawnedBy: "root-b" }) } }]));
  nodesStore.setState({ nodes: { ...nodes, ...more } as never });
  const settled = familiesSettled([...messyFamily(["k3", "k7"]), ...second]);
  expect(familiesSettled(settled)).toBe(settled);
});
