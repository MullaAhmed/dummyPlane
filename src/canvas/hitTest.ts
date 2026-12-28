import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { lockedByEraser } from "./eraserLock";
import { drawnOrder } from "./grownOnTop";
import { NODE_KINDS, nodeKindOf, type NodeKind } from "./nodeElement";

/**
 * The topmost live node containing the scene point, if it is one of `kinds`, else null: a node hides those under it, whatever its kind. Later
 * elements are drawn above earlier ones, so the array is searched from the end.
 * A chat card grown for a question is over them all (./grownOnTop.ts). Rotation is ignored: nodes are never rotated in practice.
 */
function findNodeAt(elements: readonly ExcalidrawElement[], x: number, y: number, kinds: readonly NodeKind[]): ExcalidrawElement | null {
  const drawn = drawnOrder(elements);
  for (let i = drawn.length - 1; i >= 0; i--) {
    const element = drawn[i];
    // A locked node is one a folded group keeps hidden; the eraser's lock (eraserGuard) only keeps it from being erased.
    if (element.isDeleted || (element.locked && !lockedByEraser(element))) continue;
    const kind = nodeKindOf(element);
    if (!kind) continue;
    const inside = x >= element.x && x <= element.x + element.width && y >= element.y && y <= element.y + element.height;
    if (inside) return kinds.includes(kind) ? element : null;
  }
  return null;
}

/** Topmost live terminal node containing the scene point, or null. */
export function findTerminalAt(elements: readonly ExcalidrawElement[], x: number, y: number): ExcalidrawElement | null {
  return findNodeAt(elements, x, y, ["terminal"]);
}

/** Topmost live node of any kind containing the scene point, or null: what a Ctrl+click adds to the selection. */
export function findAnyNodeAt(elements: readonly ExcalidrawElement[], x: number, y: number): ExcalidrawElement | null {
  return findNodeAt(elements, x, y, NODE_KINDS);
}

/** Topmost live terminal or Fleet (kind "fleet") node containing the scene point, or null: what a click or a double-click selects. */
export function findTerminalOrFleetAt(elements: readonly ExcalidrawElement[], x: number, y: number): ExcalidrawElement | null {
  return findNodeAt(elements, x, y, ["terminal", "fleet"]);
}
