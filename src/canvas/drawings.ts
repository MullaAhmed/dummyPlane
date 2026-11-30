import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { boundsOf } from "@/agents/groupLayout";
import { boxOf } from "@/agents/arrangeDrawings";
import { isWire } from "@/agents/wires";
import { isDrawn } from "./drawnSelection";
import type { Rect } from "./groups";

/**
 * An agent's drawing (the draw tool, src/mcp/drawTools.ts): plain Excalidraw elements, the user's to move and edit,
 * that all carry the drawing's mark in `customData.dummyplane` and share one Excalidraw group whose id is the
 * drawing's own. No frame: on this canvas a frame is a group of agents (./groups.ts).
 *
 * An element is a member while it carries the mark and still stands in that group. A copy the user made (Excalidraw's
 * duplicate, a paste, the selection panel's, ./drawnSelection.ts) keeps the mark but gets group ids of its own: it is
 * the user's, never erased or redrawn with the agent's. So is what the user took out of the group. A label the user
 * typed in one of its shapes has no mark: it is the shape's label, read as such and erased with it, as Excalidraw does.
 */

/** What a drawing's element carries in `customData.dummyplane`. */
export interface DrawingMark {
  kind: "drawing";
  /** The drawing's id, which is its Excalidraw group's too. */
  drawing: string;
  /** The node (an agent's terminal, a Fleet) that drew it. */
  drawnBy: string;
  title?: string;
  /** The id the agent gave this element in its call, which read_drawings gives back. */
  ref?: string;
  /** The text above the drawing that shows its title. */
  role?: "title";
}

/** `element`'s drawing mark as stored, whether or not it is still a member. */
export function drawingMarkOf(element: ExcalidrawElement): DrawingMark | null {
  const data = element.customData?.dummyplane as Partial<DrawingMark> | undefined;
  if (data?.kind !== "drawing" || typeof data.drawing !== "string" || typeof data.drawnBy !== "string") return null;
  return data as DrawingMark;
}

/** The drawing `element` belongs to: its mark's, while it stands in the drawing's group; null for anything else. */
export function drawingIdOf(element: ExcalidrawElement): string | null {
  const mark = drawingMarkOf(element);
  return mark && element.groupIds.includes(mark.drawing) ? mark.drawing : null;
}

/** What read_drawings, the eraser and placement take for a drawing: live drawn elements, wires left out. */
export function isSketch(element: ExcalidrawElement): boolean {
  return isDrawn(element) && !isWire(element);
}

/** The live members of each agent drawing in `elements`, in scene order, by drawing id. */
export function agentDrawings(elements: readonly ExcalidrawElement[]): Map<string, ExcalidrawElement[]> {
  const drawings = new Map<string, ExcalidrawElement[]>();
  for (const element of elements) {
    if (!isSketch(element)) continue;
    const id = drawingIdOf(element);
    if (id) drawings.set(id, [...(drawings.get(id) ?? []), element]);
  }
  return drawings;
}

/** The live members of drawing `id`; empty when it has none. */
export function drawingMembers(elements: readonly ExcalidrawElement[], id: string): ExcalidrawElement[] {
  return elements.filter((element) => isSketch(element) && drawingIdOf(element) === id);
}

/** The drawing's mark as its members say it: the first one's, its title from the first that has one. */
export function drawingAbout(members: readonly ExcalidrawElement[]): { drawnBy: string; title: string } | null {
  const marks = members.map(drawingMarkOf).filter((mark): mark is DrawingMark => mark !== null);
  if (marks.length === 0) return null;
  return { drawnBy: marks[0].drawnBy, title: marks.find((mark) => mark.title)?.title ?? "" };
}

/** The room `elements` take on the scene, arrows' points and turned shapes included. */
export function boxOfElements(elements: readonly ExcalidrawElement[]): Rect {
  return boundsOf(elements.map(boxOf));
}
