// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { canvasStore } from "./canvasStore";
import { CLICKS_MS, installSelectInCard, topmostAt } from "./selectInCard";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/linkOverlay", () => ({ forwardWheel: vi.fn() }));
vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn(() => Promise.resolve()) }));

// The user's clipboard is theirs: a stand-in takes what would be written.
const written: string[] = [];
Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void written.push(text) } });

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
let state: Record<string, unknown>;
/** The scene's shapes, bottom first. */
let scene: Record<string, unknown>[];
const updateScene = vi.fn((data: { appState?: Record<string, unknown> }) => Object.assign(state, data.appState ?? {}));
let stop: () => void;
/** What the page finds under the pointer: the words, or a button in them. */
let under: "words" | "button" | "blank";

beforeEach(() => {
  vi.useFakeTimers();
  written.length = 0;
  updateScene.mockClear();
  under = "words";
  document.body.innerHTML = `
    <div class="excalidraw"><canvas id="canvas"></canvas>
      <div data-node-id="c1"><div data-chat data-terminal="c1"><div role="log"><p id="words">Hello world, again</p><button id="more">Show</button></div></div></div>
    </div>`;
  const log = document.querySelector<HTMLElement>('[role="log"]')!;
  Object.defineProperty(log, "getBoundingClientRect", { value: () => rect(0, 0, 500, 400) });
  const words = document.getElementById("words")!;
  Object.assign(document, {
    elementFromPoint: () => (under === "button" ? document.getElementById("more") : words),
    caretPositionFromPoint: (x: number) => ({ offsetNode: words.firstChild, offset: Math.min(18, Math.round(x / 10)) }),
  });
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() => (under === "blank" ? [rect(900, 900, 5, 5)] : [rect(0, 0, 500, 40)]) as unknown as DOMRectList);
  state = { activeTool: { type: "selection" }, activeEmbeddable: null, selectedElementIds: {}, selectedGroupIds: {}, zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0 };
  scene = [{ id: "c1", type: "embeddable", x: 0, y: 0, width: 500, height: 400, isDeleted: false, customData: { kind: "terminal" } }];
  canvasStore.setState({ api: { getAppState: () => state, getSceneElements: () => scene, updateScene } as unknown as ExcalidrawImperativeAPI });
  stop = installSelectInCard(document, () => true);
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.getSelection()?.removeAllRanges();
});

const canvas = () => document.getElementById("canvas")!;
const pointer = (type: string, x: number, y = 20, extra: PointerEventInit = {}) => {
  const event = new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1, pointerType: "mouse", clientX: x, clientY: y, ...extra });
  (type === "pointerdown" ? canvas() : window).dispatchEvent(event);
  return event;
};

describe("a press on the words of a chat card not active yet", () => {
  it("dragged: selects the words as the pointer goes, copies them, and makes the card active with the view left where it is", async () => {
    expect(pointer("pointerdown", 20).defaultPrevented).toBe(true);
    pointer("pointermove", 110);
    expect(String(document.getSelection())).toBe("llo world");
    pointer("pointerup", 110);
    await vi.advanceTimersByTimeAsync(10);
    expect(written).toEqual(["llo world"]);
    expect(updateScene).toHaveBeenCalledWith({ appState: { activeEmbeddable: expect.objectContaining({ state: "active" }), selectedElementIds: {}, selectedGroupIds: {} } });
    expect(document.querySelector("[data-dp-probe]")).toBeNull();
  });

  it("double clicked: selects and copies the word under the pointer", async () => {
    pointer("pointerdown", 30);
    pointer("pointerup", 30);
    pointer("pointerdown", 30);
    pointer("pointerup", 30);
    await vi.advanceTimersByTimeAsync(10);
    expect(written).toEqual(["Hello"]);
  });

  it("clicked once: handed to the canvas as it was, once no second click came", async () => {
    const heard: boolean[] = [];
    canvas().addEventListener("pointerdown", (event) => heard.push(event.isTrusted === true));
    pointer("pointerdown", 30);
    pointer("pointerup", 30);
    // Not heard at once: a second click may come.
    expect(heard).toEqual([]);
    await vi.advanceTimersByTimeAsync(CLICKS_MS);
    // Then handed on: the canvas selects or brings up the card as before.
    expect(heard).toEqual([false]);
    expect(written).toEqual([]);
    expect(updateScene).not.toHaveBeenCalled();
  });

  it("leaves to the canvas every other press: middle and right buttons, a key held, Space, another tool", () => {
    expect(pointer("pointerdown", 20, 20, { button: 1, buttons: 4 }).defaultPrevented).toBe(false);
    expect(pointer("pointerdown", 20, 20, { button: 2, buttons: 2 }).defaultPrevented).toBe(false);
    for (const key of ["ctrlKey", "shiftKey", "altKey", "metaKey"]) expect(pointer("pointerdown", 20, 20, { [key]: true }).defaultPrevented).toBe(false);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: " " }));
    expect(pointer("pointerdown", 20).defaultPrevented).toBe(false);
    window.dispatchEvent(new KeyboardEvent("keyup", { key: " " }));
    state.activeTool = { type: "hand" };
    expect(pointer("pointerdown", 20).defaultPrevented).toBe(false);
  });

  it("leaves a selected card to be dragged with the others, and the active card to the page", () => {
    state.selectedElementIds = { c1: true };
    expect(pointer("pointerdown", 20).defaultPrevented).toBe(false);
    state.selectedElementIds = {};
    state.activeEmbeddable = { element: { id: "c1" }, state: "active" };
    expect(pointer("pointerdown", 20).defaultPrevented).toBe(false);
  });

  it("leaves a press on a link or a button in it, or on the blank beside the words, to the canvas, as before", () => {
    under = "button";
    expect(pointer("pointerdown", 20).defaultPrevented).toBe(false);
    under = "blank";
    expect(pointer("pointerdown", 20).defaultPrevented).toBe(false);
    expect(document.querySelector("[data-dp-probe]")).toBeNull();
  });
});

describe("only the topmost thing of the scene answers", () => {
  const shape = (extra: Record<string, unknown>) => ({ isDeleted: false, strokeWidth: 1, ...extra });

  it("leaves a press on a card, a note or a drawing lying over the chat to the canvas", () => {
    scene.push(shape({ id: "note", type: "embeddable", x: 0, y: 0, width: 100, height: 100 }));
    expect(pointer("pointerdown", 20).defaultPrevented).toBe(false);
    expect(document.querySelector("[data-dp-probe]")).toBeNull();
    scene.pop();
    scene.push(shape({ id: "box", type: "rectangle", x: 10, y: 10, width: 30, height: 30 }));
    expect(pointer("pointerdown", 20).defaultPrevented).toBe(false);
  });

  it("counts a line or an arrow only near its stroke, and never a group's frame under the chat", () => {
    scene.unshift(shape({ id: "group", type: "frame", x: -50, y: -50, width: 900, height: 900 }));
    scene.push(shape({ id: "wire", type: "arrow", x: 0, y: 200, width: 500, height: 0, points: [[0, 0], [500, 0]] }));
    expect(topmostAt(canvasStore.getState().api!, 20, 20)).toBe("c1");
    expect(topmostAt(canvasStore.getState().api!, 20, 203)).toBe("wire");
    expect(pointer("pointerdown", 20).defaultPrevented).toBe(true);
  });

  it("reads the screen point through the view: zoom, scroll and the canvas's place", () => {
    Object.assign(state, { zoom: { value: 0.5 }, scrollX: -100, scrollY: 0, offsetLeft: 10 });
    // The card's left edge, scene x 0, is at screen x 10 + 0.5 × (0 − 100) = −40.
    expect(topmostAt(canvasStore.getState().api!, -39, 1)).toBe("c1");
    expect(topmostAt(canvasStore.getState().api!, -41, 1)).toBeNull();
  });
});

describe("a plain click waiting to be handed on", () => {
  let heard: string[];
  beforeEach(() => {
    heard = [];
    // The presses this module takes never reach the canvas: a left press heard there is one handed on.
    canvas().addEventListener("pointerdown", (event) => heard.push(event.button === 0 ? "handed" : "press"));
  });
  const click = () => {
    pointer("pointerdown", 30);
    pointer("pointerup", 30);
  };

  it("goes at once, before any other press goes on", () => {
    click();
    pointer("pointerdown", 30, 20, { button: 1, buttons: 4 });
    expect(heard).toEqual(["handed", "press"]);
  });

  it("goes at once before a wheel or a key", async () => {
    click();
    window.dispatchEvent(new WheelEvent("wheel", { deltaY: 10 }));
    expect(heard).toEqual(["handed"]);
    click();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    expect(heard).toEqual(["handed", "handed"]);
    await vi.advanceTimersByTimeAsync(CLICKS_MS * 2);
    expect(heard).toEqual(["handed", "handed"]);
  });

  it("is dropped when the view moved, the card is no longer under the point, or it became active", async () => {
    click();
    state.scrollX = -40;
    await vi.advanceTimersByTimeAsync(CLICKS_MS);
    state.scrollX = 0;
    click();
    scene.push({ id: "note", type: "embeddable", x: 0, y: 0, width: 100, height: 100, isDeleted: false });
    await vi.advanceTimersByTimeAsync(CLICKS_MS);
    scene.pop();
    click();
    state.activeEmbeddable = { element: { id: "c1" }, state: "active" };
    await vi.advanceTimersByTimeAsync(CLICKS_MS);
    expect(heard).toEqual([]);
  });

  it("is dropped when the canvas goes", async () => {
    click();
    stop();
    await vi.advanceTimersByTimeAsync(CLICKS_MS);
    expect(heard).toEqual([]);
    stop = installSelectInCard(document, () => true);
  });
});

describe("a press whose release never comes", () => {
  it("lets the conversation go on a cancel, a blur, or a move with no button down", () => {
    for (const end of [() => window.dispatchEvent(new PointerEvent("pointercancel")), () => window.dispatchEvent(new Event("blur")), () => pointer("pointermove", 40, 20, { buttons: 0 })]) {
      pointer("pointerdown", 20);
      expect(document.querySelector("[data-dp-probe]")).not.toBeNull();
      end();
      expect(document.querySelector("[data-dp-probe]")).toBeNull();
      // Nothing held: a release later neither copies nor hands a click on.
      pointer("pointerup", 20);
    }
    expect(written).toEqual([]);
  });
});
