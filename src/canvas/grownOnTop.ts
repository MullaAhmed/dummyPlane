import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { nodesStore, terminalOf } from "@/store/nodes";

/**
 * A chat card grown for a question lies over its neighbours (@/nodes/terminal/askRoom), whatever the order of the scene,
 * where it may come before those it covers. So the order is asked here: by our searches (`drawnOrder`), by what keeps the
 * pointer from the nodes under another (./topmost.ts), and by Excalidraw's hit test, which asks `dpTopHit`
 * (scripts/excalidraw-top-hit.mjs).
 */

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

/** Excalidraw's hit test asks `topHit`, for the canvas's life. Returns what stops it. */
export function installGrownOnTop(): () => void {
  const hook = globalThis as { dpTopHit?: typeof topHit };
  hook.dpTopHit = topHit;
  return () => {
    if (hook.dpTopHit === topHit) delete hook.dpTopHit;
  };
}
