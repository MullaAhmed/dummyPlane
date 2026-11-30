// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { canvasStore } from "@/canvas/canvasStore";
import { createGroupFrame, framesFromScene, type Rect } from "@/canvas/groups";
import { heldOf, nestLinkOf, nestsOf } from "@/canvas/nests";
import { createNodeElement } from "@/canvas/nodeElement";
import { uiStore } from "@/store/ui";
import { workspacesStore } from "@/store/workspaces";
import { cellAt, groupGrid, overlap } from "./groupLayout";
import { closeGroup, groupMembers, ungroup } from "./groups";
import { createNestWatch } from "./nestWatch";
import { groupSelection } from "./selectionGroup";
import { placeTerminal } from "./terminals";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "i", NEVER: "n" }, newElementWith: (e: object, patch: object) => ({ ...e, ...patch }) }));

/** Groups of groups through the ways the user reaches them: Group, Ungroup, Close, the menu's members, a launch, a drag. */

const terminal = (id: string, x: number, y: number, frameId: string | null = null) => ({ ...createNodeElement("terminal", { x: 0, y: 0 }), id, x, y, frameId }) as ExcalidrawElement;
const group = (id: string, rect: Rect) => ({ ...(createGroupFrame(rect, id, { role: "general", pantheon: "norse" }) as unknown as ExcalidrawElement), id }) as ExcalidrawElement;
const text = (id: string, x: number, y: number, frameId: string | null) =>
  ({ id, type: "text", x, y, width: 100, height: 30, angle: 0, isDeleted: false, frameId, groupIds: [], opacity: 100, locked: false, version: 1, text: id, containerId: null }) as unknown as ExcalidrawElement;
function column(frameId: string, x: number, ids: readonly string[]): ExcalidrawElement[] {
  const grid = groupGrid(ids.length);
  const frame = group(frameId, { x, y: 0, width: grid.width, height: grid.height });
  return [...ids.map((id, row) => terminal(id, cellAt(frame, 0, row).x, cellAt(frame, 0, row).y, frameId)), frame];
}
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;

let scene: ExcalidrawElement[];
let updates: { elements: ExcalidrawElement[]; captureUpdate: string }[];
let appState: Record<string, unknown>;
const view = { scrollX: 0, scrollY: 0, zoom: 1, width: 1600, height: 900, offsetLeft: 0, offsetTop: 0, tool: "selection", selectedIds: [], editingFrame: null, mode: null };
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

beforeEach(async () => {
  await nextFrame();
  scene = [];
  updates = [];
  appState = { selectedElementsAreBeingDragged: false, isResizing: false, isRotating: false };
  const api = {
    getSceneElements: () => scene.filter((e) => !e.isDeleted),
    getSceneElementsIncludingDeleted: () => scene,
    getAppState: () => appState,
    updateScene: (args: { elements: ExcalidrawElement[]; captureUpdate: string }) => {
      updates.push(args);
      scene = args.elements;
      canvasStore.setState({ frames: framesFromScene(scene) });
    },
    scrollToContent: vi.fn(),
  };
  mockIPC(() => undefined);
  canvasStore.setState({ api: api as unknown as ExcalidrawImperativeAPI, frames: [], view });
  workspacesStore.setState({ activeId: "w1", workspaces: [] } as never);
  uiStore.getState().setRenamingGroup(null);
});

afterEach(() => vi.unstubAllGlobals());

/** Two groups, a text in the first, nested by Group. */
function nestThem(): string {
  scene = [...column("a", 0, ["x", "x2"]), text("t", 40, 1200, "a"), ...column("b", 1200, ["y"])];
  canvasStore.setState({ frames: framesFromScene(scene) });
  return groupSelection(["a", "y"], "keyboard")!;
}

describe("groups of groups, as the user reaches them", () => {
  it("makes the nest in one undoable update, selected, through Group", () => {
    const nestId = nestThem();
    expect(updates).toHaveLength(1);
    expect(updates[0].captureUpdate).toBe("i");
    expect(nestsOf(scene).get(nestId)?.map((c) => c.id)).toEqual(["a", "b"]);
    expect(groupMembers(nestId)).toEqual(["x", "x2", "y"]);
  });

  it("takes the nest alone away on its Ungroup, both groups live and on their own; an inner group's Ungroup dissolves the nest in the same step", () => {
    const nestId = nestThem();
    ungroup(nestId);
    expect(updates).toHaveLength(2);
    expect(get(scene, nestId).isDeleted).toBe(true);
    for (const id of ["a", "b", "x", "y"]) expect(get(scene, id).isDeleted, id).toBeFalsy();
    for (const id of ["a", "b"]) expect(nestLinkOf(get(scene, id)), id).toBeNull();
    const again = nestThem();
    ungroup("b");
    expect(get(scene, again).isDeleted).toBe(true);
    expect(nestLinkOf(get(scene, "a"))).toBeNull();
    expect(get(scene, "y").frameId).toBeNull();
  });

  it("closes both its groups on its Close, their texts set free, and goes with them", () => {
    const nestId = nestThem();
    closeGroup(nestId);
    expect(updates).toHaveLength(2);
    for (const id of [nestId, "a", "b", "x", "x2", "y"]) expect(get(scene, id).isDeleted, id).toBe(true);
    expect([get(scene, "t").isDeleted, get(scene, "t").frameId]).toEqual([false, null]);
  });

  it("opens an agent asked into the nest itself free, clear of its frame, in no group", () => {
    const nestId = nestThem();
    const placed = placeTerminal(scene, terminal("new", 0, 0), nestId);
    const opened = get(placed, "new");
    expect(opened.frameId).toBeNull();
    for (const id of [nestId, "a", "b"]) expect(overlap(opened, get(placed, id)), id).toBe(0);
    expect(heldOf(get(placed, nestId))).toEqual(["a", "b"]);
  });

  it("follows a drag of the nest once its gesture ends, in one write out of the undo history, and writes nothing more after", () => {
    const nestId = nestThem();
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    const watch = createNestWatch();
    watch(scene, appState as never, 1);
    expect(frames).toHaveLength(0);
    // The drag: Excalidraw moves the nest's frame alone, the watch waits.
    appState = { ...appState, selectedElementsAreBeingDragged: true };
    scene = scene.map((e) => (e.id === nestId ? ({ ...e, x: e.x + 400, y: e.y + 100 } as ExcalidrawElement) : e));
    watch(scene, appState as never, 2);
    expect(frames).toHaveLength(0);
    // It ends: one write, its groups along.
    appState = { ...appState, selectedElementsAreBeingDragged: false };
    const before = updates.length;
    const was = { a: { ...get(scene, "a") }, y: { ...get(scene, "y") } };
    watch(scene, appState as never, 3);
    expect(frames).toHaveLength(1);
    frames.shift()!(0);
    expect(updates.length - before).toBe(1);
    expect(updates[updates.length - 1].captureUpdate).toBe("n");
    expect({ x: get(scene, "a").x - was.a.x, y: get(scene, "a").y - was.a.y }).toEqual({ x: 400, y: 100 });
    expect({ x: get(scene, "y").x - was.y.x, y: get(scene, "y").y - was.y.y }).toEqual({ x: 400, y: 100 });
    // The change its write makes asks for nothing more.
    watch(scene, appState as never, 4);
    expect(frames).toHaveLength(0);
  });
});
