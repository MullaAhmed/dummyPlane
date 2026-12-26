// @vitest-environment happy-dom
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readSource } from "@/theme/cssBlocks";
import { boardAt } from "@/agents/wires";
import { sceneTarget } from "@/radial/target";
import { nodesStore } from "@/store/nodes";
import { canvasStore } from "./canvasStore";
import { drawnOrder, installGrownOnTop, topHit } from "./grownOnTop";
import { findAnyNodeAt } from "./hitTest";
import { LIVE_CONTROL } from "./liveControls";
import { createNodeElement } from "./nodeElement";
import { topmostAt } from "./selectInCard";

const node = (id: string, x = 360, y = 220) => ({ ...createNodeElement("terminal", { x, y }), id }) as unknown as ExcalidrawElement;
const box = { x: 0, y: 0, width: 1, height: 1 };
const record = (grown: boolean) => ({ workspaceId: "w", kind: "terminal", payload: { title: "", agent: "claude", cwd: "/", ...(grown ? { askRoom: { from: box, to: box, moved: [] } } : {}) } });

/** `grown` comes first in the scene, and the card it covers after it. */
const scene = [node("grown"), node("under")];
beforeEach(() => nodesStore.setState({ nodes: { grown: record(true), under: record(false) } } as never));
afterEach(() => {
  nodesStore.setState({ nodes: {} });
  canvasStore.setState({ api: null });
  document.body.replaceChildren();
});

describe("what the canvas finds under the pointer", () => {
  it("is the grown card alone, whatever the order of the scene, with the wires and cards under it left out", () => {
    const wire = { id: "wire" } as ExcalidrawElement;
    expect(topHit([...scene, wire]).map((e) => e.id)).toEqual(["grown"]);
    const others = [scene[1], wire];
    expect(topHit(others)).toBe(others);
  });

  it("is the same for the app's own searches: a Ctrl+click, a drop, a press on words", () => {
    expect(findAnyNodeAt(scene, 100, 100)?.id).toBe("grown");
    const app = { zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0 };
    expect(topmostAt({ getAppState: () => app, getSceneElements: () => scene } as never, 100, 100)).toBe("grown");
    // A right click's menu, and what "Link" takes.
    const board = { ...createNodeElement("kanban", { x: 360, y: 220 }), id: "board" } as unknown as ExcalidrawElement;
    const pick = { point: { x: 100, y: 100 }, zoom: 1, selectedIds: [], groupIds: new Set<string>() };
    expect(sceneTarget({ ...pick, elements: scene })).toEqual({ kind: "terminal", id: "grown" });
    expect(boardAt([...scene, board], pick.point)).toBeNull();
    nodesStore.setState({ nodes: { grown: record(false), under: record(false) } } as never);
    expect(sceneTarget({ ...pick, elements: scene })).toEqual({ kind: "terminal", id: "under" });
    expect(boardAt([...scene, board], pick.point)).toBe("board");
    expect(findAnyNodeAt(scene, 100, 100)?.id).toBe("under");
    expect(drawnOrder(scene)).toBe(scene);
  });
});

describe("the pointer on a grown card", () => {
  let card: HTMLElement;
  let canvas: HTMLElement;
  let drawing: HTMLCanvasElement;
  let stop: () => void;
  const at = (target: Element, type: string, x: number, y: number, more = {}) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, ...more }));
  const state = () => [canvas.hasAttribute("data-over-grown"), card.hasAttribute("data-under-pointer")];

  beforeEach(() => {
    canvas = document.body.appendChild(document.createElement("div"));
    canvas.setAttribute("data-live-controls", "");
    drawing = canvas.appendChild(document.createElement("canvas"));
    card = canvas.appendChild(document.createElement("div"));
    card.setAttribute("data-ask-grown", "");
    card.dataset.terminal = "grown";
    card.getBoundingClientRect = () => new DOMRect(100, 100, 200, 200);
    stop = installGrownOnTop();
  });
  afterEach(() => stop());

  it("switches off what is under it from its first sign until it leaves", () => {
    at(card, "pointerover", 150, 150);
    expect(state()).toEqual([true, true]);
    // On its bare part the pointer is the canvas's.
    at(drawing, "pointermove", 160, 160);
    expect(state()).toEqual([true, true]);
    at(drawing, "pointermove", 320, 160);
    expect(state()).toEqual([false, false]);
  });

  it("lets go once the card is its own size again, and with the canvas", () => {
    at(card, "pointerover", 150, 150);
    card.removeAttribute("data-ask-grown");
    at(drawing, "pointermove", 160, 160);
    expect(state()).toEqual([false, false]);
    card.setAttribute("data-ask-grown", "");
    at(card, "pointerover", 150, 150);
    stop();
    expect(state()).toEqual([false, false]);
    expect("dpTopHit" in globalThis).toBe(false);
  });

  it("does not take a drag that crosses it", () => {
    at(card, "pointermove", 150, 150, { buttons: 1 });
    expect(state()).toEqual([false, false]);
  });

  it("lets go of what is selected under it before a press, whose handles would take it", () => {
    const updateScene = vi.fn();
    const app = { selectedElementIds: { under: true } as Record<string, true>, activeTool: { type: "selection" } };
    canvasStore.setState({ api: { getAppState: () => app, updateScene } as never });
    at(card, "pointerover", 150, 150);
    at(drawing, "pointerdown", 150, 150, { button: 0 });
    expect(updateScene).toHaveBeenCalledExactlyOnceWith({ appState: { selectedElementIds: {}, selectedGroupIds: {}, selectedLinearElement: null } });
    // Its own selection, and one a key adds to, stay.
    app.selectedElementIds = { grown: true };
    at(drawing, "pointerdown", 150, 150, { button: 0 });
    app.selectedElementIds = { under: true };
    at(drawing, "pointerdown", 150, 150, { button: 0, ctrlKey: true });
    expect(updateScene).toHaveBeenCalledTimes(1);
  });
});

describe("the stylesheet's part", () => {
  const css = readSource("theme/excalidraw.css");
  it("stops the pointer on the card, and switches off every control the canvas leaves live", () => {
    expect(css).toMatch(/\[data-ask-grown\]:not\(\[data-under-pointer\]\)\s*\{\s*pointer-events: auto;/);
    const off = css.match(/\[data-over-grown\]\s+\.excalidraw__embeddable-container:not\(:has\(\[data-under-pointer\]\)\)\s+:is\(([^)]*)\)\s*\{\s*pointer-events: none !important;/);
    expect(off![1].split(",").map((s) => s.trim())).toEqual(LIVE_CONTROL.split(",").map((s) => s.trim()));
  });
});
