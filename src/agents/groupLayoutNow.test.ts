import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { arrangedLayoutOf, type Rect } from "@/canvas/groups";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { arrangedElements } from "./arrange";
import type { ArrangeLayout } from "./arrangeLayout";
import { anchorsOf, groupItemAnchors } from "./attachments";
import { GROUP_GAP, NODE_GAP, overlap, ROW_GAP } from "./groupLayout";
import { groupLayoutIn, layoutShown } from "./groupLayoutNow";
import { withFamilyGroup } from "./spawnGroup";
import { spawnedBy, spawnLayoutOf } from "./spawnTree";
import { placeTerminal } from "./terminals";
import { rerouteWires, withWire } from "./wires";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));
/** The workspace's scene, for `layoutShown`. */
let shown: ExcalidrawElement[] = [];
vi.mock("./sceneAccess", () => ({ sceneAccess: vi.fn(() => ({ shown: false, elements: () => shown, write: vi.fn() })) }));

/**
 * The layout a group stands in, what its Arrange ring and lists tick (2026-12-17: "Thor's sub-agents", the family
 * spawn_agent gathered, stood in the spawn flowchart, one column right of Thor, while its ring ticked "Grid, the saved
 * layout": the canvas's setting, which the group never used). Built as spawn_agent builds it (./spawn.ts `place`).
 */

const { width: W, height: H } = NODE_SIZE.terminal;
const TAB = { width: 280, height: 68 };
const KIDS = ["loki", "deadpool", "vision", "groot", "gamora", "daredevil"];

const node = (kind: "terminal" | "kanban", id: string, x: number, y: number, fields: Partial<ExcalidrawElement> = {}) =>
  ({ ...(createNodeElement(kind, { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y, frameId: null, ...fields }) as ExcalidrawElement;
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id && !e.isDeleted)!;
const rect = (e: Rect): Rect => ({ x: e.x, y: e.y, width: e.width, height: e.height });
const frameOf = (elements: readonly ExcalidrawElement[]) => elements.find((e) => e.type === "frame" && !e.isDeleted)!;
const apart = (elements: readonly ExcalidrawElement[], ids: readonly string[]) =>
  ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => expect(overlap(get(elements, a), get(elements, b)), `${a} over ${b}`).toBe(0)));
const inFrame = (elements: readonly ExcalidrawElement[], ids: readonly string[]) => {
  const frame = frameOf(elements);
  for (const id of ids) {
    const e = get(elements, id);
    expect(e.frameId, id).toBe(frame.id);
    expect(e.x >= frame.x && e.y >= frame.y && e.x + e.width <= frame.x + frame.width && e.y + e.height <= frame.y + frame.height, `${id} inside`).toBe(true);
  }
};
/** How many columns the agents stand in. */
const columns = (elements: readonly ExcalidrawElement[], ids: readonly string[]) => new Set(ids.map((id) => Math.round(get(elements, id).x))).size;

function record(spawner?: string, minimized = false) {
  const payload: TerminalPayload = { title: "", name: "", agent: "claude", cwd: "/", shell: "default", command: "", ...(spawner ? { spawnedBy: spawner } : {}), ...(minimized ? { minimized } : {}) };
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
const family = { label: () => "Thor's sub-agents", pantheon: "marvel", isManager: () => false, fullRect: rect, itemAnchor: groupItemAnchors };
const layoutOf = (elements: readonly ExcalidrawElement[]) => groupLayoutIn(elements, frameOf(elements).id, spawnedBy, () => false);

/** Thor's sub-agents opened one after the other by spawn_agent: the group made at the first, each placed, wired, the tree laid out. */
function spawned(ids: readonly string[], start: readonly ExcalidrawElement[]): ExcalidrawElement[] {
  let scene = [...start];
  for (const id of ids) {
    const grouped = frameOf(scene) ? null : withFamilyGroup(scene, "thor", spawnedBy, family);
    const frameId = grouped?.frameId ?? frameOf(scene).id;
    scene = withWire(placeTerminal(grouped?.elements ?? scene, node("terminal", id, 0, 0), frameId), "thor", id, undefined, true);
    scene = [...(spawnLayoutOf(scene, id) ?? scene)];
  }
  return scene;
}

/** The group's own Arrange (its ring, its menu), as arrangeWorkspace asks it. */
const arranged = (elements: readonly ExcalidrawElement[], layout: ArrangeLayout) => {
  const result = arrangedElements({ elements, parentOf: spawnedBy, isMinimized: minimized, attachedTo: anchorsOf(elements), only: [frameOf(elements).id], layout, clearTreeMarks: true });
  return result ? [...rerouteWires(result.elements, result.movedNodeIds)] : [...elements];
};

beforeEach(() => {
  nodesStore.setState({ nodes: { thor: record(), ...Object.fromEntries([...KIDS, "nebula"].map((id) => [id, record("thor")])) } });
});

describe("the layout a spawn family's group stands in", () => {
  it("is the flowchart spawn_agent lays it out in, never the canvas's Grid: Tree ticked, said to be its flowchart", () => {
    const scene = spawned(KIDS, [node("terminal", "thor", 0, 0)]);
    // As the app's scene had it: the six in one column right of Thor, GROUP_GAP from him, a frieze and air apart.
    const thor = get(scene, "thor");
    KIDS.forEach((id, i) => expect(rect(get(scene, id)), id).toEqual({ x: thor.x + W + GROUP_GAP, y: thor.y + i * (H + ROW_GAP), width: W, height: H }));
    expect(arrangedLayoutOf(frameOf(scene))).toBeNull();
    expect(layoutOf(scene)).toEqual({ layout: "tree", whose: "flowchart" });
    // The ring and the lists: with Grid saved, the group's ring ticks the tree, not Grid.
    shown = scene;
    expect(layoutShown("w", { kind: "group", id: frameOf(scene).id }, "grid")).toEqual({ layout: "tree", whose: "flowchart" });
    // The canvas and a selection still tick the setting, which their Arrange uses.
    expect(layoutShown("w", { kind: "scene", only: [] }, "grid")).toEqual({ layout: "grid", whose: "saved" });
    expect(layoutShown("w", { kind: "selection", only: ["thor", "loki"] }, "grid")).toEqual({ layout: "grid", whose: "saved" });
  });

  it("is Grid once Grid is picked on it, with its board: a real grid in its frame, and stays one as agents open, minimize, expand and close", () => {
    const board = node("kanban", "board", W + NODE_GAP, 0, { customData: { kind: "kanban", attachedTo: "thor" } });
    const flowchart = spawned(KIDS, [node("terminal", "thor", 0, 0), board]);
    const agents = ["thor", ...KIDS];
    expect(layoutOf(flowchart)?.whose).toBe("flowchart");

    const grid = arranged(flowchart, "grid");
    expect(layoutOf(grid)).toEqual({ layout: "grid", whose: "group" });
    // Seven agents and Thor's board, a piece of its own right after him (the user, 2026-12-18): the grid's column of four,
    // then four beside it; none over another, all inside.
    expect(columns(grid, agents)).toBe(2);
    expect(get(grid, "board").x).toBe(get(grid, "thor").x);
    expect(get(grid, "board").y).toBeGreaterThan(get(grid, "thor").y);
    apart(grid, [...agents, "board"]);
    inFrame(grid, [...agents, "board"]);

    // One more sub-agent: it joins the grid, the frame grown around it.
    const joined = spawned(["nebula"], grid);
    expect(layoutOf(joined)).toEqual({ layout: "grid", whose: "group" });
    apart(joined, [...agents, "nebula", "board"]);
    inFrame(joined, [...agents, "nebula", "board"]);
    // Nine pieces: a third column.
    expect(columns(joined, [...agents, "nebula"])).toBe(3);

    // Vision reports and minimizes, then gets new work and expands: still a grid, nothing over anything.
    // (A reflow that moves nothing changes nothing: Vision ends its column.)
    setMinimized("vision", true);
    const minimizing = resized(joined, "vision", TAB);
    const tab = spawnLayoutOf(minimizing, "vision") ?? minimizing;
    expect(layoutOf(tab)).toEqual({ layout: "grid", whose: "group" });
    apart(tab, [...agents, "nebula", "board"]);
    inFrame(tab, [...agents, "nebula", "board"]);
    setMinimized("vision", false);
    const expanding = resized(tab, "vision", { width: W, height: H });
    const open = spawnLayoutOf(expanding, "vision") ?? expanding;
    expect(layoutOf(open)).toEqual({ layout: "grid", whose: "group" });
    apart(open, [...agents, "nebula", "board"]);
    inFrame(open, [...agents, "nebula", "board"]);

    // Deadpool closes: the others close up, still in the grid.
    const closed = open.map((e) => (e.id === "deadpool" ? ({ ...e, isDeleted: true, version: e.version + 1 } as ExcalidrawElement) : e));
    const left = agents.filter((id) => id !== "deadpool").concat("nebula");
    const after = spawnLayoutOf(closed, "deadpool") ?? closed;
    expect(layoutOf(after)).toEqual({ layout: "grid", whose: "group" });
    apart(after, [...left, "board"]);
    inFrame(after, [...left, "board"]);
    expect(columns(after, left)).toBe(2);
  });

  it("is the tree for a family laid out downward, or a Manager's team", () => {
    const scene = spawned(KIDS.slice(0, 2), [node("terminal", "thor", 0, 0)]);
    expect(groupLayoutIn(scene, frameOf(scene).id, spawnedBy, (id) => id === "thor")).toEqual({ layout: "tree", whose: "group" });
    const tree = arranged(scene, "tree");
    expect(layoutOf(tree)).toEqual({ layout: "tree", whose: "group" });
  });

  it("is none for a group of agents in no family, whatever the setting: its ring ticks nothing", () => {
    const loose = spawned(KIDS.slice(0, 2), [node("terminal", "thor", 0, 0)]);
    // The same agents, their records saying no one spawned them.
    nodesStore.setState({ nodes: { thor: record(), loki: record(), deadpool: record() } });
    expect(layoutOf(loose)).toBeNull();
    shown = loose;
    expect(layoutShown("w", { kind: "group", id: frameOf(loose).id }, "grid")).toEqual({ layout: null, whose: null });
  });
});
