// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canvasStore } from "@/canvas/canvasStore";
import { createGroupFrame } from "@/canvas/groups";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import { liveNodeRects } from "@/canvas/sceneSync";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { CHAT_LEAST, TERMINAL_LEAST, settleChatSize, usableSize, useChatSize, withUsableSize } from "./chatSize";
import { MINIMIZED_HEIGHT, MINIMIZED_WIDTH } from "./minimize";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { NEVER: "NEVER", IMMEDIATELY: "IMMEDIATELY" }, newElementWith: (e: object, more: object) => ({ ...e, ...more }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const node = (id: string, box: object, frameId: string | null = null) => {
  const element = createNodeElement("terminal", { x: 0, y: 0 });
  return { ...element, id, link: element.link!.replace(element.id, id), ...box, frameId } as unknown as ExcalidrawElement;
};
const boxOf = (elements: readonly ExcalidrawElement[], id: string) => {
  const { x, y, width, height } = elements.find((e) => e.id === id)!;
  return { x, y, width, height };
};
const apart = (a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

const chat = (patch: Partial<TerminalPayload> = {}): TerminalPayload => ({ title: "", name: "Cyborg", agent: "claude", cwd: "C:/p", shell: "default", command: "", engine: { threadId: "t", model: "m" }, ...patch });

let scene: readonly ExcalidrawElement[];
let appState: Record<string, unknown>;
const updates: { captureUpdate?: string }[] = [];
/** Puts `elements` on the canvas on screen, as Excalidraw's change tells the app. */
const show = (elements: readonly ExcalidrawElement[]) => {
  scene = elements;
  canvasStore.getState().setNodeRects(liveNodeRects(elements));
};
const api = {
  getSceneElements: () => scene.filter((e) => !e.isDeleted),
  getSceneElementsIncludingDeleted: () => scene,
  getAppState: () => appState,
  updateScene: (update: { elements?: readonly ExcalidrawElement[]; captureUpdate?: string }) => {
    updates.push(update);
    if (update.elements) show(update.elements);
  },
} as unknown as ExcalidrawImperativeAPI;

beforeEach(async () => {
  mockIPC(() => undefined);
  appState = {};
  updates.length = 0;
  canvasStore.setState({ api });
  workspacesStore.setState({ activeId: "w1" } as never);
  for (const id of ["a", "b"]) await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: chat() });
});
afterEach(() => {
  nodesStore.getState().forgetWorkspace("w1");
  canvasStore.setState({ api: null });
  canvasStore.getState().setNodeRects({});
  workspacesStore.setState({ activeId: null } as never);
  clearMocks();
});

describe("the size an open chat card can be used at", () => {
  it("is its own when large enough, each short side else the least, and a new card's for one left at a minimized card's", () => {
    const own = { width: 720, height: 440 };
    expect(usableSize(own)).toBe(own);
    expect(usableSize({ width: 720, height: 115 })).toEqual({ width: 720, height: CHAT_LEAST.height });
    expect(usableSize({ width: 200, height: 600 })).toEqual({ width: CHAT_LEAST.width, height: 600 });
    expect(usableSize({ width: MINIMIZED_WIDTH, height: MINIMIZED_HEIGHT })).toEqual(NODE_SIZE.terminal);
  });

  it("covers no neighbour: the card keeps its corner where there is room, and moves where there is none", () => {
    const free = withUsableSize([node("a", { x: 0, y: 0, width: 720, height: 115 }), node("b", { x: 0, y: 500 })], "a")!;
    expect(boxOf(free, "a")).toEqual({ x: 0, y: 0, width: 720, height: CHAT_LEAST.height });
    const tight = withUsableSize([node("a", { x: 0, y: 0, width: 720, height: 115 }), node("b", { x: 0, y: 160 })], "a")!;
    expect(boxOf(tight, "a").height).toBe(CHAT_LEAST.height);
    expect(boxOf(tight, "b")).toMatchObject({ x: 0, y: 160 });
    expect(apart(boxOf(tight, "a"), boxOf(tight, "b"))).toBe(true);
  });

  it("grows the frame of its group to hold it", () => {
    const frame = { ...createGroupFrame({ x: -40, y: -60, width: 800, height: 230 }, "Sign-in", { role: "general", pantheon: "dc" }), id: "g" } as unknown as ExcalidrawElement;
    const next = withUsableSize([node("a", { x: 0, y: 0, width: 720, height: 115 }, "g"), frame], "a")!;
    const held = boxOf(next, "g");
    const card = boxOf(next, "a");
    expect(held.y + held.height).toBeGreaterThan(card.y + card.height);
  });

  it("leaves a card minimized, folded in a strip or grown for a question as it is", async () => {
    show([node("a", { x: 0, y: 0, width: MINIMIZED_WIDTH, height: MINIMIZED_HEIGHT })]);
    nodesStore.getState().update("a", { minimized: true });
    expect(settleChatSize("a")).toBe(true);
    nodesStore.getState().update("a", { minimized: undefined, askRoom: { from: boxOf(scene, "a"), to: boxOf(scene, "a"), moved: [] } });
    expect(settleChatSize("a")).toBe(true);
    expect(updates).toEqual([]);
    const folded = node("a", { x: 0, y: 0, width: 720, height: 68, customData: { kind: "terminal", foldedIn: { of: "b" } } });
    expect(withUsableSize([folded], "a")).toBeNull();
  });
});

describe("an open chat card on the canvas", () => {
  let root: Root;
  const Card = () => (useChatSize("a"), null);
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  beforeEach(() => {
    vi.useFakeTimers();
    root = createRoot(document.createElement("div"));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
  });

  it("saved too short, opens at a usable height, with no undo step of its own", async () => {
    show([node("a", { x: 0, y: 0, width: 720, height: 115 })]);
    await act(async () => root.render(<Card />));
    await wait(10);
    expect(boxOf(scene, "a").height).toBe(CHAT_LEAST.height);
    expect(updates.map((u) => u.captureUpdate)).toEqual(["NEVER"]);
  });

  it("holds a terminal's card at a size of its own, less than a chat's: its header, its foot and a few lines", async () => {
    nodesStore.getState().update("a", { engine: undefined });
    show([node("a", { x: 0, y: 0, width: 200, height: 100 })]);
    await act(async () => root.render(<Card />));
    await wait(10);
    expect(boxOf(scene, "a")).toMatchObject(TERMINAL_LEAST);
    expect(TERMINAL_LEAST.width).toBeLessThan(CHAT_LEAST.width);
    expect(TERMINAL_LEAST.height).toBeLessThan(CHAT_LEAST.height);
    // One a person made small, but of use, stays as it is.
    updates.length = 0;
    await act(async () => show([node("a", { x: 0, y: 0, ...TERMINAL_LEAST })]));
    await wait(1000);
    expect(updates).toEqual([]);
  });

  it("dragged too short, is left to the pointer until it is let go", async () => {
    show([node("a", { x: 0, y: 0 })]);
    await act(async () => root.render(<Card />));
    appState = { isResizing: true };
    await act(async () => show([node("a", { x: 0, y: 0, width: 720, height: 40 })]));
    await wait(1000);
    expect(boxOf(scene, "a").height).toBe(40);
    appState = {};
    await wait(300);
    expect(boxOf(scene, "a").height).toBe(CHAT_LEAST.height);
  });
});
