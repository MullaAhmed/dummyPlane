import { flushSync } from "react-dom";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { sceneOf } from "@/agents/placement";
import { isCoveredByCard } from "@/nodes/far/covered";
import { focusTerminal } from "@/nodes/terminal/registry";
import { canvasStore, viewFrom } from "./canvasStore";
import { handToCanvas } from "./handToCanvas";
import { focusNode } from "./focusNode";
import { findAnyNodeAt } from "./hitTest";
import { NODE_ID_ATTRIBUTE } from "./liveControls";

const CANVAS = ".excalidraw canvas.interactive";

/** How far (window px) a press may move and still be a click, as for a Ctrl+click (./ctrlSelect.ts). */
const CLICK_SLOP = 6;

/** How long after a release a press in the same place is the second of a double click: the system's 500 ms, with room for a late event. */
const DOUBLE_MS = 600;

/**
 * One click anywhere on a card seen from afar (nodes/far) goes to its agent: Excalidraw does so only for a click in a
 * node's middle, not on the active one, and gives the click to a wire that crosses it. A drag stays Excalidraw's: on
 * the active node's card, which keeps the pointer to itself, the press is handed to the canvas so that the node moves.
 * With Ctrl, Shift or Alt, and with a drawing tool, the press means what it did. Returns a function that stops listening.
 * The second press of a double click on such a card is kept from everyone: the view has moved by then, and on bare
 * canvas it would open a new text that takes the keyboard from the agent's field.
 */
export function installFarPress(doc: Document = document): () => void {
  let press: { id: number; x: number; y: number; node: string; on: ExcalidrawElement | null } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let frame = 0;
  /** Where and when the last press that went to an agent was let go. */
  let went: { x: number; y: number; at: number } | null = null;
  /** The press held is under way (`id`), or was the last one: its release and its `dblclick` are kept too. */
  let held: { id: number } | null = null;

  const keep = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const onPointerDown = (event: PointerEvent) => {
    if (!event.isTrusted) return;
    press = null;
    held = null;
    if (went && event.button === 0 && Date.now() - went.at <= DOUBLE_MS && Math.hypot(event.clientX - went.x, event.clientY - went.y) <= CLICK_SLOP) {
      held = { id: event.pointerId };
      // A third press of the same spot belongs to it too.
      went.at = Date.now();
      keep(event);
      return;
    }
    went = null;
    const api = canvasStore.getState().api;
    const { target } = event;
    if (!api || !(target instanceof Element) || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const app = api.getAppState();
    const tool = app.activeTool.type;
    if (app.viewModeEnabled || app.multiElement || (tool !== "selection" && tool !== "hand")) return;
    const card = target.closest(".excalidraw [data-far-card]");
    let node: string | null | undefined = card?.closest(`[${NODE_ID_ATTRIBUTE}]`)?.getAttribute(NODE_ID_ATTRIBUTE);
    if (!card && target.matches(CANVAS)) {
      const point = sceneOf({ x: event.clientX, y: event.clientY }, viewFrom(app));
      node = findAnyNodeAt(api.getSceneElements(), point.x, point.y)?.id;
    }
    if (!node || !isCoveredByCard(node)) return;
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, node, on: null };
    const canvas = card && doc.querySelector(CANVAS);
    if (!canvas) return;
    // At once: Excalidraw drags nothing while a node is active, and reads its state in the press that follows.
    flushSync(() => api.updateScene({ appState: { activeEmbeddable: null } }));
    handToCanvas(event, canvas, false);
  };

  // What Excalidraw made of the press: a drawing or a note's text over the card keeps it.
  const stopPress = canvasStore.getState().api?.onPointerDown((_tool, { hit }) => {
    if (press) press.on = hit.element;
  });

  const onPointerUp = (event: PointerEvent) => {
    if (held?.id === event.pointerId) return keep(event);
    if (!event.isTrusted || press?.id !== event.pointerId) return;
    const { x, y, node, on } = press;
    press = null;
    if (Math.hypot(event.clientX - x, event.clientY - y) > CLICK_SLOP) return;
    // A wire passing over the card is not what was pressed; a shape or a text drawn on it is.
    if (on && on.id !== node && on.type !== "arrow" && on.type !== "line") return;
    went = { x: event.clientX, y: event.clientY, at: Date.now() };
    // Excalidraw is not done with this release: its own listeners come after this capture one.
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const api = canvasStore.getState().api;
      if (!api?.getSceneElements().some((e) => e.id === node)) return;
      if (api.getAppState().activeTool.type !== "selection") api.setActiveTool({ type: "selection" });
      api.updateScene({ appState: { selectedLinearElement: null } });
      focusNode(node);
      // The card goes with the next drawings, and takes no keyboard for what it covers meanwhile.
      frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => focusTerminal(node))));
    }, 0);
  };

  const onPointerCancel = () => (press = null);
  const onDoubleClick = (event: MouseEvent) => {
    if (held) keep(event);
  };

  // Capture: before React's root, Excalidraw's own listeners and the card's own.
  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("pointerup", onPointerUp, true);
  doc.addEventListener("pointercancel", onPointerCancel, true);
  doc.addEventListener("dblclick", onDoubleClick, true);
  return () => {
    stopPress?.();
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("pointerup", onPointerUp, true);
    doc.removeEventListener("pointercancel", onPointerCancel, true);
    doc.removeEventListener("dblclick", onDoubleClick, true);
    if (timer !== null) clearTimeout(timer);
    cancelAnimationFrame(frame);
  };
}
