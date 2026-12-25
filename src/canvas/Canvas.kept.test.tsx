// @vitest-environment happy-dom
/** A canvas kept under another tab: gone for the rest of the app, itself again at the return, and let go when its scene changed meanwhile. */
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { sceneAccess } from "@/agents/sceneAccess";
import { nodesStore } from "@/store/nodes";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { Canvas } from "./Canvas";
import { canvasStore, EMPTY_VIEW, useCanvas } from "./canvasStore";
import { cachedElements, forgetScene } from "./sceneCache";

type Scene = Record<string, unknown>[];
const fake = vi.hoisted(() => ({ made: 0, gone: 0, version: 0, change: (() => undefined) as () => void, api: null as unknown }));
// Excalidraw as far as the canvas speaks to it: a scene, a view, an onChange at each change of either.
vi.mock("@excalidraw/excalidraw", () => ({
  Excalidraw: ({ onChange, excalidrawAPI, initialData }: { onChange: (...args: unknown[]) => void; excalidrawAPI: (api: unknown) => void; initialData: { elements: Scene; appState: object } }) => {
    const changed = { current: onChange };
    fake.change = () => changed.current(state.elements, state.app, {});
    useEffect(() => {
      fake.made += 1;
      state.elements = [...(initialData.elements ?? [])];
      state.app = { scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 1280, height: 720, offsetLeft: 0, offsetTop: 0, activeTool: { type: "selection" }, selectedElementIds: {}, activeEmbeddable: null, ...initialData.appState };
      excalidrawAPI(api);
      return () => void (fake.gone += 1);
    }, []);
    useEffect(() => fake.change());
    return <Reader />;
  },
  getSceneVersion: (elements: Scene) => elements.reduce((sum, e) => sum + (e.version as number), 0),
  newElementWith: (element: object, updates: object) => ({ ...element, ...updates }),
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
}));
const state = { elements: [] as Scene, app: {} as Record<string, unknown> };
const api = {
  getSceneElements: () => state.elements.filter((e) => !e.isDeleted),
  getSceneElementsIncludingDeleted: () => state.elements,
  getAppState: () => state.app,
  getFiles: () => ({}),
  refresh: vi.fn(),
  onPointerDown: () => () => undefined,
  setActiveTool: (tool: object) => {
    state.app = { ...state.app, activeTool: tool };
    fake.change();
  },
  updateScene: (next: { elements?: Scene; appState?: object }) => {
    if (next.elements) state.elements = [...next.elements];
    state.app = { ...state.app, ...next.appState };
    fake.change();
  },
};

/** A card of the canvas: what it read of the store, each time it was drawn. */
const read: number[] = [];
function Reader() {
  read.push(useCanvas((s) => s.nodeIds.length));
  return null;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const box = (id: string, x = 0) => ({ id, type: "embeddable", x, y: 0, width: 400, height: 300, angle: 0, isDeleted: false, version: 1, versionNonce: 1, frameId: null, groupIds: [], boundElements: [], customData: { kind: "kanban" } });

let root: Root;
let saves: { workspaceId: string; ids: string[] }[];
/** The app on the canvas `w1`, or on the Code tab over it. */
const on = async (id: "w1" | "code") => {
  await act(async () => {
    workspacesStore.setState({ activeId: id });
    root.render(<Canvas workspaceId="w1" covered={id === "code"} />);
  });
  await act(async () => vi.advanceTimersByTimeAsync(50));
};

beforeEach(async () => {
  vi.useFakeTimers();
  saves = [];
  Object.assign(fake, { made: 0, gone: 0 });
  read.length = 0;
  mockIPC((cmd, args) => {
    if (cmd === "load_workspace") return { nodes: [], files: [], elementsJson: JSON.stringify([box("first"), box("second", 500)]), appStateJson: null };
    if (cmd === "save_scene") {
      const { workspaceId, elementsJson } = args as { workspaceId: string; elementsJson: string };
      saves.push({ workspaceId, ids: (JSON.parse(elementsJson) as { id: string }[]).map(({ id }) => id) });
    }
    return undefined;
  });
  workspacesStore.setState({ activeId: "w1", workspaces: ["w1", "code"].map((id) => ({ id, name: id, kind: id === "code" ? "code" : "canvas" }) as unknown as Workspace) });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await on("w1");
});

afterEach(async () => {
  await act(async () => root.unmount());
  forgetScene("w1");
  nodesStore.setState({ nodes: {} });
  canvasStore.setState({ view: EMPTY_VIEW });
  clearMocks();
  document.body.replaceChildren();
  vi.useRealTimers();
});

it("is gone for the rest of the app while another tab covers it, its cards untouched, and whole again at the return", async () => {
  await act(async () => api.updateScene({ appState: { scrollX: 120, zoom: { value: 0.5 }, selectedElementIds: { first: true }, viewModeEnabled: true } }));
  expect(canvasStore.getState()).toMatchObject({ api, nodeIds: ["first", "second"] });
  const drawn = read.length;
  await on("code");
  expect(canvasStore.getState()).toMatchObject({ api: null, nodeIds: [], frames: [], activeNode: null });
  expect(canvasStore.getState().view).toMatchObject({ selectedIds: [], mode: null, scrollX: 120, zoom: 0.5 });
  expect(sceneAccess("w1")?.shown).toBe(false);
  await on("w1");
  expect(fake).toMatchObject({ made: 1, gone: 0 });
  expect(canvasStore.getState()).toMatchObject({ api, nodeIds: ["first", "second"] });
  // Its place as left; its selection and its mode gone, as a canvas made anew has them.
  expect(canvasStore.getState().view).toMatchObject({ selectedIds: [], mode: null, scrollX: 120, zoom: 0.5 });
  expect(sceneAccess("w1")?.shown).toBe(true);
  // A card never read the emptied store: a folded group's would have shown, and started.
  expect(read.slice(drawn).every((count) => count === 2)).toBe(true);
});

it("lets go of a scene an agent changed under the other tab, and shows the changed one at the return", async () => {
  await on("code");
  await act(async () => sceneAccess("w1")!.write([...cachedElements("w1")!, box("board", 1000) as never]));
  expect(fake.gone).toBe(1);
  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  expect(saves.at(-1)).toEqual({ workspaceId: "w1", ids: ["first", "second", "board"] });
  await on("w1");
  expect(fake.made).toBe(2);
  expect(canvasStore.getState().nodeIds).toEqual(["first", "second", "board"]);
  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  expect(saves.every(({ workspaceId }) => workspaceId === "w1")).toBe(true);
  expect(saves.at(-1)!.ids).toContain("board");
});

it("saves at once what still changes in it after the tab left, so that no later save undoes an agent's", async () => {
  await on("code");
  await act(async () => api.updateScene({ elements: [{ ...box("first", 40), version: 2 }, box("second", 500)] }));
  expect(cachedElements("w1")![0].x).toBe(40);
  await act(async () => sceneAccess("w1")!.write([...cachedElements("w1")!, box("board", 1000) as never]));
  await act(async () => vi.advanceTimersByTimeAsync(5_000));
  expect(saves.at(-1)!.ids).toEqual(["first", "second", "board"]);
});

it("does not stay under the other tab with a menu of its own open, which stands over the page", async () => {
  const opener = document.createElement("button");
  opener.setAttribute("aria-haspopup", "menu");
  opener.setAttribute("aria-expanded", "true");
  document.querySelector("[data-canvas-view]")!.append(opener);
  await on("code");
  expect(fake.gone).toBe(1);
});
