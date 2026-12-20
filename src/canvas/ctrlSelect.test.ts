// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { canvasStore } from "./canvasStore";
import { installCtrlSelect } from "./ctrlSelect";
import { createNodeElement, type NodeKind } from "./nodeElement";

// Nodes centred on (400, 300): the point they are pressed at. Nothing of theirs reaches (1500, 850).
const ON_NODE = { x: 400, y: 300 };
const OFF_NODE = { x: 1500, y: 850 };

let state: Record<string, unknown>;
let canvas: HTMLCanvasElement;
let name: HTMLElement;
let body: HTMLElement;
let stop: () => void;
const updateScene = vi.fn();
/** What Excalidraw, whose listeners come after, reads of each event. */
let heard: { type: string; keys: string }[];

const keysOf = (e: MouseEvent) => [e.ctrlKey && "ctrl", e.metaKey && "meta", e.shiftKey && "shift", e.altKey && "alt"].filter(Boolean).join("+") || "none";

function show(kind: NodeKind = "terminal") {
  const elements: ExcalidrawElement[] = [createNodeElement(kind, ON_NODE)];
  canvasStore.setState({ api: { getAppState: () => state, getSceneElements: () => elements, updateScene } as unknown as ExcalidrawImperativeAPI });
}

beforeEach(() => {
  state = { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, width: 1600, height: 900, activeTool: { type: "selection" }, selectedElementIds: {}, activeEmbeddable: null, viewModeEnabled: false, zenModeEnabled: false };
  document.body.innerHTML = `<div class="excalidraw"><canvas class="interactive"></canvas><div id="x-frame-name-g1">Group</div><div data-terminal="t1"></div></div>`;
  canvas = document.querySelector("canvas")!;
  name = document.querySelector("[id*='-frame-name-']")!;
  body = document.querySelector("[data-terminal]")!;
  heard = [];
  updateScene.mockClear();
  for (const type of ["pointerdown", "pointermove", "pointerup", "dblclick"]) document.querySelector(".excalidraw")!.addEventListener(type, (e) => heard.push({ type, keys: keysOf(e as MouseEvent) }));
  show();
  stop = installCtrlSelect();
});
afterEach(() => {
  stop();
  document.body.replaceChildren();
  canvasStore.setState({ api: null });
});

const CTRL = { ctrlKey: true };
function send(type: string, target: Element, at: { x: number; y: number }, init: MouseEventInit = CTRL, trusted = true) {
  const Kind = type === "dblclick" ? MouseEvent : PointerEvent;
  const event = new Kind(type, { clientX: at.x, clientY: at.y, button: 0, bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, "isTrusted", { value: trusted });
  target.dispatchEvent(event);
}
const click = (target: Element, at: { x: number; y: number }, init?: MouseEventInit) => {
  send("pointerdown", target, at, init);
  send("pointerup", target, at, init);
  return heard.map((h) => h.keys);
};

describe("Ctrl+click on a node", () => {
  it.each(["terminal", "fleet", "note", "kanban", "file", "output"] as const)("is Excalidraw's Shift+click on a %s: added to the selection, or taken out", (kind) => {
    show(kind);
    expect(click(canvas, ON_NODE)).toEqual(["shift", "shift"]);
  });

  it("is the same with Cmd, and on a group's name", () => {
    expect(click(canvas, ON_NODE, { metaKey: true })).toEqual(["shift", "shift"]);
    heard = [];
    expect(click(name, OFF_NODE)).toEqual(["shift", "shift"]);
  });

  it("reads the release as the press even with Ctrl let go first, and leaves the moves between alone: Shift would lock a drag to an axis", () => {
    send("pointerdown", canvas, ON_NODE);
    send("pointermove", canvas, { x: 450, y: 340 });
    send("pointerup", canvas, { x: 450, y: 340 }, {});
    expect(heard.map((h) => h.keys)).toEqual(["shift", "ctrl", "shift"]);
    // The next click is its own.
    heard = [];
    expect(click(canvas, ON_NODE, {})).toEqual(["none", "none"]);
  });

  it("leaves the active node, which stays selected: a drag then moves them all", () => {
    click(canvas, ON_NODE);
    expect(updateScene).not.toHaveBeenCalled();
    state.activeEmbeddable = { element: { id: "t9" }, state: "active" };
    click(canvas, ON_NODE, {});
    expect(updateScene).not.toHaveBeenCalled();
    click(canvas, ON_NODE);
    expect(updateScene).toHaveBeenCalledExactlyOnceWith({ appState: { activeEmbeddable: null } });
  });

  it("does not take two quick ones for the double-click that selects the node alone", () => {
    send("dblclick", canvas, ON_NODE);
    expect(heard).toEqual([]);
    send("dblclick", canvas, ON_NODE, {});
    expect(heard).toEqual([{ type: "dblclick", keys: "none" }]);
  });
});

describe("Ctrl keeps its meaning", () => {
  it("off the nodes, inside the active node's own body, and with Shift or Alt", () => {
    expect(click(canvas, OFF_NODE)).toEqual(["ctrl", "ctrl"]);
    heard = [];
    expect(click(body, ON_NODE)).toEqual(["ctrl", "ctrl"]);
    heard = [];
    expect(click(canvas, ON_NODE, { ctrlKey: true, shiftKey: true })).toEqual(["ctrl+shift", "ctrl+shift"]);
    heard = [];
    expect(click(canvas, ON_NODE, { ctrlKey: true, altKey: true })).toEqual(["ctrl+alt", "ctrl+alt"]);
  });

  it("with another button, another tool, in reading mode, and for a press no one made", () => {
    expect(click(canvas, ON_NODE, { ctrlKey: true, button: 2 })).toEqual(["ctrl", "ctrl"]);
    heard = [];
    state.activeTool = { type: "arrow" };
    expect(click(canvas, ON_NODE)).toEqual(["ctrl", "ctrl"]);
    heard = [];
    state.activeTool = { type: "selection" };
    state.viewModeEnabled = true;
    expect(click(canvas, ON_NODE)).toEqual(["ctrl", "ctrl"]);
    heard = [];
    state.viewModeEnabled = false;
    send("pointerdown", canvas, ON_NODE, CTRL, false);
    expect(heard.map((h) => h.keys)).toEqual(["ctrl"]);
  });

  it("once it stops listening", () => {
    stop();
    expect(click(canvas, ON_NODE)).toEqual(["ctrl", "ctrl"]);
  });
});
