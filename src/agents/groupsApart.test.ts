import { describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createGroupFrame, type Rect } from "@/canvas/groups";
import { withHeld, withNestLink } from "@/canvas/nests";
import { createNodeElement } from "@/canvas/nodeElement";
import { cachedElements, editStoredScene, rememberScene } from "@/canvas/sceneCache";
import type { SavedAppState } from "@/canvas/sceneSync";
import { nodesStore } from "@/store/nodes";
import { groupGrid, overlap, PADDING, PADDING_TOP } from "./groupLayout";
import { withGroupItemsKept } from "./groupItemsWatch";
import { withGroupsApart } from "./groupRoom";
import { placeTerminal } from "./terminals";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined), saveScene: vi.fn().mockResolvedValue(undefined), loadWorkspace: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

/**
 * Two groups never overlap (the user's report, 2026-12-17: "Groups can't overlap; the ones not in view need to be
 * adjusted"). Room was made only when a frame grew through one of the writes that grow it, and an overlap already there
 * was left alone: a group dragged onto another, a frame resized by hand over one, a canvas loaded with two on each other,
 * a group made or a frame grown on a canvas not shown, all stayed on each other.
 */

const GRID = groupGrid(1);

const terminal = (id: string, x: number, y: number, frameId: string | null = null) =>
  ({ ...(createNodeElement("terminal", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y, frameId }) as ExcalidrawElement;
const frame = (id: string, rect: Rect) => ({ ...(createGroupFrame(rect, id, { role: "general", pantheon: "norse" }) as unknown as ExcalidrawElement), id }) as ExcalidrawElement;
/** A group of one agent, `id`'s, its frame's corner at (x, y). */
const group = (id: string, x: number, y: number) => [terminal(`${id}-agent`, x + PADDING, y + PADDING_TOP, id), frame(id, { x, y, ...GRID })];
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id && !e.isDeleted)!;
const moved = (e: ExcalidrawElement, dx: number, dy: number) => ({ ...e, x: e.x + dx, y: e.y + dy, version: e.version + 1 }) as ExcalidrawElement;
/** No two of the groups `ids` overlap. */
const apart = (elements: readonly ExcalidrawElement[], ids: readonly string[]) =>
  ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => expect(overlap(get(elements, a), get(elements, b)), `${a} / ${b}`).toBe(0)));
/** Each group's agent where it stood in its frame. */
const whole = (elements: readonly ExcalidrawElement[], ids: readonly string[]) =>
  ids.forEach((id) => expect({ x: get(elements, `${id}-agent`).x - get(elements, id).x, y: get(elements, `${id}-agent`).y - get(elements, id).y }, id).toEqual({ x: PADDING, y: PADDING_TOP }));
const pos = (elements: readonly ExcalidrawElement[], id: string) => ({ x: get(elements, id).x, y: get(elements, id).y });

describe("two groups on each other", () => {
  it("a group dragged onto another: the other moves out of its way, whole, the dragged one stays where it was let go", () => {
    nodesStore.setState({ nodes: {} });
    const before = [...group("a", 0, 0), ...group("b", 3000, 0)];
    // Excalidraw moves a frame's children with it.
    const after = before.map((e) => (e.id === "a" || e.id === "a-agent" ? moved(e, 2700, 200) : e));
    const view = { x: 0, y: -500, width: 6000, height: 3000 };
    const out = withGroupItemsKept(before, after, view);
    apart(out, ["a", "b"]);
    whole(out, ["a", "b"]);
    expect(pos(out, "a")).toEqual({ x: 2700, y: 200 });
  });

  it("a frame resized by hand over another group: that group moves out of its way", () => {
    nodesStore.setState({ nodes: {} });
    const before = [...group("a", 0, 0), ...group("b", GRID.width + 96, 0)];
    const after = before.map((e) => (e.id === "a" ? ({ ...e, width: e.width + 400, version: e.version + 1 } as ExcalidrawElement) : e));
    const out = withGroupItemsKept(before, after, { x: -100, y: -100, width: 5000, height: 3000 });
    apart(out, ["a", "b"]);
    whole(out, ["a", "b"]);
    expect(get(out, "a").width).toBe(GRID.width + 400);
  });

  it("a canvas opened with two groups on each other: the one out of view moves, the one in view stays", () => {
    nodesStore.setState({ nodes: {} });
    const scene = [...group("a", 0, 0), ...group("b", 300, 200)];
    // The view on b alone (it starts right of a's frame): a moves.
    const onB = { x: GRID.width + 10, y: 0, width: 1000, height: 1000 };
    const first = withGroupItemsKept(scene, scene, onB);
    apart(first, ["a", "b"]);
    whole(first, ["a", "b"]);
    expect(pos(first, "b")).toEqual({ x: 300, y: 200 });
    // The view on a alone: b moves.
    const onA = { x: -1000, y: -1000, width: 1200, height: 1100 };
    const second = withGroupItemsKept(scene, scene, onA);
    apart(second, ["a", "b"]);
    expect(pos(second, "a")).toEqual({ x: 0, y: 0 });
  });

  it("with both in view and neither moved, or none in view (a canvas not shown), the later one in reading order moves", () => {
    nodesStore.setState({ nodes: {} });
    const scene = [...group("b", 300, 200), ...group("a", 0, 0)];
    for (const view of [{ x: -1000, y: -1000, width: 9000, height: 9000 }, null]) {
      const out = withGroupsApart(scene, scene, view)!;
      apart(out, ["a", "b"]);
      expect(pos(out, "a")).toEqual({ x: 0, y: 0 });
    }
  });

  it("moves a pushed group on past a third one in view, which stays", () => {
    nodesStore.setState({ nodes: {} });
    // a dragged onto b; c, in view, stands where b would go right.
    const before = [...group("a", 0, 0), ...group("b", 3000, 0), ...group("c", 3000 + GRID.width + 96, 0)];
    const after = before.map((e) => (e.id === "a" || e.id === "a-agent" ? moved(e, 2900, 0) : e));
    const view = { x: 2000, y: -200, width: 4000, height: GRID.height + 400 };
    const out = withGroupItemsKept(before, after, view);
    apart(out, ["a", "b", "c"]);
    whole(out, ["a", "b", "c"]);
    expect(pos(out, "c")).toEqual(pos(before, "c"));
    expect(pos(out, "a")).toEqual({ x: 2900, y: 0 });
  });

  it("leaves a nest and its inner groups as they stand: a group of groups holds them", () => {
    nodesStore.setState({ nodes: {} });
    const [ta, a] = group("a", PADDING, PADDING_TOP);
    const [tb, b] = group("b", PADDING + GRID.width + 96, PADDING_TOP);
    const nest = { ...frame("n", { x: 0, y: 0, width: 2 * GRID.width + 96 + 2 * PADDING, height: GRID.height + PADDING_TOP + PADDING }), customData: withHeld(frame("n", { x: 0, y: 0, width: 1, height: 1 }).customData, ["a", "b"]) } as ExcalidrawElement;
    const scene = [ta, { ...a, customData: withNestLink(a.customData, "n") } as ExcalidrawElement, tb, { ...b, customData: withNestLink(b.customData, "n") } as ExcalidrawElement, nest];
    expect(withGroupsApart(scene, scene, null)).toBeNull();
  });

  it("on a canvas not shown, a write that leaves two groups on each other has them pulled apart, what it wrote staying", () => {
    nodesStore.setState({ nodes: {} });
    const scene = [...group("a", 0, 0), ...group("b", 3000, 0)];
    rememberScene("hidden", scene, { scrollX: 0, scrollY: 0, zoom: { value: 1 } } as SavedAppState, {}, []);
    // A group grown over b by a write that made no room (a Manager's frame, a group made around agents).
    editStoredScene("hidden", scene.map((e) => (e.id === "a" ? ({ ...e, width: 3200, version: e.version + 1 } as ExcalidrawElement) : e)));
    const stored = cachedElements("hidden")!;
    apart(stored, ["a", "b"]);
    whole(stored, ["b"]);
    expect(get(stored, "a").width).toBe(3200);
  });

  it("leaves the room a growing frame makes as it was: a write that grows a group pushes what it covers right or down, in view or not", () => {
    nodesStore.setState({ nodes: {} });
    // A full column of four; b a group's gap to its right. A new agent opens a column: the frame grows over b.
    const grid = groupGrid(4);
    const a = frame("a", { x: 0, y: 0, width: grid.width, height: grid.height });
    const members = [0, 1, 2, 3].map((row) => terminal(`a${row}`, PADDING, PADDING_TOP + row * (grid.cells[1].y - grid.cells[0].y), "a"));
    const scene = [...members, a, ...group("b", grid.width + 96, 0)];
    const grown = placeTerminal(scene, terminal("new", 0, 0), "a");
    apart(grown, ["a", "b"]);
    expect(get(grown, "b").x).toBeGreaterThan(grid.width + 96);
    expect(get(grown, "b").y).toBe(0);
    // The watch then finds nothing on anything, whatever the view holds.
    expect(withGroupsApart(scene, grown, { x: grid.width + 96, y: 0, width: 800, height: 800 })).toBeNull();
  });

  it("changes nothing when no two groups overlap", () => {
    const scene = [...group("a", 0, 0), ...group("b", 3000, 0)];
    expect(withGroupItemsKept(scene, scene, null)).toBe(scene);
    expect(withGroupsApart(scene, scene, null)).toBeNull();
  });
});
