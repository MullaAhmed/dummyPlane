import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { agentDrawings } from "@/canvas/drawings";
import { createGroupFrame, type Rect } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { withDrawingPlaced, withItemPlaced, type WorkOptions } from "./agentWork";
import { columnOrder } from "./arrange";
import { withGroupsFitted } from "./groupFit";
import { withGroupItemsKept } from "./groupItemsWatch";
import { cellAt, groupGrid, overlap } from "./groupLayout";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined), saveScene: vi.fn().mockResolvedValue(undefined), loadWorkspace: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

/** An agent leaving a group (./groupFit.ts) where the others have work beside them (./agentWork.ts), or the Decider stands (@/autonomy/deciderHome). */

const options = { pantheon: () => "norse", parentOf: () => null, isManager: () => false, missionGroups: new Set<string>() } as unknown as WorkOptions;
const terminal = (id: string, x: number, y: number, frameId: string | null = null) =>
  ({ ...(createNodeElement("terminal", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y, frameId }) as ExcalidrawElement;
const made = (kind: "output" | "kanban", id: string, by: string) => {
  const e = { ...(createNodeElement(kind, { x: 0, y: 0 }) as unknown as ExcalidrawElement), id } as ExcalidrawElement;
  return (kind === "kanban" ? { ...e, customData: { ...e.customData, attachedTo: by } } : e) as ExcalidrawElement;
};
/** A drawing of two boxes by `by`, as draw writes it. */
const drawing = (id: string, by: string) =>
  [0, 1].map((i) => ({ ...createNodeElement("output", { x: 0, y: 0 }), id: `${id}-${i}`, type: "rectangle", x: i * 220, y: i * 40, width: 200, height: 160, groupIds: [id], frameId: null, customData: { dummyplane: { kind: "drawing", drawing: id, drawnBy: by } } }) as unknown as ExcalidrawElement);
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;
const rect = (elements: readonly ExcalidrawElement[], id: string): Rect => {
  const { x, y, width, height } = get(elements, id);
  return { x, y, width, height };
};
const bump = (e: ExcalidrawElement, fields: Partial<ExcalidrawElement>) => ({ ...e, ...fields, version: e.version + 1 }) as ExcalidrawElement;
const closed = (elements: readonly ExcalidrawElement[], id: string) => elements.map((e) => (e.id === id ? bump(e, { isDeleted: true }) : e));
const reopened = (elements: readonly ExcalidrawElement[], id: string, was: readonly ExcalidrawElement[]) => elements.map((e) => (e.id === id ? bump(get(was, id), { isDeleted: false }) : e));
const shift = (elements: readonly ExcalidrawElement[], frameId: string, dx: number, dy: number) =>
  elements.map((e) => (!e.isDeleted && (e.id === frameId || e.frameId === frameId) ? bump(e, { x: e.x + dx, y: e.y + dy }) : e));

/** What stands in the frame: each node, each drawing whole. */
function boxes(elements: readonly ExcalidrawElement[], frameId: string): [string, Rect][] {
  const nodes = elements.filter((e) => !e.isDeleted && e.frameId === frameId && e.type === "embeddable").map((e): [string, Rect] => [e.id, e]);
  const drawings = [...agentDrawings(elements)].map(([id, parts]): [string, Rect] => {
    const x = Math.min(...parts.map((p) => p.x));
    const y = Math.min(...parts.map((p) => p.y));
    return [id, { x, y, width: Math.max(...parts.map((p) => p.x + p.width)) - x, height: Math.max(...parts.map((p) => p.y + p.height)) - y }];
  });
  return [...nodes, ...drawings];
}
function expectTidy(elements: readonly ExcalidrawElement[], frameId: string) {
  const all = boxes(elements, frameId);
  const f = get(elements, frameId);
  for (const [id, b] of all) expect(b.x >= f.x && b.y >= f.y && b.x + b.width <= f.x + f.width && b.y + b.height <= f.y + f.height, `${id} in its frame`).toBe(true);
  all.forEach(([a, ra], i) => all.slice(i + 1).forEach(([b, rb]) => expect(overlap(ra, rb), `${a} / ${b}`).toBe(0)));
}

const record = (payload: Partial<TerminalPayload>) => ({ workspaceId: "w", kind: "terminal" as const, payload: { title: "", name: "", agent: "claude", cwd: "/", shell: "default", command: "", ...payload } as TerminalPayload });
const out = (source: string) => ({ workspaceId: "w", kind: "output" as const, payload: { title: "", source, ui: "", updatedAt: 0 } });

beforeEach(() => nodesStore.setState({ nodes: { a: record({}), b: record({}), c: record({}), oa: out("a"), oc: out("c"), decider: record({ decider: true }) } }));

/** a, b and c in a column; a made an output, a drawing and a board, c an output and a drawing. */
function working() {
  const size = groupGrid(3);
  const g = { ...(createGroupFrame({ x: 0, y: 0, width: size.width, height: size.height }, "g", { role: "general", pantheon: "norse" }) as unknown as ExcalidrawElement), id: "g" } as ExcalidrawElement;
  let scene: readonly ExcalidrawElement[] = [...["a", "b", "c"].map((id, i) => terminal(id, cellAt(g, 0, i).x, cellAt(g, 0, i).y, "g")), g];
  scene = withItemPlaced(scene, made("output", "oa", "a"), "a", options);
  scene = withDrawingPlaced(scene, drawing("da", "a"), "a", options)!;
  scene = withItemPlaced(scene, made("kanban", "ka", "a"), "a", options);
  scene = withItemPlaced(scene, made("output", "oc", "c"), "c", options);
  scene = withDrawingPlaced(scene, drawing("dc", "c"), "c", options)!;
  return withGroupItemsKept(scene, scene);
}

describe("a group whose agents have work beside them", () => {
  it("is laid out again when an agent with none closes: nothing on anything, all in the frame, each one's work right after it in the grid", () => {
    const before = working();
    expectTidy(before, "g");
    const fitted = withGroupItemsKept(before, closed(before, "b"));
    expectTidy(fitted, "g");
    // Each thing a piece of the grid of its own (the user, 2026-12-18), read column by column: a, what a made, c, what c made.
    const read = columnOrder(boxes(fitted, "g"), ([, box]) => box).map(([id]) => id);
    expect(read.slice(0, 4)).toEqual(expect.arrayContaining(["a", "oa", "ka", "da"]));
    expect(read[0]).toBe("a");
    expect(read.slice(4)).toEqual(["c", ...read.slice(5)]);
    expect(read.slice(5)).toEqual(expect.arrayContaining(["oc", "dc"]));
    // A drawing moves whole.
    for (const id of ["da", "dc"]) expect({ x: get(fitted, `${id}-1`).x - get(fitted, `${id}-0`).x, y: get(fitted, `${id}-1`).y - get(fitted, `${id}-0`).y }, id).toEqual({ x: 220, y: 40 });
  });

  it("is laid out again when the agent that made the work closes: what it leaves piles on nothing", () => {
    const before = working();
    expectTidy(withGroupItemsKept(before, closed(before, "a")), "g");
  });

  it("has everything back where it stood when the close is undone, the drawings too", () => {
    const before = working();
    const fitted = withGroupItemsKept(before, closed(before, "b"));
    expect(rect(fitted, "dc-0")).not.toEqual(rect(before, "dc-0"));
    const back = withGroupItemsKept(fitted, reopened(fitted, "b", before));
    for (const e of before.filter((x) => !x.isDeleted)) expect(rect(back, e.id), e.id).toEqual(rect(before, e.id));
  });

  it("has everything back in the same places in the group when the group moved meanwhile (pushed, or dragged), the agent with it", () => {
    const before = working();
    const fitted = withGroupItemsKept(before, closed(before, "b"));
    const moved = shift(fitted, "g", -1500, 300);
    const back = withGroupItemsKept(moved, reopened(moved, "b", before));
    for (const e of before.filter((x) => !x.isDeleted)) expect(rect(back, e.id), e.id).toEqual({ ...rect(before, e.id), x: e.x - 1500, y: e.y + 300 });
  });
});

describe("a group the Decider stands in", () => {
  /** a, b and the Decider in a column. */
  function scene() {
    const size = groupGrid(3);
    const g = { ...(createGroupFrame({ x: 0, y: 0, width: size.width, height: size.height }, "g", { role: "general", pantheon: "norse" }) as unknown as ExcalidrawElement), id: "g" } as ExcalidrawElement;
    return [...["a", "decider", "b"].map((id, i) => terminal(id, cellAt(g, 0, i).x, cellAt(g, 0, i).y, "g")), g];
  }

  it("closes up and shrinks when the Decider closes, and is back with it as it stood", () => {
    const before = scene();
    const fitted = withGroupsFitted(before, closed(before, "decider"))!;
    expect(rect(fitted, "b")).toEqual(cellAt(get(before, "g"), 0, 1));
    expect(rect(fitted, "g")).toEqual({ x: 0, y: 0, width: groupGrid(2).width, height: groupGrid(2).height });
    const back = withGroupsFitted(fitted, reopened(fitted, "decider", before))!;
    for (const id of ["g", "a", "b", "decider"]) expect(rect(back, id), id).toEqual(rect(before, id));
  });

  it("fits the Decider alone once its last agent closes: never an empty frame, nor one its old size", () => {
    const before = scene();
    const one = withGroupItemsKept(before, closed(before, "a"));
    const none = withGroupItemsKept(one, closed(one, "b"));
    expect(get(none, "decider").frameId).toBe("g");
    expect(rect(none, "g")).toEqual({ x: 0, y: 0, width: groupGrid(1).width, height: groupGrid(1).height });
    expectTidy(none, "g");
  });
});
