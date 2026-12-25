// @vitest-environment happy-dom
/**
 * An agent's Undo is kept for the session (`agentChanges.ts`), and the canvas is made anew at each tab return: an Undo that
 * holds the canvas that was on screen keeps it whole, about 90 MB of GPU memory each time (measured 2026-12-25). Here the
 * canvas leaves and the collector runs: neither its api nor an element of its scene may still be held.
 */
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement } from "@/canvas/nodeElement";
import { cachedElements, forgetScene, rememberScene } from "@/canvas/sceneCache";
import { boardTool } from "@/mcp/boardTools";
import { showOutput } from "@/nodes/output/show";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { agentChanged, type AgentChange } from "./agentChanges";
import { removeNodes } from "./nodeRemoval";
import { sceneAccess } from "./sceneAccess";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (element: object, fields: object) => ({ ...element, ...fields }),
}));
const kept = vi.hoisted(() => ({ undos: [] as unknown[] }));
vi.mock("./agentChanges", async (original) => ({ ...(await original<object>()), agentChanged: vi.fn() }));

setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;

const UI = 'root = Stack([v])\nv = TextCallout("success", null, "All good")';

/** A canvas on screen over `elements`, held by the store alone; the scene is stored as it leaves. */
function mount(elements: readonly ExcalidrawElement[]) {
  let screen = elements.map((e) => ({ ...e }));
  canvasStore.setState({
    api: {
      getSceneElements: () => screen.filter((e) => !e.isDeleted),
      getSceneElementsIncludingDeleted: () => screen,
      getAppState: () => ({}),
      updateScene: (next: { elements?: readonly ExcalidrawElement[] }) => void (screen = [...(next.elements ?? screen)]),
    } as never,
  });
}

/** Weak looks at the canvas on screen and at each element of its scene. */
function watch() {
  const api = canvasStore.getState().api!;
  return [new WeakRef<object>(api), ...api.getSceneElementsIncludingDeleted().map((e) => new WeakRef<object>(e))];
}

/** The canvas leaves the screen, its scene stored as copies, as the app writes it as text. */
function leave() {
  const copies = JSON.parse(JSON.stringify(canvasStore.getState().api!.getSceneElementsIncludingDeleted())) as ExcalidrawElement[];
  canvasStore.setState({ api: null });
  forgetScene("w1");
  rememberScene("w1", copies, {} as never, {}, []);
}

async function heldAfterLeaving(): Promise<number> {
  const looks = watch();
  leave();
  // A WeakRef just read holds its target until the turn ends.
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    gc();
  }
  return looks.filter((look) => look.deref() !== undefined).length;
}

// The outputs' library is read at the first one: not on a test's time.
beforeAll(async () => void (await showOutput("nobody", { title: "x", ui: UI })), 60_000);

beforeEach(async () => {
  mockIPC(() => undefined);
  kept.undos = [];
  vi.mocked(agentChanged).mockReset().mockImplementation((change: AgentChange) => void kept.undos.push(change.undo));
  workspacesStore.setState({ activeId: "w1" });
  await nodesStore.getState().create("agent", { workspaceId: "w1", kind: "terminal", payload: { title: "", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
  await nodesStore.getState().create("out", { workspaceId: "w1", kind: "output", payload: { title: "Before", source: "agent", ui: UI, updatedAt: 1 } });
  mount([{ ...createNodeElement("terminal", { x: 0, y: 0 }), id: "agent" }, { ...createNodeElement("output", { x: 1200, y: 0 }), id: "out" }] as unknown as ExcalidrawElement[]);
});
afterEach(() => {
  clearMocks();
  canvasStore.setState({ api: null });
  forgetScene("w1");
});

const undo = async () => (kept.undos.at(-1) as NonNullable<AgentChange["undo"]>)();

it("the test itself sees a canvas that is held", async () => {
  const held = canvasStore.getState().api;
  expect(await heldAfterLeaving()).toBeGreaterThan(0);
  expect(held).not.toBeNull();
});

it("an output updated holds nothing, and its Undo works on the canvas made since", async () => {
  await showOutput("agent", { title: "After", ui: UI, output: "out", width: 900 });
  expect(kept.undos).toHaveLength(1);
  expect(await heldAfterLeaving()).toBe(0);
  mount(cachedElements("w1")!);
  expect(await undo()).toEqual({ done: true });
  expect(nodesStore.getState().nodes.out.payload).toMatchObject({ title: "Before" });
});

it("an output shown holds nothing, and its Undo takes it off the canvas made since", async () => {
  const { id } = (await showOutput("agent", { title: "New", ui: UI, new: true })) as { id: string };
  expect(kept.undos).toHaveLength(1);
  expect(await heldAfterLeaving()).toBe(0);
  mount(cachedElements("w1")!);
  expect(await undo()).toEqual({ done: true });
  expect(sceneAccess("w1")!.elements().find((e) => e.id === id)?.isDeleted).toBe(true);
});

it("a board opened holds nothing", async () => {
  await boardTool("agent", "open_board", { title: "Work", cards: [{ title: "One" }] });
  expect(kept.undos).toHaveLength(1);
  expect(await heldAfterLeaving()).toBe(0);
});

it("a node deleted holds nothing, and comes back on the canvas made since", async () => {
  const removal = removeNodes("w1", ["out"])!;
  kept.undos.push(removal.restore);
  expect(await heldAfterLeaving()).toBe(0);
  mount(cachedElements("w1")!);
  expect(removal.restore()).toBe("back");
  expect(sceneAccess("w1")!.elements().find((e) => e.id === "out")?.isDeleted).toBe(false);
});

it("an access kept writes to the stored scene once its canvas has left, never to a canvas that is gone", () => {
  const scene = sceneAccess("w1")!;
  leave();
  scene.write(scene.elements().map((e) => (e.id === "out" ? ({ ...e, x: 5 } as ExcalidrawElement) : e)));
  expect(cachedElements("w1")!.find((e) => e.id === "out")?.x).toBe(5);
});
