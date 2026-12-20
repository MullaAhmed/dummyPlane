import { sceneOf } from "@/agents/placement";
import { canvasStore, viewFrom } from "./canvasStore";
import { findAnyNodeAt } from "./hitTest";

/** Excalidraw's pointer canvas, which also takes the presses an inactive node lets through, and a group's name. */
const CANVAS = ".excalidraw canvas.interactive";
const GROUP_NAME = '.excalidraw [id*="-frame-name-"]';

type Modified = Pick<MouseEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

/** Ctrl (Cmd) alone: with Shift or Alt it is another gesture, left to Excalidraw. */
const ctrlAlone = (event: Modified) => (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;

/** Whether the event is over a node or a group's name, where the canvas, not the node, takes the pointer. */
function overNode(event: MouseEvent): boolean {
  if (!(event.target instanceof Element)) return false;
  if (event.target.closest(GROUP_NAME)) return true;
  const api = canvasStore.getState().api;
  if (!api || !event.target.closest(CANVAS)) return false;
  const view = viewFrom(api.getAppState());
  const point = sceneOf({ x: event.clientX, y: event.clientY }, view);
  return findAnyNodeAt(api.getSceneElements(), point.x, point.y) !== null;
}

/** The event as Excalidraw and React read it from here on: Shift held, Ctrl not. */
function readAsShift(event: PointerEvent) {
  for (const [key, value] of [["ctrlKey", false], ["metaKey", false], ["shiftKey", true]] as const) Object.defineProperty(event, key, { configurable: true, value });
}

/**
 * Ctrl+click on a node, or on a group's name, adds it to the selection, or takes it out (the user, 2026-12-20), as
 * Shift+click does. Excalidraw keeps Ctrl for picking one shape out of a group, and drops the rest of the selection:
 * its press and its release over a node are read as Shift's, so everything that follows is Excalidraw's own (a drag
 * moves all that is selected). With the selection tool only; the moves in between keep their keys, as Shift held
 * during a drag would lock it to an axis. On a drawn shape, on the empty canvas, and inside the active node (its
 * terminal's links open with Ctrl) Ctrl keeps its meaning. Returns a function that stops listening.
 */
export function installCtrlSelect(doc: Document = document): () => void {
  let pressed: number | null = null;
  const onPointerDown = (event: PointerEvent) => {
    if (!event.isTrusted) return;
    pressed = null;
    if (event.button !== 0 || !ctrlAlone(event)) return;
    const api = canvasStore.getState().api;
    if (!api) return;
    const { activeTool, viewModeEnabled, activeEmbeddable } = api.getAppState();
    if (activeTool.type !== "selection" || viewModeEnabled || !overNode(event)) return;
    pressed = event.pointerId;
    readAsShift(event);
    // A press on another node leaves the active one, as any other does: while one is active Excalidraw drags nothing,
    // and the keys would be its terminal's, not the selection's. It stays selected.
    if (activeEmbeddable) api.updateScene({ appState: { activeEmbeddable: null } });
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!event.isTrusted || pressed !== event.pointerId) return;
    pressed = null;
    // Whatever is held by now: the press said what the click is.
    readAsShift(event);
  };
  const onPointerCancel = () => {
    pressed = null;
  };
  // Two quick Ctrl+clicks add a node and take it out again: not the double-click that selects it alone and activates it.
  const onDoubleClick = (event: MouseEvent) => {
    if (event.isTrusted && ctrlAlone(event) && overNode(event)) event.stopImmediatePropagation();
  };
  // Capture: before React's root and Excalidraw's own listeners on the window.
  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("pointerup", onPointerUp, true);
  doc.addEventListener("pointercancel", onPointerCancel, true);
  doc.addEventListener("dblclick", onDoubleClick, true);
  return () => {
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("pointerup", onPointerUp, true);
    doc.removeEventListener("pointercancel", onPointerCancel, true);
    doc.removeEventListener("dblclick", onDoubleClick, true);
  };
}
