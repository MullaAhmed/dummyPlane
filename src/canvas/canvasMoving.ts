import { canvasStore } from "./canvasStore";

/**
 * While the canvas moves (a pan, a zoom), <html> bears this attribute, and the glass rules of index.css lay no blur:
 * every pane over the canvas, a card's or the app's own, blurs again on each frame it moves under, and together they
 * cost a third of a pan's frame. The tints stay; the blur comes back at rest.
 */
export const MOVING_ATTRIBUTE = "data-canvas-moving";
/** A move shorter than this (a jump to a node, a nudge) keeps the blur: no change for a moment nobody would see move. */
export const MOVE_MIN_MS = 80;
/** The blur comes back once the canvas has been still this long. */
export const REST_MS = 150;

/** Marks <html> while the canvas moves; returns what stops watching. */
export function watchCanvasMoving(root: HTMLElement = document.documentElement): () => void {
  let since = 0;
  let last = 0;
  let rest: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    root.removeAttribute(MOVING_ATTRIBUTE);
    since = 0;
  };
  const unsubscribe = canvasStore.subscribe((state, before) => {
    const now = state.view;
    const then = before.view;
    if (now.scrollX === then.scrollX && now.scrollY === then.scrollY && now.zoom === then.zoom) return;
    const at = performance.now();
    if (since === 0 || at - last > REST_MS) since = at;
    last = at;
    if (at - since >= MOVE_MIN_MS && !root.hasAttribute(MOVING_ATTRIBUTE)) root.setAttribute(MOVING_ATTRIBUTE, "");
    clearTimeout(rest);
    rest = setTimeout(settle, REST_MS);
  });
  return () => {
    unsubscribe();
    clearTimeout(rest);
    settle();
  };
}
