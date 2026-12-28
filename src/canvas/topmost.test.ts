// @vitest-environment happy-dom
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardAt, fleetAt } from "@/agents/wires";
import { linkableNodeAt } from "@/agents/linkTargets";
import { readSource } from "@/theme/cssBlocks";
import { canvasStore, EMPTY_VIEW } from "./canvasStore";
import { LIVE_CONTROL } from "./liveControls";
import { createNodeElement, type NodeKind } from "./nodeElement";
import { liveNodeRects } from "./sceneSync";
import { installTopmost, overOf } from "./topmost";

vi.mock("@excalidraw/excalidraw", () => ({}));
const { forwardWheel } = vi.hoisted(() => ({ forwardWheel: vi.fn() }));
vi.mock("@/agents/linkOverlay", () => ({ forwardWheel }));

const node = (id: string, x: number, y = 0, kind: NodeKind = "terminal") => ({ ...createNodeElement(kind, { x: 0, y: 0 }), id, x, y, width: 200, height: 100 }) as unknown as ExcalidrawElement;
const none = new Set<string>();

describe("which nodes lie over which", () => {
  it("goes by the order drawn, whatever their kinds, and by what they really share", () => {
    const scene = [node("a", 0), node("board", 150, 50, "kanban"), node("beside", 200, 0), node("far", 900)];
    // "beside" touches "a" edge to edge: it lies over the board alone.
    expect(overOf(scene, none)).toEqual({ board: ["a"], beside: ["board"] });
    expect(overOf([scene[1], scene[0]], none)).toEqual({ a: ["board"] });
  });

  it("leaves out what is not on the screen: deleted, folded in a group, no node", () => {
    const shape = { ...node("shape", 0), type: "rectangle", customData: undefined } as unknown as ExcalidrawElement;
    expect(overOf([node("a", 0), { ...node("gone", 0), isDeleted: true }, node("folded", 0), shape], new Set(["folded"]))).toEqual({});
  });
});

describe("the pointer where nodes overlap", () => {
  const updateScene = vi.fn();
  const canvasPress = vi.fn();
  const app = { selectedElementIds: {} as Record<string, true>, activeTool: { type: "selection" } };
  let stop: () => void;
  let drawing: HTMLElement;

  /** The canvas shows `scene`, as Canvas derives it and NodeHost marks it. */
  function show(scene: ExcalidrawElement[]) {
    const over = overOf(scene, none);
    for (const { id } of scene) {
      if (!document.querySelector(`[data-node-id="${id}"]`)) {
        document.querySelector(".excalidraw")!.insertAdjacentHTML("beforeend", `<div class="excalidraw__embeddable-container" data-box="${id}"><div data-node-id="${id}"><section><header data-node-chrome=""><button>Allow</button></header></section></div></div>`);
      }
      document.querySelector(`[data-node-id="${id}"]`)!.toggleAttribute("data-covers", id in over);
    }
    canvasStore.getState().setNodeRects(liveNodeRects(scene));
    canvasStore.getState().setOver(over);
  }
  const at = (target: Element, type: string, x: number, y: number, more = {}) => {
    const event = new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerType: "mouse", ...more });
    target.dispatchEvent(event);
    return event;
  };
  const marked = (name: string) => [...document.querySelectorAll<HTMLElement>(`[${name}]`)].map((one) => one.dataset.box);
  const state = () => ({ top: marked("data-on-top"), beneath: marked("data-beneath") });
  const NOTHING = { top: [], beneath: [] };
  const box = (id: string) => document.querySelector(`[data-node-id="${id}"] > section`)!;
  const allow = (id: string) => document.querySelector(`[data-node-id="${id}"] button`)!;

  beforeEach(() => {
    document.body.innerHTML = '<div class="excalidraw excalidraw-container" tabindex="0"><canvas class="interactive"></canvas></div>';
    drawing = document.querySelector("canvas")!;
    app.selectedElementIds = {};
    app.activeTool.type = "selection";
    canvasStore.setState({ api: { getAppState: () => app, updateScene } as never, view: EMPTY_VIEW });
    // Ours are untrusted, as the one handed on: this one is told by its listener.
    drawing.addEventListener("pointerdown", canvasPress);
    stop = installTopmost(document, (event) => !(event.type === "pointerdown" && event.target === drawing && !(event as { real?: boolean }).real));
    show([node("a", 0), node("b", 100), node("c", 150, 50), node("alone", 900)]);
  });
  afterEach(() => {
    stop();
    canvasStore.setState({ api: null, over: {}, nodeRects: {}, view: EMPTY_VIEW });
    document.body.replaceChildren();
    vi.clearAllMocks();
  });

  it("switches off what lies under the one on top, and nothing else, as it goes from one to the next", () => {
    at(box("b"), "pointerover", 120, 20);
    expect(state()).toEqual({ top: ["b"], beneath: ["a"] });
    // The third lies over both.
    at(drawing, "pointermove", 180, 70);
    expect(state()).toEqual({ top: ["c"], beneath: ["a", "b"] });
    at(drawing, "pointermove", 120, 70);
    expect(state()).toEqual({ top: ["b"], beneath: ["a"] });
    // The part of the first that shows, its own again.
    at(drawing, "pointermove", 50, 50);
    expect(state()).toEqual(NOTHING);
    at(drawing, "pointermove", 950, 50);
    expect(state()).toEqual(NOTHING);
  });

  it("follows the canvas and the nodes under a pointer at rest: a pan, a zoom, a change of order", () => {
    at(box("b"), "pointerover", 120, 20);
    canvasStore.getState().setView({ ...EMPTY_VIEW, scrollX: 100 });
    expect(state()).toEqual(NOTHING);
    canvasStore.getState().setView({ ...EMPTY_VIEW, zoom: 0.5 });
    expect(state().top).toEqual(["b"]);
    show([node("b", 100), node("a", 0)]);
    canvasStore.getState().setView(EMPTY_VIEW);
    expect(state()).toEqual({ top: ["a"], beneath: ["b"] });
  });

  it("measures nothing of the page", () => {
    const measured = vi.spyOn(Element.prototype, "getBoundingClientRect");
    at(box("b"), "pointerover", 120, 20);
    at(drawing, "pointermove", 180, 70);
    expect(measured).not.toHaveBeenCalled();
    measured.mockRestore();
  });

  it("changes nothing while a press goes on, and looks again at its release", () => {
    at(drawing, "pointermove", 120, 20, { buttons: 1 });
    expect(state()).toEqual(NOTHING);
    at(drawing, "pointerup", 120, 20);
    expect(state().top).toEqual(["b"]);
  });

  it("gives the canvas a press on the top card that came with no move before it, a finger's too, and forgets the finger", () => {
    const event = at(box("b"), "pointerdown", 120, 20, { button: 0, buttons: 1, pointerType: "touch" });
    expect(canvasPress).toHaveBeenCalledOnce();
    expect(canvasPress.mock.calls[0][0]).toMatchObject({ clientX: 120, clientY: 20, pointerType: "touch" });
    expect(event.defaultPrevented).toBe(true);
    at(drawing, "pointerup", 120, 20, { pointerType: "touch" });
    expect(state()).toEqual(NOTHING);
  });

  it("takes a press, and its click, from a control the card came over this very moment", () => {
    const pressed = vi.fn();
    allow("a").addEventListener("pointerdown", pressed);
    allow("a").addEventListener("click", pressed);
    at(allow("a"), "pointerdown", 120, 20, { button: 0 });
    at(allow("a"), "click", 120, 20);
    expect(pressed).not.toHaveBeenCalled();
    expect(canvasPress).toHaveBeenCalledOnce();
  });

  it("leaves a press to the controls one sees: the top card's, and those of the part that shows", () => {
    const pressed = vi.fn();
    for (const id of ["a", "b"]) allow(id).addEventListener("pointerdown", pressed);
    at(allow("b"), "pointerdown", 120, 20, { button: 0 });
    at(allow("a"), "pointerdown", 50, 20, { button: 0 });
    expect(pressed).toHaveBeenCalledTimes(2);
    expect(canvasPress).not.toHaveBeenCalled();
  });

  it("hands the canvas a wheel that comes before any move", () => {
    // happy-dom's wheel has no place of its own.
    const wheel = () => Object.assign(new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true }), { clientX: 120, clientY: 20 });
    const event = wheel();
    box("b").dispatchEvent(event);
    expect(forwardWheel).toHaveBeenCalledExactlyOnceWith(event);
    expect(event.defaultPrevented).toBe(true);
    allow("b").dispatchEvent(wheel());
    expect(forwardWheel).toHaveBeenCalledOnce();
  });

  it("lets go of what is selected under it before a press, whose handles would take it", () => {
    const press = (more = {}) => {
      const event = Object.assign(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 120, clientY: 20, ...more }), { real: true });
      drawing.dispatchEvent(event);
    };
    app.selectedElementIds = { a: true };
    press();
    expect(updateScene).toHaveBeenCalledExactlyOnceWith({ appState: { selectedElementIds: {}, selectedGroupIds: {}, selectedLinearElement: null } });
    // Its own selection, another's elsewhere, and one a key adds to, stay.
    app.selectedElementIds = { a: true, b: true };
    press();
    app.selectedElementIds = { alone: true };
    press();
    app.selectedElementIds = { a: true };
    press({ ctrlKey: true });
    expect(updateScene).toHaveBeenCalledTimes(1);
  });

  it("leaves nothing behind", () => {
    at(box("b"), "pointerover", 120, 20);
    stop();
    expect(state()).toEqual(NOTHING);
  });
});

it("a click of Link never takes a board, a Fleet or an output that another node hides", () => {
  const point = { x: 50, y: 50 };
  const top = node("top", 0);
  for (const [kind, find] of [["kanban", boardAt], ["fleet", fleetAt], ["output", linkableNodeAt]] as const) {
    const under = node("under", 0, 0, kind);
    expect(find([top, under], point)).toBe("under");
    expect(find([under, top], point)).toBeNull();
  }
});

describe("the stylesheet's part", () => {
  const css = readSource("theme/excalidraw.css");
  it("stops the pointer on the box of a node over another, and switches off every control of those under it", () => {
    expect(css).toMatch(/:not\(\[data-on-top\]\) \[data-node-id\]\[data-covers\] > :not\(\[data-drop-veil\]\) \{\s*pointer-events: auto;/);
    const off = css.match(/\[data-beneath\]\s+:is\(([^)]*)\)\s*\{\s*pointer-events: none !important;/);
    const listed = off![1].split(",").map((s) => s.trim());
    expect(listed).toEqual([...LIVE_CONTROL.split(",").map((s) => s.trim()), "[data-scrolls]", "[data-card-id]"]);
  });
});
