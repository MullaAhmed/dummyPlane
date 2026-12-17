import { describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { arrangedLayoutOf, arrangedOrderOf, createGroupFrame, type Rect } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import { cachedElements, editStoredScene, rememberScene } from "@/canvas/sceneCache";
import type { SavedAppState } from "@/canvas/sceneSync";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { arrangedElements } from "./arrange";
import { anchorsOf } from "./attachments";
import { FIT_FROM, withGroupsFitted } from "./groupFit";
import { withGroupItemsKept } from "./groupItemsWatch";
import { cellAt, groupGrid, overlap, PADDING, PADDING_BOTTOM } from "./groupLayout";
import { layoutSpawnTree } from "./spawnLayout";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined), saveScene: vi.fn().mockResolvedValue(undefined), loadWorkspace: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

/**
 * A group shrinks when an agent leaves it, laid out again where it stands; the undo that brings the agent back brings
 * the group back as it stood (./groupFit.ts; the user's report, 2026-12-17: "if agents close then the groups should resize").
 */

const terminal = (id: string, x: number, y: number, frameId: string | null = null) =>
  ({ ...(createNodeElement("terminal", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y, frameId }) as ExcalidrawElement;
const frame = (id: string, rect: Rect) => ({ ...(createGroupFrame(rect, id, { role: "general", pantheon: "norse" }) as unknown as ExcalidrawElement), id }) as ExcalidrawElement;
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;
const rect = (elements: readonly ExcalidrawElement[], id: string): Rect => {
  const e = get(elements, id);
  return { x: e.x, y: e.y, width: e.width, height: e.height };
};
const bump = (e: ExcalidrawElement, fields: Partial<ExcalidrawElement>) => ({ ...e, ...fields, version: e.version + 1 }) as ExcalidrawElement;
const closed = (elements: readonly ExcalidrawElement[], id: string) => elements.map((e) => (e.id === id ? bump(e, { isDeleted: true }) : e));
/** An undo of the close: the element live again, where it stood when it closed. */
const reopened = (elements: readonly ExcalidrawElement[], id: string, was: readonly ExcalidrawElement[]) =>
  elements.map((e) => (e.id === id ? bump(get(was, id), { isDeleted: false, version: e.version + 1 }) : e));
/** The frame of a fresh group of `count` agents: its size alone. */
const sizeOf = (count: number) => ({ width: groupGrid(count).width, height: groupGrid(count).height });
/** No two live nodes of `ids` overlap. */
const apart = (elements: readonly ExcalidrawElement[], ids: readonly string[]) =>
  ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => expect(overlap(get(elements, a), get(elements, b)), `${a} / ${b}`).toBe(0)));
/** The frame `frameId` fits its live members: the grid's padding right of and under them, no more. */
function expectTight(elements: readonly ExcalidrawElement[], frameId: string) {
  const f = get(elements, frameId);
  const members = elements.filter((e) => !e.isDeleted && e.frameId === frameId);
  expect(f.x + f.width).toBe(Math.max(...members.map((m) => m.x + m.width)) + PADDING);
  expect(f.y + f.height).toBe(Math.max(...members.map((m) => m.y + m.height)) + PADDING_BOTTOM);
}

function records(spawned: Record<string, string | null>) {
  const nodes: Record<string, { workspaceId: string; kind: "terminal"; payload: TerminalPayload }> = {};
  for (const [id, parent] of Object.entries(spawned)) {
    nodes[id] = { workspaceId: "w", kind: "terminal", payload: { title: "", name: id, agent: "claude", cwd: "/", shell: "default", command: "", ...(parent ? { spawnedBy: parent } : {}) } };
  }
  nodesStore.setState({ nodes });
}

/** Group g of three agents in a column, a group n right of it and a lone agent under it. */
function columnScene(size: Partial<Rect> = {}) {
  const grid = groupGrid(3);
  const g = frame("g", { x: 0, y: 0, width: grid.width, height: grid.height, ...size });
  const members = [0, 1, 2].map((row) => terminal(`a${row}`, cellAt(g, 0, row).x, cellAt(g, 0, row).y, "g"));
  const n = frame("n", { x: 3000, y: 0, ...sizeOf(1) });
  return [...members, g, terminal("n0", 3000 + PADDING, 48, "n"), n, terminal("lone", 0, 4000)];
}

describe("a group an agent left", () => {
  it("closes up and shrinks when one of its agents closes; the undo brings it back as it stood", () => {
    records({ a0: null, a1: null, a2: null, n0: null, lone: null });
    const before = columnScene();
    const fitted = withGroupsFitted(before, closed(before, "a1"))!;
    // The one under it took its cell; the frame holds two rows, its corner where it stood.
    expect(rect(fitted, "a2")).toEqual(cellAt(get(before, "g"), 0, 1));
    expect(rect(fitted, "g")).toEqual({ x: 0, y: 0, ...sizeOf(2) });
    expectTight(fitted, "g");
    // Around it, nothing moved: a frame that shrinks pulls nothing back.
    for (const id of ["n", "n0", "lone"]) expect(get(fitted, id)).toBe(get(before, id));
    expect(get(fitted, "g").customData?.[FIT_FROM]).toBeDefined();

    const back = withGroupsFitted(fitted, reopened(fitted, "a1", before))!;
    for (const id of ["g", "a0", "a1", "a2"]) expect(rect(back, id), id).toEqual(rect(before, id));
    expect(get(back, "a1").frameId).toBe("g");
    expect(get(back, "g").customData?.[FIT_FROM]).toBeUndefined();
    apart(back, ["a0", "a1", "a2"]);
  });

  it("shrinks a frame the user enlarged by hand, and gives it back with the undo", () => {
    records({ a0: null, a1: null, a2: null, n0: null, lone: null });
    const before = columnScene({ width: 2500, height: 2600 });
    const fitted = withGroupsFitted(before, closed(before, "a2"))!;
    expect(rect(fitted, "g")).toEqual({ x: 0, y: 0, ...sizeOf(2) });
    const back = withGroupsFitted(fitted, reopened(fitted, "a2", before))!;
    expect(rect(back, "g")).toEqual({ x: 0, y: 0, width: 2500, height: 2600 });
  });

  it("closes up when one is dragged out of it (the canvas's watch), and stands as it was when the drag is undone", () => {
    records({ a0: null, a1: null, a2: null, n0: null, lone: null });
    const before = columnScene();
    // Excalidraw takes a node dragged out of its frame out of it.
    const dragged = before.map((e) => (e.id === "a0" ? bump(e, { x: e.x + 1500, frameId: null }) : e));
    const out = withGroupItemsKept(before, dragged);
    expect(rect(out, "a1")).toEqual(cellAt(get(before, "g"), 0, 0));
    expect(rect(out, "g")).toEqual({ x: 0, y: 0, ...sizeOf(2) });
    expect(get(out, "a0").x).toBe(get(before, "a0").x + 1500);
    // The undo of the drag: back in the frame, where it stood.
    const undone = out.map((e) => (e.id === "a0" ? bump(get(before, "a0"), { version: e.version + 1 }) : e));
    const back = withGroupItemsKept(out, undone);
    for (const id of ["g", "a0", "a1", "a2"]) expect(rect(back, id), id).toEqual(rect(before, id));
  });

  it("leaves a group alone when its last agent leaves", () => {
    records({ a0: null });
    const g = frame("g", { x: 0, y: 0, ...sizeOf(1) });
    const scene = [terminal("a0", PADDING, 48, "g"), g];
    expect(withGroupsFitted(scene, closed(scene, "a0"))).toBeNull();
  });
});

describe("a family's group (a spawner and its sub-agents)", () => {
  /** Thor and two sub-agents in Thor's group, laid out as the spawn layout lays them out. */
  function family() {
    records({ thor: null, c1: "thor", c2: "thor" });
    const g = frame("g", { x: 0, y: 0, ...sizeOf(1) });
    const scene = [terminal("thor", PADDING, 48, "g"), terminal("c1", 5000, 5000, "g"), terminal("c2", 5000, 9000, "g"), g];
    const laid = layoutSpawnTree(scene, (id) => ({ c1: "thor", c2: "thor" })[id] ?? null, "c2")!;
    return laid.map((e) => (e.id === "g" ? bump(e, { width: Math.max(...laid.filter((m) => m.frameId === "g").map((m) => m.x + m.width)) + PADDING - e.x, height: Math.max(...laid.filter((m) => m.frameId === "g").map((m) => m.y + m.height)) + PADDING_BOTTOM - e.y }) : e));
  }
  const parentOf = (id: string) => ({ c1: "thor", c2: "thor" })[id] ?? null;

  it("is tight after a sub-agent closes, whether the spawn reflow comes before the fit (on screen) or after it (a canvas not shown)", () => {
    const before = family();
    expectTight(before, "g");
    expect(get(before, "c2").y).toBeGreaterThan(get(before, "c1").y);
    const gone = closed(before, "c1");
    // On screen: the reflow, then the watch's fit.
    const reflowed = layoutSpawnTree(gone, parentOf, "thor") ?? gone;
    const onScreen = withGroupsFitted(before, reflowed)!;
    expectTight(onScreen, "g");
    expect(get(onScreen, "g").height).toBeLessThan(get(before, "g").height);
    // Off screen: the fit, then the reflow, which finds nothing to do.
    const offScreen = withGroupsFitted(before, gone)!;
    expectTight(offScreen, "g");
    expect(layoutSpawnTree(offScreen, parentOf, "thor")).toBeNull();
    expect(rect(offScreen, "g")).toEqual(rect(onScreen, "g"));
    // The undo: the group as it stood.
    const back = withGroupsFitted(offScreen, reopened(offScreen, "c1", before))!;
    for (const id of ["g", "thor", "c1", "c2"]) expect(rect(back, id), id).toEqual(rect(before, id));
  });

  it("is laid out again in the layout its own Arrange gave it, and shrinks", () => {
    const start = family();
    const row = arrangedElements({ elements: start, parentOf, isMinimized: () => false, attachedTo: anchorsOf(start), only: ["g"], layout: "row", clearTreeMarks: true })!.elements;
    expect(arrangedLayoutOf(get(row, "g"))).toBe("row");
    const fitted = withGroupsFitted(row, closed(row, "c1"))!;
    // One row: Thor, then c2 where c1 stood.
    expect(rect(fitted, "c2")).toEqual(rect(row, "c1"));
    expect(get(fitted, "g").width).toBeLessThan(get(row, "g").width);
    expect(arrangedLayoutOf(get(fitted, "g"))).toBe("row");
    expect(arrangedOrderOf(get(fitted, "g"))).not.toContain("c1");
    const back = withGroupsFitted(fitted, reopened(fitted, "c1", row))!;
    for (const id of ["g", "thor", "c1", "c2"]) expect(rect(back, id), id).toEqual(rect(row, id));
    // Its layout's order as it was, c1 in its place: the next reflow keeps it there.
    expect(arrangedOrderOf(get(back, "g"))).toEqual(arrangedOrderOf(get(row, "g")));
  });
});

it("on a canvas not shown: a close shrinks the group, and the tool's Undo brings it back as it stood", () => {
  records({ a0: null, a1: null, a2: null, n0: null, lone: null });
  const before = columnScene();
  rememberScene("hidden", before, { scrollX: 0, scrollY: 0, zoom: { value: 1 } } as SavedAppState, {}, []);
  editStoredScene("hidden", closed(before, "a1"));
  const fitted = cachedElements("hidden")!;
  expect(rect(fitted, "g")).toEqual({ x: 0, y: 0, ...sizeOf(2) });
  editStoredScene("hidden", reopened(fitted, "a1", before));
  const back = cachedElements("hidden")!;
  for (const id of ["g", "a0", "a1", "a2"]) expect(rect(back, id), id).toEqual(rect(before, id));
});
