import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { arrangedLayoutOf, createGroupFrame } from "@/canvas/groups";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { arrangedElements, type ArrangeInput } from "./arrange";
import type { ArrangeLayout } from "./arrangeLayout";
import { anchorsOf } from "./attachments";
import { frameAround, GROUP_GAP, overlap, PADDING, PADDING_TOP, ROW_GAP } from "./groupLayout";
import { isDownTree, isPinned } from "./spawnLayout";
import { spawnedBy, spawnLayoutOf } from "./spawnTree";
import { placeTerminal } from "./terminals";
import { rerouteWires, withWire } from "./wires";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

/**
 * A group its own Arrange laid out keeps that layout (its frame's mark, `arrangedLayoutOf`): the spawn reflow (a new
 * sub-agent, a close, a terminal expanding or minimizing as its agent works and reports) lays the group out in it again.
 */

const { width: W, height: H } = NODE_SIZE.terminal;
const TAB = { width: 280, height: 68 };

const node = (kind: "terminal" | "kanban", id: string, x: number, y: number, fields: Partial<ExcalidrawElement> = {}) =>
  ({ ...(createNodeElement(kind, { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y, frameId: null, ...fields }) as ExcalidrawElement;
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;
const at = (elements: readonly ExcalidrawElement[], id: string) => ({ x: get(elements, id).x, y: get(elements, id).y });
const apart = (elements: readonly ExcalidrawElement[], ids: readonly string[]) =>
  ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => expect(overlap(get(elements, a), get(elements, b)), `${a} ${b}`).toBe(0)));
const inFrame = (elements: readonly ExcalidrawElement[], ids: readonly string[], frameId: string) => {
  const frame = get(elements, frameId);
  for (const id of ids) {
    const e = get(elements, id);
    expect(e.frameId, id).toBe(frameId);
    expect(e.x + e.width, id).toBeLessThanOrEqual(frame.x + frame.width);
    expect(e.y + e.height, id).toBeLessThanOrEqual(frame.y + frame.height);
  }
};

function record(spawnedBy?: string, minimized = false) {
  const payload: TerminalPayload = { title: "", name: "", agent: "claude", cwd: "/", shell: "default", command: "", ...(spawnedBy ? { spawnedBy } : {}), ...(minimized ? { minimized } : {}) };
  return { workspaceId: "w", kind: "terminal" as const, payload };
}
const minimized = (id: string) => terminalOf(nodesStore.getState().nodes[id])?.minimized === true;
const setMinimized = (id: string, on: boolean) => {
  const r = nodesStore.getState().nodes[id] as ReturnType<typeof record>;
  nodesStore.setState({ nodes: { ...nodesStore.getState().nodes, [id]: { ...r, payload: { ...r.payload, minimized: on || undefined } } } });
};
const resized = (elements: readonly ExcalidrawElement[], id: string, size: { width: number; height: number }) =>
  rerouteWires(
    elements.map((e) => (e.id === id ? ({ ...e, ...size, version: e.version + 1 } as ExcalidrawElement) : e)),
    new Set([id]),
  );

/** The user's Arrange, as arrangeWorkspace asks it: the group alone (`only`), or the canvas; Auto-arrange's has no `clearTreeMarks`. */
const arranged = (elements: readonly ExcalidrawElement[], layout: ArrangeLayout, rest: Partial<ArrangeInput> = {}) => {
  const result = arrangedElements({ elements, parentOf: spawnedBy, isMinimized: minimized, attachedTo: anchorsOf(elements), layout, clearTreeMarks: true, ...rest });
  return result ? [...rerouteWires(result.elements, result.movedNodeIds)] : [...elements];
};

const ids = ["root", "k1", "k2", "k3", "k4"];

/** "Batman's sub-agents" as the flowchart left it: Batman, then his sub-agents in a column right of him, the last three tabs. */
function family(): ExcalidrawElement[] {
  const frame = { ...(createGroupFrame({ x: 0, y: 0, width: 1, height: 1 }, "Batman's sub-agents", { role: "general", pantheon: "dc" }) as unknown as ExcalidrawElement), id: "g" } as ExcalidrawElement;
  const root = node("terminal", "root", PADDING, PADDING_TOP, { frameId: "g" });
  const column = root.x + W + GROUP_GAP;
  const k1 = node("terminal", "k1", column, root.y, { frameId: "g" });
  const tabs = ["k2", "k3", "k4"].map((id, i) => node("terminal", id, column, root.y + H + ROW_GAP + i * (TAB.height + ROW_GAP), { frameId: "g", ...TAB }));
  const members = [root, k1, ...tabs];
  let scene: ExcalidrawElement[] = [...members, { ...frame, ...frameAround(members) } as ExcalidrawElement];
  for (const id of ["k1", "k2", "k3", "k4"]) scene = withWire(scene, "root", id, "calm", true);
  return scene;
}

beforeEach(() => {
  nodesStore.setState({ nodes: { root: record(), k1: record("root"), k2: record("root", true), k3: record("root", true), k4: record("root", true), k5: record("root") } });
});

describe("a group laid out by its own Arrange", () => {
  it("keeps the layout on its frame, and the reflow lays nothing out again", () => {
    const after = arranged(family(), "columns-2", { only: ["g"] });
    expect(arrangedLayoutOf(get(after, "g"))).toBe("columns-2");
    expect(after.filter((e) => isPinned(e) || isDownTree(e)).map((e) => e.id)).toEqual([]);
    for (const id of ids) expect(spawnLayoutOf(after, id), id).toBeNull();
  });

  it("lays a tab that expands out in its place, and puts it back where it stood when it minimizes again: no member over another, all in the frame", () => {
    const after = arranged(family(), "columns-2", { only: ["g"] });
    // New work for k3: it expands where it stands, then the reflow its expansion asks for.
    setMinimized("k3", false);
    const grown = resized(after, "k3", { width: W, height: H });
    const expanded = spawnLayoutOf(grown, "k3")!;
    expect(expanded).not.toBeNull();
    apart(expanded, ids);
    inFrame(expanded, ids, "g");
    expect(spawnLayoutOf(expanded, "k3")).toBeNull();
    // Its place in the layout kept: the agents after it make room, none before it moves.
    for (const id of ["root", "k1", "k2"]) expect(at(expanded, id), id).toEqual(at(after, id));
    // Its report: it minimizes again, and every agent is back where it stood.
    setMinimized("k3", true);
    const back = spawnLayoutOf(resized(expanded, "k3", TAB), "k3")!;
    apart(back, ids);
    inFrame(back, ids, "g");
    for (const id of ids) expect(at(back, id), id).toEqual(at(after, id));
    expect(spawnLayoutOf(back, "k3")).toBeNull();
  });

  it("lays a new sub-agent out in the group's layout, the others in it too", () => {
    const after = arranged(family(), "row", { only: ["g"] });
    const placed = withWire(placeTerminal(after, node("terminal", "k5", 0, 0), "g"), "root", "k5", undefined, true);
    const laid = spawnLayoutOf(placed, "k5")!;
    expect(laid).not.toBeNull();
    // One row, the minimized ones in it too, the new one last; the others where they stood.
    for (const id of [...ids, "k5"]) expect(at(laid, id).y, id).toBe(at(laid, "root").y);
    for (const id of ids) expect(at(laid, id).x, id).toBeLessThan(at(laid, "k5").x);
    for (const id of ids) expect(at(laid, id), id).toEqual(at(after, id));
    apart(laid, [...ids, "k5"]);
    inFrame(laid, [...ids, "k5"], "g");
    expect(spawnLayoutOf(laid, "k5")).toBeNull();
  });

  it("puts its minimized agents in the layout picked too: one row, one column, N columns, the grid's columns, under their spawner", () => {
    const scene = family();
    const xs = (elements: readonly ExcalidrawElement[]) => new Set(ids.map((id) => at(elements, id).x)).size;
    const row = arranged(scene, "row", { only: ["g"] });
    for (const id of ids) expect(at(row, id).y, id).toBe(PADDING_TOP);
    expect(xs(row)).toBe(ids.length);
    const column = arranged(scene, "column", { only: ["g"] });
    for (const id of ids) expect(at(column, id).x, id).toBe(PADDING);
    ids.slice(1).forEach((id, i) => expect(at(column, id).y, id).toBeGreaterThan(at(column, ids[i]).y));
    // Five agents: two columns of the 2 columns, the grid's column of four and the one after it, three columns of the 3.
    expect(xs(arranged(scene, "columns-2", { only: ["g"] }))).toBe(2);
    expect(xs(arranged(scene, "columns-3", { only: ["g"] }))).toBe(3);
    const grid = arranged(scene, "grid", { only: ["g"] });
    expect(xs(grid)).toBe(2);
    expect(ids.filter((id) => at(grid, id).x === PADDING)).toHaveLength(4);
    // The tree: every sub-agent, minimized or not, in the rows under Batman.
    const tree = arranged(scene, "tree", { only: ["g"] });
    for (const id of ["k1", "k2", "k3", "k4"]) expect(at(tree, id).y, id).toBeGreaterThanOrEqual(at(tree, "root").y + H + GROUP_GAP);
    for (const laid of [row, column, grid, tree]) {
      apart(laid, ids);
      inFrame(laid, ids, "g");
    }
    // What the canvas's Arrange does to a group is as before: its tabs in rows under the rest.
    const canvas = arranged([...scene, node("terminal", "far", 20000, 0)], "row");
    expect(at(canvas, "k2").y).toBeGreaterThan(at(canvas, "root").y + H);
  });

  it("gives way to a drag: the mark off, the one dragged kept where the user put it, the family laid out as one around it", () => {
    const after = arranged(family(), "row", { only: ["g"] });
    const dragged = after.map((e) => (e.id === "k1" ? ({ ...e, y: e.y + 300 } as ExcalidrawElement) : e));
    const kept = spawnLayoutOf(dragged, "k1", ["k1"], true)!;
    expect(kept).not.toBeNull();
    expect(arrangedLayoutOf(get(kept, "g"))).toBeNull();
    // Not one pinned but the one the user moved: pins on all of them kept a group in rows nobody had put there (2026-12-17).
    expect(kept.filter((e) => isPinned(e)).map((e) => e.id)).toEqual(["k1"]);
    for (const id of ["root", "k1"]) expect(at(kept, id), id).toEqual(at(dragged, id));
    const column = new Set(["k2", "k3", "k4"].map((id) => at(kept, id).x));
    expect(column.size).toBe(1);
    expect([...column][0]).toBeGreaterThanOrEqual(at(kept, "root").x + W + GROUP_GAP);
    apart(kept, ids);
    inFrame(kept, ids, "g");
    expect(spawnLayoutOf(kept, "k1")).toBeNull();
  });

  it("has one owner of its shape whatever arranges it after: no reflow lays it out again", () => {
    const own = arranged(family(), "row", { only: ["g"] });
    const board = node("kanban", "board", PADDING, 3000, { frameId: "g", customData: { ...createNodeElement("kanban", { x: 0, y: 0 }).customData, attachedTo: "root" } });
    const withBoard = family().flatMap((e) => (e.id === "g" ? [board, { ...e, height: 3500 } as ExcalidrawElement] : [e]));
    const far = node("terminal", "far", 20000, 0);
    nodesStore.setState({ nodes: { ...nodesStore.getState().nodes, far: record() } });
    const scenes: Record<string, ExcalidrawElement[]> = {
      "the group's own row": own,
      "the group's own tree": arranged(family(), "tree", { only: ["g"] }),
      "the group's own tree, its family carrying a board": arranged(withBoard, "tree", { only: ["g"] }),
      "the canvas's grid after the group's row": arranged([...own, far], "grid"),
      "the canvas's tree after the group's row": arranged([...own, far], "tree"),
      "Auto-arrange as a tree after the group's row": arranged([...own, far], "tree", { clearTreeMarks: false }),
      "the canvas's tree": arranged([...family(), far], "tree"),
    };
    for (const [name, scene] of Object.entries(scenes)) for (const id of ids) expect(spawnLayoutOf(scene, id), `${name}: ${id}`).toBeNull();
    // The canvas's tree and Auto-arrange leave the group's own layout as it is: the family moves whole, its mark kept.
    for (const name of ["the canvas's tree after the group's row", "Auto-arrange as a tree after the group's row"]) {
      expect(arrangedLayoutOf(get(scenes[name], "g")), name).toBe("row");
      expect(isDownTree(get(scenes[name], "root")), name).toBe(false);
    }
    expect(arrangedLayoutOf(get(scenes["the group's own tree"], "g"))).toBeNull();
    expect(isDownTree(get(scenes["the group's own tree"], "root"))).toBe(true);
    expect(arrangedLayoutOf(get(scenes["the group's own tree, its family carrying a board"], "g"))).toBe("tree");
  });
});
