import { underGrown } from "@/canvas/grownOnTop";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { nodeKindOf, type NodeKind } from "@/canvas/nodeElement";
import { boxOf } from "./arrangeDrawings";
import type { Point } from "./terminals";
import { isWire } from "./wires";

/**
 * What an agent's "+ Link" designates besides agents, Fleets and boards (./LinkMode.tsx, ./itemLinks.ts): another
 * node that goes with it (an output, a file, a git node, a quick note), else a drawing under the pointer. Nodes first:
 * a terminal over a shape is the terminal. Searched from the end of the scene: later elements are drawn above.
 */

/** The nodes, besides a board, an agent's "+ Link" takes to go with it. */
export const LINKABLE_NODES: readonly NodeKind[] = ["output", "file", "git", "note"];

const inside = (box: { x: number; y: number; width: number; height: number }, point: Point) =>
  point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height;

/** The topmost live node of `LINKABLE_NODES` under `point`; a locked one (a folded group hides it) is none. */
export function linkableNodeAt(elements: readonly ExcalidrawElement[], point: Point): string | null {
  if (underGrown(elements, point)) return null;
  for (let i = elements.length - 1; i >= 0; i--) {
    const e = elements[i];
    const kind = nodeKindOf(e);
    if (e.isDeleted || e.locked || !kind || !LINKABLE_NODES.includes(kind)) continue;
    if (inside(e, point)) return e.id;
  }
  return null;
}

/**
 * The topmost drawing element under `point` (a text, a shape, an arrow drawn by hand, a freehand stroke, an image):
 * no node, frame or wire, and none locked (pinned by the user, or hidden by a folded group). By its box, as Excalidraw
 * selects a shape by its inside.
 */
export function drawingAt(elements: readonly ExcalidrawElement[], point: Point): string | null {
  if (underGrown(elements, point)) return null;
  for (let i = elements.length - 1; i >= 0; i--) {
    const e = elements[i];
    if (e.isDeleted || e.locked || nodeKindOf(e) !== null || e.type === "frame" || e.type === "magicframe" || isWire(e)) continue;
    if (inside(boxOf(e), point)) return e.id;
  }
  return null;
}
