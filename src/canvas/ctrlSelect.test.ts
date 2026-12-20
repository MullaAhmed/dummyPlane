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
/** Where the node the person is at stands, beside the one they press. */
const BESIDE = { x: 1200, y: 400 };

let state: Record<string, unknown>;
let canvas: HTMLCanvasElement;
let name: HTMLElement;
let body: HTMLElement;
let stop: () => void;
let elements: ExcalidrawElement[];
/** What Excalidraw tells of a press it heard: what it hit. */
let pressHeard: (tool: unknown, down: unknown) => void;
const updateScene = vi.fn(({ appState }: { appState: Record<string, unknown> }) => Object.assign(state, appState));
const setActiveTool = vi.fn((tool: { type: string }) => Object.assign(state, { activeTool: tool }));
/** What Excalidraw, whose listeners come after, reads of each event. */
let heard: { type: string; keys: string }[];

const keysOf = (e: MouseEvent) => [e.ctrlKey && "ctrl", e.metaKey && "meta", e.shiftKey && "shift", e.altKey && "alt"].filter(Boolean).join("+") || "none";

function show(kind: NodeKind = "terminal") {
  elements = [{ ...createNodeElement(kind, ON_NODE), id: "n1" }, { ...createNodeElement("note", BESIDE), id: "n2" }];
  const onPointerDown = (heard: typeof pressHeard) => {
    pressHeard = heard;
    return () => {};
  };
  canvasStore.setState({ api: { getAppState: () => state, getSceneElements: () => elements, updateScene, setActiveTool, onPointerDown } as unknown as ExcalidrawImperativeAPI });
}
const selected = () => Object.keys(state.selectedElementIds as object).sort();
/** A node that is active alone, as a launch, Ctrl+Tab or the Agents panel leaves it. */
const arriveAt = (id: string) => Object.assign(state, { activeEmbeddable: { element: { id }, state: "active" }, selectedElementIds: {} });
/** Once Excalidraw is done with the release. */
const settle = () => vi.runAllTimers();

beforeEach(() => {
  state = { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, width: 1600, height: 900, activeTool: { type: "selection" }, selectedElementIds: {}, selectedGroupIds: {}, activeEmbeddable: null, viewModeEnabled: false, zenModeEnabled: false };
  document.body.innerHTML = `<div class="excalidraw excalidraw-container" tabindex="0"><canvas class="interactive"></canvas><div id="x-frame-name-g1">Group</div><div data-node-id="n1"><header data-node-chrome=""><b>Storm</b><button>More</button></header><div data-terminal="n1" tabindex="0"></div></div><div data-node-id="n2"></div></div>`;
  canvas = document.querySelector("canvas")!;
  name = document.querySelector("[id*='-frame-name-']")!;
  body = document.querySelector("[data-terminal]")!;
  heard = [];
  vi.useFakeTimers();
  updateScene.mockClear();
  setActiveTool.mockClear();
  for (const type of ["pointerdown", "pointermove", "pointerup", "click", "dblclick"]) document.querySelector(".excalidraw")!.addEventListener(type, (e) => heard.push({ type, keys: keysOf(e as MouseEvent) }));
  show();
  stop = installCtrlSelect();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  document.body.replaceChildren();
  canvasStore.setState({ api: null });
});

const CTRL = { ctrlKey: true };
function send(type: string, target: Element, at: { x: number; y: number }, init: MouseEventInit = CTRL, trusted = true) {
  const Kind = type === "click" || type === "dblclick" ? MouseEvent : PointerEvent;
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
    state.activeEmbeddable = { element: { id: "n2" }, state: "active" };
    state.selectedElementIds = { n2: true };
    click(canvas, ON_NODE, {});
    expect(updateScene).not.toHaveBeenCalled();
    click(canvas, ON_NODE);
    expect(state.activeEmbeddable).toBeNull();
    expect(selected()).toEqual(["n2"]);
  });

  it("keeps the node the person is at, active and not selected: after a launch, Ctrl+Tab or a press in the Agents panel", () => {
    arriveAt("n2");
    click(canvas, ON_NODE);
    expect(state.activeEmbeddable).toBeNull();
    expect(selected()).toEqual(["n2"]);
    settle();
    expect(selected()).toEqual(["n1", "n2"]);
  });

  it("keeps it too when the pointer crosses the middle of the other on its way, which Excalidraw takes for leaving it", () => {
    arriveAt("n2");
    send("pointermove", canvas, ON_NODE, {});
    state.activeEmbeddable = { element: { id: "n1" }, state: "hover" };
    click(canvas, ON_NODE);
    settle();
    expect(selected()).toEqual(["n1", "n2"]);
  });

  it("but not once they left it for the canvas: a press there, or Shift+Escape, which gives the canvas the keyboard", () => {
    for (const leave of [() => click(canvas, OFF_NODE, {}), () => document.querySelector<HTMLElement>(".excalidraw-container")!.focus()]) {
      arriveAt("n2");
      send("pointermove", canvas, ON_NODE, {});
      state.activeEmbeddable = null;
      leave();
      send("pointermove", canvas, ON_NODE, {});
      (document.activeElement as HTMLElement).blur();
      click(canvas, ON_NODE);
      settle();
      expect(selected()).toEqual(["n1"]);
    }
  });

  it("but not when it is out of sight: the canvas keys would act on a node the person does not see", () => {
    arriveAt("n2");
    state.scrollX = -1500;
    click(canvas, { x: ON_NODE.x - 1500, y: ON_NODE.y });
    settle();
    expect(selected()).toEqual(["n1"]);
  });

  it("with the hand, takes the selection tool, which keeps the selection; on the empty canvas the hand pans", () => {
    state.activeTool = { type: "hand" };
    expect(click(canvas, OFF_NODE)).toEqual(["ctrl", "ctrl"]);
    expect(setActiveTool).not.toHaveBeenCalled();
    heard = [];
    expect(click(canvas, ON_NODE)).toEqual(["shift", "shift"]);
    expect(state.activeTool).toEqual({ type: "selection" });
  });

  it("does not take two quick ones for the double-click that selects the node alone", () => {
    send("dblclick", canvas, ON_NODE);
    expect(heard).toEqual([]);
    send("dblclick", canvas, ON_NODE, {});
    expect(heard).toEqual([{ type: "dblclick", keys: "none" }]);
  });

  it("is on the node under the pointer, whatever Excalidraw made of it (a wire that passes by, its own hit zones)", () => {
    state.selectedElementIds = { n2: true };
    click(canvas, ON_NODE);
    state.selectedElementIds = { n2: true, wire: true };
    settle();
    expect(selected()).toEqual(["n1", "n2"]);
    click(canvas, ON_NODE);
    settle();
    expect(selected()).toEqual(["n2"]);
  });

  it("takes the place of its group, when that was selected: Excalidraw holds one or the other", () => {
    elements[0] = { ...elements[0], frameId: "g1" };
    state.selectedElementIds = { g1: true, n2: true };
    click(canvas, ON_NODE);
    settle();
    expect(selected()).toEqual(["n1", "n2"]);
  });

  it("leaves a drag's selection to Excalidraw", () => {
    send("pointerdown", canvas, ON_NODE);
    send("pointerup", canvas, { x: 460, y: 340 });
    settle();
    expect(updateScene).not.toHaveBeenCalled();
  });
});

describe("Ctrl+click on a node's header and controls", () => {
  const more = () => document.querySelector("button")!;

  it("is on the node: the canvas hears the press in place of the button, which does nothing", () => {
    const pressed = vi.fn();
    for (const type of ["pointerdown", "click"]) more().addEventListener(type, pressed);
    const onCanvas: string[] = [];
    canvas.addEventListener("pointerdown", (e) => onCanvas.push(`${keysOf(e)} ${e.clientX},${e.clientY}`));
    send("pointerdown", more(), ON_NODE);
    send("pointerup", canvas, ON_NODE);
    send("click", more(), ON_NODE);
    expect(onCanvas).toEqual(["shift 400,300"]);
    expect(pressed).not.toHaveBeenCalled();
    settle();
    expect(selected()).toEqual(["n1"]);
  });

  it("leaves the button its next click, the keyboard's included", () => {
    const pressed = vi.fn();
    more().addEventListener("click", pressed);
    send("pointerdown", more(), ON_NODE);
    send("pointerup", canvas, ON_NODE);
    settle();
    send("click", more(), ON_NODE, {});
    expect(pressed).toHaveBeenCalledOnce();
  });

  it("in the active node: its header selects it, its buttons and its body keep their Ctrl", () => {
    arriveAt("n1");
    expect(click(more(), ON_NODE)).toEqual(["ctrl", "ctrl"]);
    heard = [];
    expect(click(body, ON_NODE)).toEqual(["ctrl", "ctrl"]);
    expect(updateScene).not.toHaveBeenCalled();
    click(document.querySelector("header b")!, ON_NODE);
    settle();
    expect(state.activeEmbeddable).toBeNull();
    expect(selected()).toEqual(["n1"]);
  });
});

describe("Ctrl+click on the card a node is seen as from afar", () => {
  it("is on the node, the active one too: the card covers the body that keeps its Ctrl", () => {
    const card = document.createElement("div");
    card.dataset.farCard = "n1";
    document.querySelector("[data-node-id='n1']")!.append(card);
    arriveAt("n1");
    click(card, ON_NODE);
    settle();
    expect(selected()).toEqual(["n1"]);
  });
});

describe("Ctrl off the nodes", () => {
  const NOTHING = { hit: { element: null, hasHitCommonBoundingBoxOfSelectedElements: false }, resize: { isResizing: false } };

  it("adds a drawn shape as Shift+click does, and leaves what Excalidraw made of it", () => {
    state.selectedElementIds = { n2: true };
    send("pointerdown", canvas, OFF_NODE);
    pressHeard({}, { ...NOTHING, hit: { ...NOTHING.hit, element: { id: "shape" } } });
    state.selectedElementIds = { n2: true, shape: true };
    send("pointermove", canvas, { x: 1450, y: 840 });
    send("pointerup", canvas, OFF_NODE);
    settle();
    expect(heard.map((h) => h.keys)).toEqual(["shift", "ctrl", "shift"]);
    expect(selected()).toEqual(["n2", "shape"]);
  });

  it("on the empty canvas, a drag adds what it surrounds: its moves are Shift's too", () => {
    send("pointerdown", canvas, OFF_NODE);
    pressHeard({}, NOTHING);
    send("pointermove", canvas, { x: 1450, y: 800 });
    send("pointerup", canvas, { x: 1400, y: 700 });
    expect(heard.map((h) => h.keys)).toEqual(["shift", "shift", "shift"]);
  });

  it("on the empty canvas, a click keeps the selection, between two selected nodes too, where Excalidraw drops it", () => {
    state.selectedElementIds = { n1: true, n2: true };
    send("pointerdown", canvas, OFF_NODE);
    pressHeard({}, { ...NOTHING, hit: { element: null, hasHitCommonBoundingBoxOfSelectedElements: true } });
    state.selectedElementIds = {};
    send("pointerup", canvas, OFF_NODE);
    settle();
    expect(selected()).toEqual(["n1", "n2"]);
  });
});

describe("Ctrl keeps its meaning", () => {
  it("inside the active node's own body, and with Shift or Alt", () => {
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

  it("on a point of the selected line, and in a line's or an image's editor", () => {
    for (const mode of [{ selectedLinearElement: { hoverPointIndex: 0 } }, { editingLinearElement: {} }, { croppingElementId: "i1" }]) {
      Object.assign(state, { selectedLinearElement: null, editingLinearElement: null, croppingElementId: null }, mode);
      heard = [];
      expect(click(canvas, OFF_NODE)).toEqual(["ctrl", "ctrl"]);
    }
    Object.assign(state, { croppingElementId: null, selectedLinearElement: { hoverPointIndex: -1, segmentMidPointHoveredCoords: null } });
    heard = [];
    expect(click(canvas, OFF_NODE)).toEqual(["shift", "shift"]);
  });

  it("once it stops listening", () => {
    stop();
    expect(click(canvas, ON_NODE)).toEqual(["ctrl", "ctrl"]);
  });
});
