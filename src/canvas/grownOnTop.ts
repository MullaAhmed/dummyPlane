import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { canvasStore } from "./canvasStore";

/**
 * A chat card grown for a question lies over its neighbours (@/nodes/terminal/askRoom), and what is on top takes the
 * pointer, always: a press that went through it would answer another agent.
 *
 * - The page: every inactive node lets the pointer through to the canvas but for its controls, so those of a covered card
 *   would hear a press on the bare part of the card over them. A grown card stops the pointer by itself (theme/excalidraw.css).
 *   With the pointer on it, everything of the other nodes is switched off (`data-over-grown` on the canvas) and the card is
 *   as any other, its bare part the canvas's to select and drag: that is what this module sets and takes away. A press
 *   that comes before any of it was seen (the card grew under a pointer at rest) does nothing, rather than reach what is under.
 * - The canvas: Excalidraw finds what is under the pointer by the order of the scene, where the card may come before those it
 *   covers. Its hit test asks `dpTopHit` (scripts/excalidraw-top-hit.mjs), and ours `drawnOrder`.
 */

const GROWN = "[data-ask-grown]";
/** On the grown card the pointer is on. */
const UNDER_POINTER = "data-under-pointer";
/** On the canvas meanwhile. */
const OVER_GROWN = "data-over-grown";

export const isGrown = (nodeId: string): boolean => terminalOf(nodesStore.getState().nodes[nodeId])?.askRoom !== undefined;

/** `elements` as the page shows them, the topmost last: a grown card is over all others. The same array when none is grown. */
export function drawnOrder<T extends Pick<ExcalidrawElement, "id">>(elements: readonly T[]): readonly T[] {
  const grown = elements.filter((e) => isGrown(e.id));
  return grown.length === 0 ? elements : [...elements.filter((e) => !grown.includes(e)), ...grown];
}

/** Whether a grown card lies over the scene point: what else is there is under it. */
export const underGrown = (elements: readonly ExcalidrawElement[], { x, y }: { x: number; y: number }): boolean =>
  elements.some((e) => !e.isDeleted && isGrown(e.id) && x >= e.x && x <= e.x + e.width && y >= e.y && y <= e.y + e.height);

/** Of what the canvas found under the pointer: the grown card alone when there is one, as it hides the rest, wires and drawings included. */
export function topHit<T extends Pick<ExcalidrawElement, "id">>(hits: T[]): T[] {
  const grown = hits.filter((e) => isGrown(e.id)).at(-1);
  return grown ? [grown] : hits;
}

/** For the canvas's life. Returns what stops it. */
export function installGrownOnTop(doc: Document = document): () => void {
  const hook = globalThis as { dpTopHit?: typeof topHit };
  hook.dpTopHit = topHit;
  let on: { card: HTMLElement; canvas: HTMLElement } | null = null;

  const leave = () => {
    on?.card.removeAttribute(UNDER_POINTER);
    on?.canvas.removeAttribute(OVER_GROWN);
    on = null;
  };
  const stillOn = (x: number, y: number) => {
    if (!on?.card.isConnected || !on.card.matches(GROWN)) return false;
    const { left, right, top, bottom } = on.card.getBoundingClientRect();
    return x >= left && x < right && y >= top && y < bottom;
  };
  const look = (event: PointerEvent) => {
    if (on && stillOn(event.clientX, event.clientY)) return;
    if (on) leave();
    const card = event.target instanceof Element ? event.target.closest<HTMLElement>(GROWN) : null;
    const canvas = card?.closest<HTMLElement>("[data-live-controls], [data-canvas-view]");
    // Not while a press goes on (a drag that crosses it): what was pressed keeps the pointer.
    if (!card || !canvas || event.buttons !== 0) return;
    on = { card, canvas };
    card.setAttribute(UNDER_POINTER, "");
    canvas.setAttribute(OVER_GROWN, "");
  };
  /** What is selected under the card has its resize handles there: they are not to be taken through it. */
  const press = (event: PointerEvent) => {
    look(event);
    const nodeId = on?.card.dataset.terminal;
    const { api } = canvasStore.getState();
    if (!nodeId || !api || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || !(event.target instanceof HTMLCanvasElement)) return;
    const { selectedElementIds, activeTool } = api.getAppState();
    if (activeTool.type !== "selection" || selectedElementIds[nodeId] || !Object.values(selectedElementIds).some(Boolean)) return;
    api.updateScene({ appState: { selectedElementIds: {}, selectedGroupIds: {}, selectedLinearElement: null } });
  };

  doc.addEventListener("pointerover", look, true);
  doc.addEventListener("pointermove", look, { capture: true, passive: true });
  doc.addEventListener("pointerdown", press, true);
  return () => {
    doc.removeEventListener("pointerover", look, true);
    doc.removeEventListener("pointermove", look, true);
    doc.removeEventListener("pointerdown", press, true);
    leave();
    if (hook.dpTopHit === topHit) delete hook.dpTopHit;
  };
}
