// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { canvasStore } from "./canvasStore";
import { CLICKS_MS, installSelectInCard } from "./selectInCard";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/linkOverlay", () => ({ forwardWheel: vi.fn() }));
vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn(() => Promise.resolve()) }));

// The user's clipboard is theirs: a stand-in takes what would be written.
const written: string[] = [];
Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void written.push(text) } });

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
let state: Record<string, unknown>;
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
  state = { activeTool: { type: "selection" }, activeEmbeddable: null, selectedElementIds: {}, selectedGroupIds: {} };
  canvasStore.setState({ api: { getAppState: () => state, getSceneElements: () => [{ id: "c1", type: "embeddable", customData: { kind: "terminal" } }], updateScene } as unknown as ExcalidrawImperativeAPI });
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
