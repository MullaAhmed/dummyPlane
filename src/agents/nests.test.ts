import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { arrangedLayoutOf, createGroupFrame, type Rect } from "@/canvas/groups";
import { heldOf, nestLinkOf, nestsOf, withHeld, withNestLink } from "@/canvas/nests";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { arrangedElements, type ArrangeInput } from "./arrange";
import { anchorsOf } from "./attachments";
import { cellAt, frameAround, GROUP_GAP, groupGrid, overlap, PADDING, PADDING_TOP } from "./groupLayout";
import { nestPlaces, withNestsFollowed, withNestsKept, withNewNest } from "./nests";
import { placeBeside } from "./placeBeside";
import { groupingOf } from "./selectionGroup";
import { spawnedBy, spawnLayoutOf } from "./spawnTree";
import { placeTerminal } from "./terminals";
import { rerouteWires, withWire } from "./wires";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

/** Groups of groups (./nests.ts): a nest around two groups, kept around them whatever happens in them. */

const { width: W } = NODE_SIZE.terminal;

const terminal = (id: string, x: number, y: number, frameId: string | null = null) =>
  ({ ...(createNodeElement("terminal", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y, frameId }) as ExcalidrawElement;
const group = (id: string, rect: Rect) => ({ ...(createGroupFrame(rect, id, { role: "general", pantheon: "norse" }) as unknown as ExcalidrawElement), id }) as ExcalidrawElement;
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;
const at = (elements: readonly ExcalidrawElement[], id: string) => ({ x: get(elements, id).x, y: get(elements, id).y });
const within = (inner: Rect, outer: Rect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;

function record(spawnedBy?: string) {
  const payload: TerminalPayload = { title: "", name: "", agent: "claude", cwd: "/", shell: "default", command: "", ...(spawnedBy ? { spawnedBy } : {}) };
  return { workspaceId: "w", kind: "terminal" as const, payload };
}

/** A group of `ids` terminals in one column, its frame's corner at (x, y). */
function column(frameId: string, x: number, y: number, ids: readonly string[]): ExcalidrawElement[] {
  const grid = groupGrid(Math.max(ids.length, 1));
  const frame = group(frameId, { x, y, width: grid.width, height: grid.height });
  return [...ids.map((id, row) => terminal(id, cellAt(frame, 0, row).x, cellAt(frame, 0, row).y, frameId)), frame];
}

/** Batman's group (Batman and his first sub-agent, side by side) and Diana's, nested; a neighbour right of the nest. */
function nested(): ExcalidrawElement[] {
  const root = terminal("root", PADDING, PADDING_TOP, "a");
  const kid = terminal("kid", root.x + W + GROUP_GAP, root.y, "a");
  const a = group("a", frameAround([root, kid]));
  const b = column("b", a.x + a.width + GROUP_GAP, 0, ["diana"]);
  const scene = withWire([root, kid, a, ...b], "root", "kid", "calm", true);
  const made = withNewNest(scene, ["a", "b"], "greek").elements;
  const nest = made.find((e) => heldOf(e).length > 0)!;
  const neighbour = terminal("u", nest.x + nest.width + GROUP_GAP, nest.y + PADDING_TOP);
  return [...made.map((e) => (e.id === nest.id ? ({ ...e, id: "n" } as ExcalidrawElement) : nestLinkOf(e) ? ({ ...e, customData: withNestLink(e.customData, "n") } as ExcalidrawElement) : e)), neighbour];
}

/** The nest wraps both its groups, which stand clear of each other and of `others`. */
function kept(elements: readonly ExcalidrawElement[], others: readonly string[] = ["u"]) {
  const nest = get(elements, "n");
  expect(nestsOf(elements).get("n")?.map((c) => c.id)).toEqual(["a", "b"]);
  for (const id of ["a", "b"]) expect(within(get(elements, id), nest), id).toBe(true);
  expect(overlap(get(elements, "a"), get(elements, "b"))).toBe(0);
  for (const other of others) {
    expect(overlap(get(elements, other), get(elements, "a")), other).toBe(0);
    expect(overlap(get(elements, other), get(elements, "b")), other).toBe(0);
    expect(overlap(get(elements, other), nest), other).toBe(0);
  }
}

beforeEach(() => {
  nodesStore.setState({ nodes: { root: record(), kid: record("root"), k2: record("root"), diana: record(), u: record() } });
});

describe("Group on two groups", () => {
  it("makes a nest around them, behind them, each keeping its frame and members; a loose one with them, or a nest, is refused", () => {
    const scene = [...column("a", 0, 0, ["x"]), ...column("b", 1200, 0, ["y"]), terminal("loose", 0, 3000)];
    // A frame, or any member of it, counts as its group.
    const grouping = groupingOf(scene, ["a", "y"]);
    expect([grouping.nest, grouping.blocked]).toEqual([["a", "b"], null]);
    const { elements, frame } = withNewNest(scene, grouping.nest!, "greek");
    expect(elements.findIndex((e) => e.id === frame.id)).toBeLessThan(elements.findIndex((e) => e.id === "a"));
    expect(nestsOf(elements).get(frame.id)?.map((c) => c.id)).toEqual(["a", "b"]);
    expect(get(elements, "x").frameId).toBe("a");
    expect(groupingOf(scene, ["a", "b", "loose"]).blocked).toBe("looseWithGroups");
    const third = column("c", 0, 6000, ["z"]);
    expect(groupingOf([...elements, ...third], [frame.id, "c"]).blocked).toBe("alreadyNested");
    expect(groupingOf([...elements, ...third], ["a", "c"]).blocked).toBe("alreadyNested");
  });

  it("goes when one group is left, its last group on its own; fits the ones left when more stay", () => {
    const three = withNewNest([...column("a", 0, 0, ["x"]), ...column("b", 1200, 0, ["y"]), ...column("c", 2400, 0, ["z"])], ["a", "b", "c"], "greek");
    const nestId = three.frame.id;
    const lessC = withNestsKept(three.elements.map((e) => (e.id === "c" || e.frameId === "c" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e)));
    // c, only deleted, stays listed (an undo brings it back in); the nest fits the two left.
    expect(heldOf(get(lessC, nestId))).toEqual(["a", "b", "c"]);
    expect(nestsOf(lessC).get(nestId)?.map((g) => g.id)).toEqual(["a", "b"]);
    expect(get(lessC, nestId).width).toBeLessThan(get(three.elements, nestId).width);
    expect(withNestsKept(lessC)).toBe(lessC);
    const lessB = withNestsKept(lessC.map((e) => (e.id === "b" || e.frameId === "b" ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e)));
    expect(get(lessB, nestId).isDeleted).toBe(true);
    expect(nestsOf(lessB).size).toBe(0);
  });

  it("takes back each of three groups an undo brings back: one deleted, then two in turn", () => {
    const three = withNewNest([...column("a", 0, 0, ["x"]), ...column("b", 1200, 0, ["y"]), ...column("c", 2400, 0, ["z"])], ["a", "b", "c"], "greek");
    const nestId = three.frame.id;
    const scene = withNestsKept(three.elements);
    const deleted = (elements: readonly ExcalidrawElement[], frameId: string, on: boolean) =>
      elements.map((e) => (e.id === frameId || e.frameId === frameId ? ({ ...e, isDeleted: on } as ExcalidrawElement) : e));
    const groupsOf = (elements: readonly ExcalidrawElement[]) => nestsOf(elements).get(nestId)?.map((g) => g.id) ?? [];
    const lessC = withNestsKept(deleted(scene, "c", true));
    expect(groupsOf(lessC)).toEqual(["a", "b"]);
    const backC = withNestsKept(deleted(lessC, "c", false));
    expect(groupsOf(backC)).toEqual(["a", "b", "c"]);
    expect(nestLinkOf(get(backC, "c"))).toBe(nestId);
    expect([get(backC, nestId).x, get(backC, nestId).width]).toEqual([get(scene, nestId).x, get(scene, nestId).width]);
    // b, then c: the nest goes with the second; undo c, then b: it comes back around a and c, then all three.
    const lessBC = withNestsKept(deleted(withNestsKept(deleted(scene, "b", true)), "c", true));
    expect(get(lessBC, nestId).isDeleted).toBe(true);
    const undoC = withNestsKept(deleted(lessBC, "c", false));
    expect(groupsOf(undoC)).toEqual(["a", "c"]);
    const undoB = withNestsKept(deleted(undoC, "b", false));
    expect(groupsOf(undoB)).toEqual(["a", "b", "c"]);
    expect(withNestsKept(undoB)).toBe(undoB);
  });

  it("comes back with the group whose delete dissolved it, as an undo brings that group back (the Delete key, out of history)", () => {
    const made = withNewNest([...column("a", 0, 0, ["x"]), ...column("b", 1200, 0, ["y"])], ["a", "b"], "greek");
    const nestId = made.frame.id;
    const scene = withNestsKept(made.elements);
    const deleted = (elements: readonly ExcalidrawElement[], ids: readonly string[], on: boolean) =>
      elements.map((e) => (ids.includes(e.id) ? ({ ...e, isDeleted: on } as ExcalidrawElement) : e));
    // Delete on b: the scene watch dissolves the nest, out of the undo history.
    const gone = withNestsKept(deleted(scene, ["b", "y"], true));
    expect(get(gone, nestId).isDeleted).toBe(true);
    expect(nestsOf(gone).size).toBe(0);
    expect(withNestsKept(gone)).toBe(gone);
    // Ctrl+Z brings b back (Excalidraw's history): the watch brings the nest back around both, as it was.
    const undone = withNestsKept(deleted(gone, ["b", "y"], false));
    expect(get(undone, nestId).isDeleted).toBe(false);
    expect(nestsOf(undone).get(nestId)?.map((c) => c.id)).toEqual(["a", "b"]);
    expect(at(undone, nestId)).toEqual(at(scene, nestId));
    expect([get(undone, nestId).width, get(undone, nestId).height]).toEqual([get(scene, nestId).width, get(scene, nestId).height]);
    expect(withNestsKept(undone)).toBe(undone);
    // Delete on the nest itself, then Ctrl+Z: the nest is whole again; gone from the scene for good (a reload), its groups' links go.
    const nestDeleted = withNestsKept(deleted(scene, [nestId], true));
    expect(nestsOf(nestDeleted).size).toBe(0);
    expect(nestsOf(withNestsKept(deleted(nestDeleted, [nestId], false))).get(nestId)?.map((c) => c.id)).toEqual(["a", "b"]);
    const reloaded = withNestsKept(nestDeleted.filter((e) => e.id !== nestId));
    for (const id of ["a", "b"]) expect(nestLinkOf(get(reloaded, id)), id).toBeNull();
  });
});

describe("a nest kept around its groups", () => {
  it("1. stays around them as one grows: a new sub-agent, an output, a reflow; its other group and its neighbour pushed clear", () => {
    const scene = nested();
    // spawn_agent: the group's next cell, room made, the wire, the reflow.
    const placed = withWire(placeTerminal(scene, terminal("k2", 0, 0), "a"), "root", "k2", undefined, true);
    const laid = withNestsKept(spawnLayoutOf(placed, "k2") ?? placed);
    expect(get(laid, "k2").frameId).toBe("a");
    expect(within(get(laid, "k2"), get(laid, "a"))).toBe(true);
    // At its place in the flowchart, under its sibling, which stays: the nest's frame is no obstacle to its own groups.
    expect(at(laid, "kid")).toEqual(at(scene, "kid"));
    expect(get(laid, "k2").x).toBe(get(laid, "kid").x);
    expect(get(laid, "k2").y).toBeGreaterThan(get(laid, "kid").y);
    kept(laid);
    // show_output beside Batman: in his group, the group grown.
    const output = { ...(createNodeElement("output", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id: "out", frameId: null } as ExcalidrawElement;
    const shown = withNestsKept(placeBeside(laid, output, "root"));
    expect(get(shown, "out").frameId).toBe("a");
    kept(shown);
    // The group's own Arrange in one row, wider: its other group and the neighbour pushed right; then the reflow it keeps.
    const own = arrangedElements({ elements: shown, parentOf: spawnedBy, isMinimized: () => false, attachedTo: anchorsOf(shown), only: ["a"], layout: "row", clearTreeMarks: true });
    const row = withNestsKept(rerouteWires(own!.elements, own!.movedNodeIds));
    kept(row);
    expect(get(row, "b").x).toBeGreaterThan(get(shown, "b").x);
    expect(get(row, "u").x).toBeGreaterThan(get(shown, "u").x);
    expect(arrangedLayoutOf(get(row, "a"))).toBe("row");
    expect(spawnLayoutOf(row, "kid")).toBeNull();
  });

  it("2. takes its groups along when it moves, once each: a drag of its name, the undo of it, a drag with one of its groups", () => {
    const scene = withNestsKept(nested());
    const seen = nestPlaces(scene);
    const moveBy = (elements: readonly ExcalidrawElement[], ids: readonly string[], dx: number, dy: number) =>
      elements.map((e) => (ids.includes(e.id) || (e.frameId !== null && ids.includes(e.frameId)) ? ({ ...e, x: e.x + dx, y: e.y + dy } as ExcalidrawElement) : e));
    const dragged = withNestsKept(withNestsFollowed(moveBy(scene, ["n"], 300, 120), seen));
    for (const id of ["a", "b", "root", "kid", "diana"]) expect(at(dragged, id), id).toEqual({ x: get(scene, id).x + 300, y: get(scene, id).y + 120 });
    expect(at(dragged, "n")).toEqual({ x: get(scene, "n").x + 300, y: get(scene, "n").y + 120 });
    // Undo: the nest goes back, its groups follow it back.
    const undone = withNestsKept(withNestsFollowed(moveBy(dragged, ["n"], -300, -120), nestPlaces(dragged)));
    for (const id of ["n", "a", "b", "root", "diana"]) expect(at(undone, id), id).toEqual(at(scene, id));
    // Dragged with one of its groups selected: that one moved once, the other follows.
    const both = withNestsKept(withNestsFollowed(moveBy(scene, ["n", "a"], 0, 500), seen));
    for (const id of ["a", "b", "root", "diana"]) expect(at(both, id), id).toEqual({ x: get(scene, id).x, y: get(scene, id).y + 500 });
    // Two of three groups dragged together (the nest not selected): those two move, the nest fits them, the third stays;
    // and the change the fit makes moves nothing either, even when the nest only slid, at the same size.
    const three = withNestsKept(withNewNest([...column("p", 0, 0, ["p1"]), ...column("q", 1000, 0, ["q1"]), ...column("r", 2000, 0, ["r1"])], ["p", "q", "r"], "greek").elements);
    const threeSeen = nestPlaces(three);
    const slid = withNestsKept(withNestsFollowed(moveBy(three, ["p", "q"], 3000, 0), threeSeen));
    expect(at(slid, "r")).toEqual(at(three, "r"));
    expect(at(slid, "p")).toEqual({ x: get(three, "p").x + 3000, y: get(three, "p").y });
    const nestOfThree = [...nestsOf(slid).keys()][0];
    expect(get(slid, nestOfThree).width).toBe(get(three, nestOfThree).width);
    expect(withNestsKept(withNestsFollowed(slid, nestPlaces(slid)))).toBe(slid);
    // One of its groups dragged alone: the nest follows it, fitted, and takes nothing along.
    const one = withNestsKept(withNestsFollowed(moveBy(scene, ["b"], 0, 900), seen));
    expect(at(one, "a")).toEqual(at(scene, "a"));
    expect(within(get(one, "b"), get(one, "n"))).toBe(true);
  });

  it("3. moves whole in the canvas's Arrange and Auto-arrange, as one block, its groups' own layout kept", () => {
    const shaped = arrangedElements({ elements: nested(), parentOf: spawnedBy, isMinimized: () => false, attachedTo: anchorsOf(nested()), only: ["a"], layout: "row", clearTreeMarks: true })!;
    const scene = withNestsKept(rerouteWires(shaped.elements, shaped.movedNodeIds));
    const far = terminal("far", 20000, 9000);
    nodesStore.setState({ nodes: { ...nodesStore.getState().nodes, far: record() } });
    const offsets = (elements: readonly ExcalidrawElement[]) =>
      Object.fromEntries(["a", "b", "root", "kid", "diana"].map((id) => [id, { x: get(elements, id).x - get(elements, "n").x, y: get(elements, id).y - get(elements, "n").y }]));
    for (const clearTreeMarks of [true, false]) {
      const input: ArrangeInput = { elements: [...scene, far], parentOf: spawnedBy, isMinimized: () => false, attachedTo: anchorsOf([...scene, far]), layout: "grid", clearTreeMarks };
      const result = arrangedElements(input);
      const after = withNestsKept(result ? rerouteWires(result.elements, result.movedNodeIds) : input.elements);
      expect(offsets(after), String(clearTreeMarks)).toEqual(offsets(scene));
      expect(arrangedLayoutOf(get(after, "a"))).toBe("row");
      kept(after, ["u", "far"]);
      expect(spawnLayoutOf(after, "kid")).toBeNull();
    }
  });

  it("lays its groups out as blocks in its own Arrange, the layout kept on it", () => {
    const scene = withNestsKept(nested());
    const laid = (layout: ArrangeInput["layout"]) => {
      const result = arrangedElements({ elements: scene, parentOf: spawnedBy, isMinimized: () => false, attachedTo: anchorsOf(scene), only: ["n"], layout, clearTreeMarks: true })!;
      return withNestsKept(rerouteWires(result.elements, result.movedNodeIds));
    };
    const column1 = laid("column");
    expect(get(column1, "b").y).toBeGreaterThan(get(column1, "a").y + get(column1, "a").height);
    expect(arrangedLayoutOf(get(column1, "n"))).toBe("column");
    kept(column1);
    // Batman still beside his sub-agent: a group moves whole.
    expect({ x: get(column1, "kid").x - get(column1, "root").x, y: get(column1, "kid").y - get(column1, "root").y }).toEqual({
      x: get(scene, "kid").x - get(scene, "root").x,
      y: get(scene, "kid").y - get(scene, "root").y,
    });
  });

  it("changes nothing the second time: its rule, the canvas's Arrange, Auto-arrange and its own Arrange", () => {
    const scene = withNestsKept(nested());
    expect(withNestsKept(scene)).toBe(scene);
    const far = terminal("far", 20000, 9000);
    nodesStore.setState({ nodes: { ...nodesStore.getState().nodes, far: record() } });
    const twice = (elements: readonly ExcalidrawElement[], rest: Partial<ArrangeInput>) => {
      const input = (els: readonly ExcalidrawElement[]): ArrangeInput => ({ elements: els, parentOf: spawnedBy, isMinimized: () => false, attachedTo: anchorsOf(els), layout: "grid", clearTreeMarks: true, ...rest });
      const first = arrangedElements(input(elements));
      const settled = withNestsKept(first ? rerouteWires(first.elements, first.movedNodeIds) : elements);
      expect(withNestsKept(settled)).toBe(settled);
      return arrangedElements(input(settled));
    };
    expect(twice([...scene, far], {})).toBeNull();
    expect(twice([...scene, far], { clearTreeMarks: false })).toBeNull();
    expect(twice(scene, { only: ["n"], layout: "column" })).toBeNull();
  });

  it("4. never takes a copy for one of its own: a copied group comes out on its own, a copied nest goes", () => {
    const scene = withNestsKept(nested());
    const copyOfA = { ...get(scene, "a"), id: "a-copy", x: 9000 } as ExcalidrawElement;
    const copyOfNest = { ...get(scene, "n"), id: "n-copy", x: 20000 } as ExcalidrawElement;
    const after = withNestsKept([...scene, copyOfA, copyOfNest]);
    expect(nestLinkOf(get(after, "a-copy"))).toBeNull();
    expect(get(after, "n-copy").isDeleted).toBe(true);
    expect(heldOf(get(after, "n"))).toEqual(["a", "b"]);
    expect(get(after, "n").x).toBe(get(scene, "n").x);
    // A copy that says it holds the originals is not their nest either.
    expect(nestsOf(after).get("n")?.map((c) => c.id)).toEqual(["a", "b"]);
    expect(withHeld(undefined, null)).toEqual({ dummyplane: {} });
  });
});
