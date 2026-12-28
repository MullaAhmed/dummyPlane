import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { forwardWheel } from "@/agents/linkOverlay";
import { clientOf, sceneOf } from "@/agents/placement";
import { canvasStore } from "./canvasStore";
import { handToCanvas } from "./handToCanvas";
import { isGrown } from "./grownOnTop";
import { NODE_ID_ATTRIBUTE } from "./liveControls";
import { nodeKindOf } from "./nodeElement";

/**
 * Where nodes overlap, the pointer reaches the one on top alone. Excalidraw keeps the pointer from an inactive node, and
 * the stylesheet gives it back to the node's controls (./liveControls.ts): a press on the bare part of the card on top
 * would fall through it to an Allow, a field or a Close of a card it hides.
 *
 * - The page: a node that lies over another (`over`, from the scene, when it changes) stops the pointer with its whole
 *   box (`data-covers`, theme/excalidraw.css). So whatever comes first, a touch or a press by a pointer at rest, nothing
 *   under it hears it, with no listener needed.
 * - With the pointer on it, it is as any other node, its bare part the canvas's to select and drag (`data-on-top`), and
 *   the nodes under it are switched off instead (`data-beneath`). That is what this module sets and takes away.
 */

const COVERS = "[data-covers]";
const ON_TOP = "data-on-top";
const BENEATH = "data-beneath";
const CONTAINER = ".excalidraw__embeddable-container";
const CANVAS = ".excalidraw canvas.interactive";

/** Which nodes each node lies over, whole or in part; `drawn` as the page shows them, the topmost last. Those off the screen (`hidden`: folded in their group or strip) lie over nothing. */
export function overOf(drawn: readonly ExcalidrawElement[], hidden: ReadonlySet<string>): Record<string, string[]> {
  const nodes = drawn.filter((e) => !e.isDeleted && nodeKindOf(e) !== null && !hidden.has(e.id));
  const over: Record<string, string[]> = {};
  nodes.forEach((top, i) => {
    const under = nodes.slice(0, i).filter((e) => e.x < top.x + top.width && top.x < e.x + e.width && e.y < top.y + top.height && top.y < e.y + e.height);
    if (under.length > 0) over[top.id] = under.map((e) => e.id);
  });
  return over;
}

/** Whether a node drawn over `nodeId` lies on `box`, in window px; a point is a box of no size. */
export function hasNodeOver(nodeId: string, box: { left: number; top: number; width: number; height: number }): boolean {
  const { over, nodeRects, view } = canvasStore.getState();
  return Object.keys(over).some((id) => {
    const rect = over[id].includes(nodeId) ? nodeRects[id] : undefined;
    if (!rect) return false;
    const { x, y } = clientOf(rect, view);
    return x < box.left + box.width && box.left < x + rect.width * view.zoom && y < box.top + box.height && box.top < y + rect.height * view.zoom;
  });
}

/** For the canvas's life. Returns what stops it. */
export function installTopmost(doc: Document = document, trusted: (event: Event) => boolean = (event) => event.isTrusted): () => void {
  /** The node under the pointer that lies over others, those it lies over, and what was marked for it. */
  let on: { id: string; under: readonly string[]; top: Element | null; beneath: Element[] } | null = null;
  let last: { x: number; y: number } | null = null;
  /** The press was taken from what is under the card: so is the click the browser makes of it. */
  let taken = false;

  const containerOf = (id: string) => doc.querySelector(`.excalidraw [${NODE_ID_ATTRIBUTE}="${CSS.escape(id)}"]`)?.closest(CONTAINER) ?? null;

  /** Of the nodes that lie over others, the topmost at the pointer. The scene's own figures: nothing of the page is measured. */
  const topAt = (): string | null => {
    const { over, nodeRects, view } = canvasStore.getState();
    const ids = last ? Object.keys(over) : [];
    if (ids.length === 0) return null;
    const { x, y } = sceneOf(last!, view);
    const here = ids.filter((id) => {
      const rect = nodeRects[id];
      return rect && x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;
    });
    return here.find((id) => !here.some((other) => over[other].includes(id))) ?? null;
  };
  const leave = () => {
    on?.top?.removeAttribute(ON_TOP);
    on?.beneath.forEach((one) => one.removeAttribute(BENEATH));
    on = null;
  };
  const settle = () => {
    const id = topAt();
    const under = id === null ? undefined : canvasStore.getState().over[id];
    if (id === (on?.id ?? null) && under === on?.under) return;
    leave();
    if (id === null || !under) return;
    on = { id, under, top: containerOf(id), beneath: under.map(containerOf).filter((one) => one !== null) };
    on.top?.setAttribute(ON_TOP, "");
    on.beneath.forEach((one) => one.setAttribute(BENEATH, ""));
  };

  const look = (event: PointerEvent) => {
    // Not while a press goes on: what was pressed keeps the pointer.
    if (!trusted(event) || (event.buttons !== 0 && event.type !== "pointerdown")) return;
    last = { x: event.clientX, y: event.clientY };
    settle();
  };

  /** What this event is on, when the canvas must have it: the box of the card on top, before the pointer was seen on it, or a node it hides (it came there this very moment). */
  const astray = (target: EventTarget | null): boolean => {
    const node = target instanceof Element ? target.closest(`.excalidraw [${NODE_ID_ATTRIBUTE}]`) : null;
    if (!node || !on) return false;
    if (on.under.includes(node.getAttribute(NODE_ID_ATTRIBUTE)!)) return true;
    return (target as Element).parentElement === node && node.matches(COVERS);
  };

  const onPointerDown = (event: PointerEvent) => {
    if (!trusted(event)) return;
    taken = false;
    look(event);
    const { api } = canvasStore.getState();
    const { target } = event;
    if (!on || !api || event.button !== 0 || !(target instanceof Element)) return;
    const lost = astray(target);
    const added = event.ctrlKey || event.metaKey || event.shiftKey;
    const { selectedElementIds, activeTool } = api.getAppState();
    // What is selected under the card has its resize handles there: they are not to be taken through it.
    const handles = Object.keys(selectedElementIds).some((id) => selectedElementIds[id] && (on!.under.includes(id) || isGrown(on!.id)));
    if ((lost || target.matches(CANVAS)) && !added && activeTool.type === "selection" && !selectedElementIds[on.id] && handles) {
      api.updateScene({ appState: { selectedElementIds: {}, selectedGroupIds: {}, selectedLinearElement: null } });
    }
    // A card seen from afar takes its press itself (./farPress.ts).
    if (!lost || target.closest("[data-covered] > [data-far-card]")) return;
    const canvas = doc.querySelector(CANVAS);
    if (!canvas) return;
    taken = true;
    // A finger holds what it touched: let go, the canvas hears the rest.
    if (target.hasPointerCapture?.(event.pointerId)) target.releasePointerCapture(event.pointerId);
    handToCanvas(event, canvas, added);
    doc.querySelector<HTMLElement>(".excalidraw-container")?.focus({ preventScroll: true });
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!trusted(event)) return;
    // The browser's click comes after this, in the same task or the next.
    if (taken) setTimeout(() => (taken = false), 0);
    // A finger lifted is nowhere.
    last = event.pointerType === "mouse" ? { x: event.clientX, y: event.clientY } : null;
    settle();
  };
  const onClick = (event: MouseEvent) => {
    if (!trusted(event) || !taken) return;
    taken = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const onWheel = (event: WheelEvent) => {
    if (!trusted(event)) return;
    last = { x: event.clientX, y: event.clientY };
    settle();
    if (!astray(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    forwardWheel(event);
  };

  // The canvas moved, or a node did, under a pointer at rest.
  const unhear = canvasStore.subscribe((now, before) => {
    if (now.over !== before.over || now.nodeRects !== before.nodeRects || now.view !== before.view) settle();
  });
  // Capture, and before the others of the canvas: they read what this leaves.
  doc.addEventListener("pointerover", look, true);
  doc.addEventListener("pointermove", look, { capture: true, passive: true });
  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("pointerup", onPointerUp, true);
  doc.addEventListener("pointercancel", onPointerUp, true);
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("wheel", onWheel, { capture: true, passive: false });
  return () => {
    unhear();
    doc.removeEventListener("pointerover", look, true);
    doc.removeEventListener("pointermove", look, true);
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("pointerup", onPointerUp, true);
    doc.removeEventListener("pointercancel", onPointerUp, true);
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("wheel", onWheel, true);
    leave();
  };
}
