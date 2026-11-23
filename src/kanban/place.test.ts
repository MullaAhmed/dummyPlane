// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { frameAround, PADDING } from "@/agents/groupLayout";
import { canvasStore } from "@/canvas/canvasStore";
import { createGroupFrame, framesFromScene } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import { nodesStore } from "@/store/nodes";
import { addKanban, withBoardWidth } from "./place";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "i", NEVER: "n" },
  newElementWith: (e: { version: number }, patch: object) => ({ ...e, ...patch, version: e.version + 1 }),
}));

let scene: readonly ExcalidrawElement[] = [];
const api = {
  getSceneElements: () => scene.filter((e) => !e.isDeleted),
  getSceneElementsIncludingDeleted: () => scene,
  updateScene: ({ elements }: { elements: readonly ExcalidrawElement[] }) => void (scene = elements),
};
const terminal = ({ ...createNodeElement("terminal", { x: 360, y: 220 }), id: "batman" }) as unknown as ExcalidrawElement;
const frame = createGroupFrame(frameAround([terminal]), "Justice League", { role: "general", pantheon: "dc" });
const inside = (inner: ExcalidrawElement, outer: ExcalidrawElement) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const board = () => scene.find((e) => !e.isDeleted && e.id !== "batman" && e.type === "embeddable")!;

beforeEach(() => {
  mockIPC(() => undefined);
  scene = [{ ...terminal, frameId: frame.id }, frame];
  canvasStore.setState({ api: api as never, frames: framesFromScene(scene) });
});

it("puts a board placed inside a group in that group: a member of its frame, which grows to hold it, as a terminal placed there joins it", async () => {
  // The user's point, inside the frame, under the terminal.
  await addKanban("w1", { x: frame.x + 40, y: frame.y + frame.height - 20 });
  const placed = board();
  const grown = scene.find((e) => e.id === frame.id)!;
  expect(nodesStore.getState().nodes[placed.id]).toMatchObject({ kind: "kanban" });
  expect(placed.frameId).toBe(frame.id);
  expect(inside(placed, grown)).toBe(true);
});

it("leaves a board placed over a folded group out of it: in it, the fold would hide it as it appears", async () => {
  const folded = { ...frame, customData: { dummyplane: { ...(frame.customData?.dummyplane as object), folded: true } } } as ExcalidrawElement;
  scene = [{ ...terminal, frameId: frame.id }, folded];
  await addKanban("w1", { x: frame.x + 40, y: frame.y + frame.height - 20 });
  expect(board().frameId).toBeNull();
  expect(scene.find((e) => e.id === frame.id)).toEqual(folded);
});

it("leaves a board placed outside every group in none, where it was placed", async () => {
  await addKanban("w1", { x: frame.x - 2000, y: frame.y });
  const placed = board();
  expect(placed.frameId).toBeNull();
  expect(placed.x + placed.width / 2).toBe(frame.x - 2000);
  expect(scene.find((e) => e.id === frame.id)).toEqual(frame);
});

it("grows a board's group to the right as a column added widens it past the frame's edge: it stays in, whole", () => {
  const placed = { ...createNodeElement("kanban", { x: 0, y: 0 }), id: "b1" } as unknown as ExcalidrawElement;
  // Under the terminal, its right edge on the frame's padding: the group as Arrange leaves it.
  const below = { ...placed, x: terminal.x + terminal.width - placed.width, y: terminal.y + terminal.height + 80 };
  const group = { ...frame, ...frameAround([terminal, below]) };
  const standing = { ...below, frameId: group.id };
  const elements = [{ ...terminal, frameId: group.id }, standing, group];
  expect(inside(standing, group)).toBe(true);
  const next = withBoardWidth(elements, "b1", placed.width + 252)!;
  const widened = next.find((e) => e.id === "b1")!;
  const grown = next.find((e) => e.id === group.id)!;
  expect(widened).toMatchObject({ width: placed.width + 252, frameId: group.id, x: standing.x });
  expect(inside(widened, grown)).toBe(true);
  expect(grown.x + grown.width).toBe(widened.x + widened.width + PADDING);
  expect({ x: grown.x, y: grown.y, height: grown.height }).toEqual({ x: group.x, y: group.y, height: group.height });
  // In no frame, it only widens; at its width already, nothing changes.
  const loose = withBoardWidth([{ ...standing, frameId: null }], "b1", 900)!;
  expect(loose[0]).toMatchObject({ width: 900, frameId: null });
  expect(withBoardWidth(elements, "b1", standing.width)).toBeNull();
});
