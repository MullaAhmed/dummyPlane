// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { flushAll } from "@/lib/flush";
import { nodesStore } from "@/store/nodes";
import { Canvas } from "./Canvas";
import { editStoredScene, forgetScene } from "./sceneCache";

const shown = vi.hoisted(() => ({ change: undefined as ((elements: unknown, appState: unknown, files: unknown) => void) | undefined, version: 0 }));
// What the canvas tells of itself is what is needed of Excalidraw here.
vi.mock("@excalidraw/excalidraw", () => ({
  Excalidraw: ({ onChange }: { onChange: typeof shown.change }) => {
    shown.change = onChange;
    return null;
  },
  getSceneVersion: () => ++shown.version,
  newElementWith: (element: object, updates: object) => ({ ...element, ...updates }),
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const box = (id: string) => ({ id, type: "embeddable", x: 0, y: 0, width: 400, height: 300, angle: 0, isDeleted: false, version: 1, versionNonce: 1, frameId: null, groupIds: [], boundElements: [], customData: { kind: "kanban" } });

let root: Root;
/** The canvas as the database holds it, and whether it can be written. */
let stored: string[];
let full: boolean;

beforeEach(async () => {
  vi.useFakeTimers();
  stored = [];
  full = false;
  mockIPC((cmd, args) => {
    if (cmd === "load_workspace") return { nodes: [], files: [], elementsJson: JSON.stringify([box("first")]), appStateJson: null };
    if (cmd !== "save_scene") return undefined;
    if (full) throw new Error("database or disk is full");
    stored = (JSON.parse((args as { elementsJson: string }).elementsJson) as { id: string }[]).map(({ id }) => id);
    return undefined;
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<Canvas workspaceId="w1" />));
  await act(async () => vi.advanceTimersByTimeAsync(0));
});

afterEach(async () => {
  await act(async () => root.unmount());
  forgetScene("w1");
  nodesStore.setState({ nodes: {} });
  clearMocks();
  document.body.replaceChildren();
  vi.useRealTimers();
});

it("keeps a card an agent made on a canvas left behind, whose last save had failed and is tried again", async () => {
  full = true;
  const view = { scrollX: 10, scrollY: 0, zoom: { value: 1 }, selectedElementIds: {}, width: 1280, height: 720, activeTool: { type: "selection" } };
  await act(async () => shown.change!([box("first"), box("second")], view, {}));
  // To another canvas, the save refused on the way.
  await act(async () => root.render(null));
  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  expect(stored).toEqual([]);
  full = false;
  editStoredScene("w1", [box("first"), box("second"), box("board")] as never);
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  await flushAll();
  expect(stored).toEqual(["first", "second", "board"]);
});
