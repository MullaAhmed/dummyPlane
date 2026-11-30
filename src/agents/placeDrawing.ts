import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { containerOf, boxOf } from "@/agents/arrangeDrawings";
import { boundsOf, freeSpotClear, NODE_GAP } from "@/agents/groupLayout";
import { drawingIdOf, isSketch } from "@/canvas/drawings";
import type { Rect } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";

/** The drawings nearest the spot are the obstacles past this many: `freeSpot` weighs every pair of edges. */
const MAX_DRAWN_OBSTACLES = 150;

/**
 * Where a new drawing of `size` goes (draw, src/mcp/drawTools.ts): right of its source `sourceId` (an agent's
 * terminal, a Fleet), right of the source's group frame when it stands in one, its top level with the source's, then
 * moved to the nearest spot clear of every node, every frame and every drawing already there (an agent's, one box
 * each; the user's, one box per Excalidraw group or element), and of `avoid` (an occupied lane, agents/laneCover.ts).
 * Never in a frame: a drawing is the user's material, no group's member (unlike an output, ./placeBeside.ts).
 * Null when the source is not on the scene.
 */
export function drawingSpot(
  elements: readonly ExcalidrawElement[],
  size: { width: number; height: number },
  sourceId: string,
  avoid: readonly Rect[] = [],
): { x: number; y: number } | null {
  const source = elements.find((e) => e.id === sourceId && !e.isDeleted);
  if (!source) return null;
  const frame = source.frameId ? elements.find((e) => e.id === source.frameId && !e.isDeleted && e.type === "frame") : undefined;
  const beside = { x: (frame ?? source).x + (frame ?? source).width + NODE_GAP, y: source.y, width: size.width, height: size.height };
  const blocks = elements.filter((e) => !e.isDeleted && (nodeKindOf(e) !== null || e.type === "frame")).map(({ x, y, width, height }) => ({ x, y, width, height }));
  return freeSpotClear(beside, [...blocks, ...drawnObstacles(elements, beside)], avoid);
}

/** One box per drawing on the scene (outside frames or in), the nearest to `spot` first, labels inside their shapes. */
function drawnObstacles(elements: readonly ExcalidrawElement[], spot: Rect): Rect[] {
  const pieces = new Map<string, Rect[]>();
  for (const e of elements) {
    if (!isSketch(e) || containerOf(e)) continue;
    // An agent's drawing, else the user's Excalidraw group (outermost), else the element alone.
    const key = drawingIdOf(e) ?? e.groupIds[e.groupIds.length - 1] ?? e.id;
    pieces.set(key, [...(pieces.get(key) ?? []), boxOf(e)]);
  }
  const middle = (r: Rect) => [r.x + r.width / 2, r.y + r.height / 2];
  const [sx, sy] = middle(spot);
  return [...pieces.values()]
    .map((boxes) => boundsOf(boxes))
    .map((box) => ({ box, distance: Math.hypot(middle(box)[0] - sx, middle(box)[1] - sy) }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, MAX_DRAWN_OBSTACLES)
    .map(({ box }) => box);
}
