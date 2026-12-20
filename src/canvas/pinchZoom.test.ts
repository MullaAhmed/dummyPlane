// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { forwardWheel } from "@/agents/linkOverlay";
import { nodesStore } from "@/store/nodes";
import { canvasStore } from "./canvasStore";
import { installPinchZoom } from "./pinchZoom";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { NEVER: "NEVER", IMMEDIATELY: "IMMEDIATELY" } }));
vi.mock("@/agents/linkOverlay", () => ({ forwardWheel: vi.fn() }));

/** Ported from the upstream fix (10de1537): the pinch over the inside of the active node goes on to the canvas. */
let uninstall: () => void;
let active: string | null;
const element = (id: string) => document.getElementById(id)!;

beforeEach(() => {
  vi.mocked(forwardWheel).mockClear();
  const node = (id: string) => `<div data-node-id="${id}"><div id="${id}-body"><textarea id="${id}-field"></textarea><canvas id="${id}-canvas"></canvas></div></div>`;
  document.body.innerHTML = `<div class="excalidraw"><canvas class="interactive" id="surface"></canvas>${node("board")}${node("file")}${node("chat")}</div><div data-node-id="board"><p id="outside"></p></div>`;
  const record = (kind: string) => ({ workspaceId: "w1", kind, payload: {} });
  nodesStore.setState({ nodes: { board: record("kanban"), file: record("file"), chat: record("terminal") } as never });
  canvasStore.setState({ api: { getAppState: () => ({ activeEmbeddable: active ? { state: "active", element: { id: active } } : null }) } as unknown as ExcalidrawImperativeAPI });
  active = "board";
  uninstall = installPinchZoom(document);
});

afterEach(() => {
  uninstall();
  nodesStore.setState({ nodes: {} });
  canvasStore.setState({ api: null });
});

// happy-dom's WheelEvent drops ctrlKey: the flags are set on the event itself.
function wheel(id: string, { ctrlKey = true, metaKey = false } = {}): WheelEvent {
  const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -12 });
  Object.defineProperty(event, "ctrlKey", { value: ctrlKey });
  Object.defineProperty(event, "metaKey", { value: metaKey });
  element(id).dispatchEvent(event);
  return event;
}

describe("a pinch, or Ctrl+wheel, inside the active node", () => {
  it.each(["board", "file"])("zooms the canvas over an active %s", (id) => {
    active = id;
    expect(wheel(`${id}-body`).defaultPrevented).toBe(true);
    expect(forwardWheel).toHaveBeenCalledTimes(1);
  });

  it("zooms with Cmd too", () => {
    wheel("board-body", { ctrlKey: false, metaKey: true });
    expect(forwardWheel).toHaveBeenCalledTimes(1);
  });

  it("is not sent twice over a text area or a canvas, which Excalidraw zooms on itself", () => {
    wheel("board-field");
    wheel("board-canvas");
    wheel("surface");
    expect(forwardWheel).not.toHaveBeenCalled();
  });

  it("leaves a plain wheel to the node", () => {
    expect(wheel("board-body", { ctrlKey: false }).defaultPrevented).toBe(false);
    expect(forwardWheel).not.toHaveBeenCalled();
  });

  it("leaves a terminal or a chat as it was", () => {
    active = "chat";
    wheel("chat-body");
    expect(forwardWheel).not.toHaveBeenCalled();
  });

  it("leaves an inactive node, whose controls hand their wheel on themselves, and what is off the canvas", () => {
    wheel("file-body");
    wheel("outside");
    active = null;
    wheel("board-body");
    expect(forwardWheel).not.toHaveBeenCalled();
  });

  it("leaves what a node took for itself, as an output's zoom does", () => {
    element("board-body").addEventListener("wheel", (event) => event.stopPropagation());
    wheel("board-body");
    expect(forwardWheel).not.toHaveBeenCalled();
  });
});
