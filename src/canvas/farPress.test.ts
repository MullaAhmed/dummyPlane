// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { canvasStore } from "./canvasStore";
import { installFarPress } from "./farPress";
import { createNodeElement } from "./nodeElement";

const { focusNode } = vi.hoisted(() => ({ focusNode: vi.fn() }));
vi.mock("./focusNode", () => ({ focusNode }));
vi.mock("@/nodes/terminal/registry", () => ({ focusTerminal: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({}));

// The node is centred on (400, 300); a press near its corner is as good as one in its middle.
const CORNER = { x: 260, y: 200 };
const OFF_NODE = { x: 1500, y: 850 };

let state: Record<string, unknown>;
let canvas: HTMLCanvasElement;
let card: HTMLElement;
let stop: () => void;
let elements: ExcalidrawElement[];
let pressHeard: (tool: unknown, down: { hit: { element: unknown } }) => void;
const updateScene = vi.fn(({ appState }: { appState: Record<string, unknown> }) => Object.assign(state, appState));

function send(type: string, target: Element, at: { x: number; y: number }, init: MouseEventInit = {}) {
  const event = new PointerEvent(type, { clientX: at.x, clientY: at.y, button: 0, bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, "isTrusted", { value: true });
  target.dispatchEvent(event);
}
function click(target: Element, at = CORNER, init?: MouseEventInit, to = at, hit: unknown = null) {
  send("pointerdown", target, at, init);
  pressHeard("selection", { hit: { element: hit } });
  send("pointerup", canvas, to, init);
  vi.runAllTimers();
}

beforeEach(() => {
  state = { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, width: 1600, height: 900, activeTool: { type: "selection" }, selectedElementIds: {}, activeEmbeddable: null, viewModeEnabled: false };
  document.body.innerHTML = `<div class="excalidraw"><canvas class="interactive"></canvas><div data-node-id="n1"><div data-far-card="n1"><p>Working</p></div></div></div>`;
  canvas = document.querySelector("canvas")!;
  card = document.querySelector("p")!;
  elements = [{ ...createNodeElement("terminal", { x: 400, y: 300 }), id: "n1" }];
  const onPointerDown = (heard: typeof pressHeard) => {
    pressHeard = heard;
    return () => {};
  };
  canvasStore.setState({ api: { getAppState: () => state, getSceneElements: () => elements, updateScene, setActiveTool: vi.fn(), onPointerDown } as unknown as ExcalidrawImperativeAPI });
  vi.useFakeTimers();
  focusNode.mockClear();
  stop = installFarPress();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  document.body.replaceChildren();
  canvasStore.setState({ api: null });
});

describe("a click on a card seen from afar", () => {
  it("goes to its agent from anywhere on it, a wire across it or not", () => {
    click(canvas);
    vi.advanceTimersByTime(700);
    click(canvas, CORNER, {}, CORNER, { id: "w1", type: "arrow" });
    expect(focusNode.mock.calls).toEqual([["n1"], ["n1"]]);
  });

  it("goes there when it is the active one, its press handed to the canvas so that a drag moves it", () => {
    state.activeEmbeddable = { element: { id: "n1" }, state: "active" };
    const handed = vi.fn();
    canvas.addEventListener("pointerdown", handed);
    click(card);
    expect(handed).toHaveBeenCalledTimes(1);
    expect(focusNode).toHaveBeenCalledWith("n1");
  });

  describe("pressed twice", () => {
    /** The view has arrived: the second press of the same double click lands on bare canvas, or wherever. */
    function second(gap: number, at = CORNER) {
      const heard = vi.fn();
      for (const type of ["pointerdown", "pointerup", "dblclick"]) canvas.addEventListener(type, heard);
      vi.advanceTimersByTime(gap);
      send("pointerdown", canvas, at);
      send("pointerup", canvas, at);
      canvas.dispatchEvent(new MouseEvent("dblclick", { clientX: at.x, clientY: at.y, bubbles: true }));
      for (const type of ["pointerdown", "pointerup", "dblclick"]) canvas.removeEventListener(type, heard);
      return heard.mock.calls.map(([event]) => event.type);
    }

    it.each([60, 250, 550])("does what one press does, %i ms apart: the canvas hears nothing of the second", (gap) => {
      click(canvas);
      elements = [];
      expect(second(gap)).toEqual([]);
      expect(focusNode).toHaveBeenCalledTimes(1);
    });

    it("is not two presses long apart, nor in two places", () => {
      click(canvas);
      expect(second(700)).toEqual(["pointerdown", "pointerup", "dblclick"]);
      vi.advanceTimersByTime(700);
      click(canvas);
      expect(second(100, OFF_NODE)).toEqual(["pointerdown", "pointerup", "dblclick"]);
    });

    it("leaves a double press on bare canvas to the canvas", () => {
      send("pointerdown", canvas, OFF_NODE);
      send("pointerup", canvas, OFF_NODE);
      expect(second(100, OFF_NODE)).toEqual(["pointerdown", "pointerup", "dblclick"]);
    });
  });

  it.each<[string, () => void]>([
    ["a drag", () => click(canvas, CORNER, {}, { x: 320, y: 240 })],
    ["a drag from the active one", () => click(card, CORNER, {}, { x: 320, y: 240 })],
    ["a Ctrl+click", () => click(canvas, CORNER, { ctrlKey: true })],
    ["a Shift+click", () => click(canvas, CORNER, { shiftKey: true })],
    ["a drawing tool", () => (Object.assign(state, { activeTool: { type: "rectangle" } }), click(canvas))],
    ["a click on a shape drawn over it", () => click(canvas, CORNER, {}, CORNER, { id: "s1", type: "rectangle" })],
    ["a click off it", () => click(canvas, OFF_NODE)],
    ["a node with no card", () => (card.parentElement!.remove(), click(canvas))],
  ])("is not %s", (_, act) => {
    act();
    expect(focusNode).not.toHaveBeenCalled();
  });
});
