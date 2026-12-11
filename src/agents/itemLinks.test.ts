// @vitest-environment happy-dom
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { createGroupFrame, type Rect } from "@/canvas/groups";
import { createNodeElement, type NodeKind } from "@/canvas/nodeElement";
import { noteLinkOf } from "@/nodes/note/link";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { frameAround, overlap } from "./groupLayout";
import { linkAgentToItem } from "./itemLinks";
import { boxOf } from "./arrangeDrawings";
import { tellDrawingLinked, tellItemLinked, tellNoteLinked } from "./linkNotices";
import { isWire, joiningWire, orphanWires } from "./wires";

// The lines the agent is told (./linkNotices.ts): its own tests cover their words and who hears one.
vi.mock("./linkNotices", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./linkNotices")>()),
  tellItemLinked: vi.fn(),
  tellNoteLinked: vi.fn(),
  tellDrawingLinked: vi.fn(),
}));

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

const element = (kind: NodeKind, id: string, x: number, y = 0) => ({ ...createNodeElement(kind, { x, y }), id }) as unknown as ExcalidrawElement;
const shape = (id: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
  ({ id, type: "rectangle", x, y, width: 200, height: 120, angle: 0, isDeleted: false, locked: false, frameId: null, groupIds: [], boundElements: null, version: 1, customData: undefined, ...extra }) as unknown as ExcalidrawElement;
let scene: readonly ExcalidrawElement[] = [];
const updateScene = vi.fn(({ elements }: { elements: readonly ExcalidrawElement[] }) => void (scene = elements));
const live = (id: string) => scene.find((e) => e.id === id && !e.isDeleted)!;
const frames = () => scene.filter((e) => !e.isDeleted && e.type === "frame");
const rect = ({ x, y, width, height }: Rect): Rect => ({ x, y, width, height });
const holds = (frame: Rect, e: Rect) => e.x >= frame.x && e.y >= frame.y && e.x + e.width <= frame.x + frame.width && e.y + e.height <= frame.y + frame.height;
function group(name: string, ...ids: string[]): string {
  const frame = createGroupFrame(frameAround(scene.filter((e) => ids.includes(e.id)).map(rect)), name, { role: "general", pantheon: "dc" });
  scene = [...scene.map((e) => (ids.includes(e.id) ? ({ ...e, frameId: frame.id } as ExcalidrawElement) : e)), frame];
  return frame.id;
}

beforeAll(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({ api: { getSceneElements: () => scene.filter((e) => !e.isDeleted), getSceneElementsIncludingDeleted: () => scene, updateScene } as never });
  const terminal = (id: string, agent: "claude" | "shell") =>
    nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: "", name: id, agent, cwd: "C:/code", shell: "default", command: "" } });
  await terminal("batman", "claude");
  await terminal("cyborg", "claude");
  await terminal("sh", "shell");
  await nodesStore.getState().create("o1", { workspaceId: "w1", kind: "output", payload: { title: "Coverage", source: "cyborg", ui: "", updatedAt: 0 } });
  await nodesStore.getState().create("f1", { workspaceId: "w1", kind: "file", payload: { path: "docs/plan.md" } });
  await nodesStore.getState().create("n1", { workspaceId: "w1", kind: "note", payload: { text: "Ship it" } });
});
beforeEach(() => {
  vi.mocked(tellItemLinked).mockClear();
  vi.mocked(tellNoteLinked).mockClear();
  vi.mocked(tellDrawingLinked).mockClear();
  scene = [element("terminal", "batman", 0), element("terminal", "cyborg", 1200), element("output", "o1", 6000), element("file", "f1", 8000)];
  updateScene.mockClear();
});

it("wires an output to the agent and takes it into the agent's group, beside it, in one undo step", () => {
  const frameId = group("Justice League", "batman");
  expect(linkAgentToItem("batman", "o1")).toEqual({ kind: "grouped", groupId: frameId });
  expect(updateScene).toHaveBeenCalledTimes(1);
  expect(live("o1").frameId).toBe(frameId);
  expect(holds(live(frameId), live("o1"))).toBe(true);
  expect(overlap(rect(live("o1")), rect(live("batman")))).toBe(0);
  expect(joiningWire(scene, "batman", "o1")).not.toBeNull();
  expect(orphanWires(scene)).toEqual([]);
  expect(tellItemLinked).toHaveBeenCalledWith("batman", "o1", { kind: "grouped", groupId: frameId }, scene);
  // Linked already: nothing more, nobody told.
  expect(linkAgentToItem("batman", "o1")).toBeNull();
  expect(updateScene).toHaveBeenCalledTimes(1);
  expect(tellItemLinked).toHaveBeenCalledTimes(1);
});

it("keeps the wire to a file node, which the upkeep no longer takes for an orphan, and groups them", () => {
  expect(linkAgentToItem("batman", "f1")).toMatchObject({ kind: "grouped" });
  const [frame] = frames();
  expect(live("batman").frameId).toBe(frame.id);
  expect(live("f1").frameId).toBe(frame.id);
  expect(scene.filter((e) => !e.isDeleted && isWire(e))).toHaveLength(1);
  expect(orphanWires(scene)).toEqual([]);
});

it("puts a quick note beside the agent from now on, no longer another agent's own note", () => {
  const note = { ...element("note", "n1", 5000, 3000), customData: { ...element("note", "n1", 5000, 3000).customData, note: { of: "cyborg", x: "right", dx: 3000, y: "top", dy: 3000 }, agentNote: true } } as ExcalidrawElement;
  scene = [...scene, note];
  expect(linkAgentToItem("batman", "n1")).toEqual({ kind: "linked" });
  const moved = live("n1");
  expect(noteLinkOf(moved)?.of).toBe("batman");
  expect(moved.customData?.agentNote).toBeUndefined();
  expect(moved.x).toBeGreaterThanOrEqual(live("batman").x + live("batman").width);
  expect(moved.x - (live("batman").x + live("batman").width)).toBeLessThan(200);
  expect(scene.filter((e) => !e.isDeleted && isWire(e))).toEqual([]);
  expect(tellNoteLinked).toHaveBeenCalledWith("batman", "n1");
  // Its own already: nothing.
  expect(linkAgentToItem("batman", "n1")).toBeNull();
  expect(tellNoteLinked).toHaveBeenCalledTimes(1);
});

it("moves a drawing, whole, beside the agent into its group: no wire", () => {
  const frameId = group("Justice League", "batman");
  scene = [...scene, shape("box", 9000, 3000, { groupIds: ["g1"] }), shape("label", 9050, 3150, { type: "text", text: "Plan", groupIds: ["g1"] })];
  const before = [rect(live("box")), rect(live("label"))];
  expect(linkAgentToItem("batman", "label")).toEqual({ kind: "grouped", groupId: frameId });
  const [box, label] = [live("box"), live("label")];
  expect([box.frameId, label.frameId]).toEqual([frameId, frameId]);
  expect(holds(live(frameId), box) && holds(live(frameId), label)).toBe(true);
  // Moved as one.
  expect([label.x - box.x, label.y - box.y]).toEqual([before[1].x - before[0].x, before[1].y - before[0].y]);
  expect(overlap(rect(box), rect(live("batman")))).toBe(0);
  expect(scene.filter((e) => !e.isDeleted && isWire(e))).toEqual([]);
  // The frame stays above its children.
  expect(scene.findIndex((e) => e.id === frameId)).toBeGreaterThan(scene.findIndex((e) => e.id === "label"));
  expect(tellDrawingLinked).toHaveBeenCalledWith("batman", ["label", "box"], { kind: "grouped", groupId: frameId }, scene);
});

it("moves a lone freehand stroke by its points' box, not its first point's, into the group", () => {
  const frameId = group("Justice League", "batman");
  // Drawn up and left of where it started: its points run left of and above its x and y.
  scene = [...scene, shape("stroke", 9000, 3000, { type: "freedraw", width: 300, height: 200, points: [[0, 0], [-300, -200]] })];
  expect(linkAgentToItem("batman", "stroke")).toEqual({ kind: "grouped", groupId: frameId });
  const box = boxOf(live("stroke"));
  expect(live("stroke").frameId).toBe(frameId);
  expect(holds(live(frameId), box)).toBe(true);
  expect(overlap(box, rect(live("batman")))).toBe(0);
});

it("makes a group around an agent in none, the drawing moved in beside it", () => {
  scene = [...scene, shape("box", 9000, 3000)];
  expect(linkAgentToItem("batman", "box")).toMatchObject({ kind: "grouped" });
  const [frame] = frames();
  expect(live("batman").frameId).toBe(frame.id);
  expect(live("box").frameId).toBe(frame.id);
});

it("never moves a locked drawing, nor one of another group, and says why for the group", () => {
  scene = [...scene, shape("pinned", 9000, 3000, { locked: true })];
  expect(linkAgentToItem("batman", "pinned")).toBeNull();
  expect(updateScene).not.toHaveBeenCalled();
  group("Justice League", "batman");
  scene = [...scene, shape("theirs", 1200, 2000)];
  group("Titans", "cyborg", "theirs");
  expect(linkAgentToItem("batman", "theirs")).toEqual({ kind: "notGrouped", reason: "otherGroups", groups: ["Justice League", "Titans"] });
  expect(updateScene).not.toHaveBeenCalled();
});

it("takes nothing along for a plain shell, nor a frame or a wire", () => {
  scene = [...scene, shape("box", 9000, 3000)];
  expect(linkAgentToItem("sh", "box")).toBeNull();
  const frameId = group("Justice League", "batman");
  expect(linkAgentToItem("cyborg", frameId)).toBeNull();
  expect(updateScene).not.toHaveBeenCalled();
});
