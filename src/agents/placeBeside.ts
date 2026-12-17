import { newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { boxOf, containerOf } from "@/agents/arrangeDrawings";
import { anchorsOf } from "@/agents/attachments";
import { boundsOf, frameAround, freeSpot, freeSpotClear, NODE_GAP, overlap, ROW_GAP } from "@/agents/groupLayout";
import { familyLaidOut } from "@/agents/families";
import { makingRoomFor, withRoomForGroups } from "@/agents/groupRoom";
import { rerouteWires } from "@/agents/wires";
import { agentDrawings, boxOfElements, drawingIdOf, drawingMarkOf, isSketch } from "@/canvas/drawings";
import { groupInfoOf, insertIntoFrame, type Rect } from "@/canvas/groups";
import { nestLinkOf } from "@/canvas/nests";
import { nodeKindOf } from "@/canvas/nodeElement";

/**
 * `elements` with `element` (not among them), an item an agent or a Fleet made beside itself, `sourceId`: an output it
 * showed (show_output, src/nodes/output), a board it opened (open_board, src/mcp/boardTools.ts), a drawing it drew
 * (draw, as one box: ./linkGroup.ts `besideAgentWhole`). Right of the source, NODE_GAP apart, its top level with the
 * source's, under what the source made before it that stands there (`underOwnWork`: its quick note, outputs, boards
 * and drawings, a frieze and air apart), so what an agent makes reads as a column beside it in the order it came; then moved to the
 * nearest spot clear of every node. Before (2026-12-17), each went to the free spot nearest the source's right side,
 * right of the last one or under it, whichever was nearer, and four drawings and an output ended up around the canvas.
 *
 * - The source in a group (a terminal member, or a Fleet dragged into one): the item goes into that group too, a
 *   child of its frame (its `frameId`), and the frame grows to hold it with the grid's padding (`frameAround`), as it
 *   does for a new agent. An agent's item belongs to its group: Arrange lays it out beside its agent in the grid, a
 *   drag of the group takes it along, and "Remove from group" takes it out with its agent. The frame's other members
 *   are obstacles; the frame itself is not, nor what stands outside it: what the grown frame covers moves out of its
 *   way, right or down (./groupRoom.ts), an agent's drawing too (`withRoomForDrawings`). In the group of an agent and its
 *   sub-agents, the family's layout then puts it under the agent that opened some, in the column beside one that opened
 *   none (./familyLayout.ts), and lays the group out around it.
 * - Elsewhere, as before: clear of every group frame too, in none. A frame drawn by hand is no group: never joined.
 *
 * Its wires to the frame (a Fleet's) are routed again when the frame grows. Unplaced, `element` is appended as it is
 * when the source is not on the scene. It keeps clear of `avoid` too (an occupied lane, agents/laneCover.ts).
 */
export function placeBeside(
  elements: readonly ExcalidrawElement[],
  element: ExcalidrawElement,
  sourceId: string,
  avoid: readonly Rect[] = [],
): readonly ExcalidrawElement[] {
  const source = elements.find((e) => e.id === sourceId && !e.isDeleted);
  if (!source) return [...elements, element];
  const frame = source.frameId ? elements.find((e) => e.id === source.frameId && !e.isDeleted && groupInfoOf(e) !== null) : undefined;
  const beside = underOwnWork(
    { x: source.x + source.width + NODE_GAP, y: source.y, width: element.width, height: element.height },
    ownWorkOf(elements, sourceId, element.id),
  );
  // In a group, only its own block is in the way (its members, their items and quick notes): the rest makes room for the frame once it has grown.
  const makingRoom = frame ? makingRoomFor(elements, frame.id) : new Set<string>();
  // Nor the nest around its group (src/canvas/nests.ts), which fits it as it grows.
  const ownNest = nestLinkOf(frame);
  const obstacles = elements
    .filter((e) => !e.isDeleted && e.id !== element.id && e.id !== frame?.id && e.id !== ownNest && !makingRoom.has(e.id) && (nodeKindOf(e) !== null || e.type === "frame"))
    .map(({ x, y, width, height }) => ({ x, y, width, height }));
  // The drawings too, one box each: an agent's (draw, src/mcp/drawTools.ts), which stands beside its agent where an
  // output shown after it would land, and the user's sketches (one per Excalidraw group, else per element).
  obstacles.push(...drawnObstacles(elements, beside));
  const spot = freeSpotClear(beside, obstacles, avoid);
  if (!frame) return [...elements, moved(element, spot, null)];
  const grown = boundsOf([frame, frameAround([spot])]);
  const next = insertIntoFrame(elements, moved(element, spot, frame.id), newElementWith(frame, grown));
  // In a family's group, what its layout says: under a parent, its side being its trunk's (./familyLayout.ts).
  const laid = familyLaidOut(next, sourceId) ?? next;
  return withRoomForDrawings(withRoomForGroups(elements, rerouteWires(laid, new Set([frame.id]))), frame);
}

/** The drawings nearest the spot are the obstacles past this many: `freeSpot` weighs every pair of edges. */
const MAX_DRAWN_OBSTACLES = 150;

/** One box per drawing on the scene (outside frames or in), the nearest to `spot` first, labels inside their shapes. */
export function drawnObstacles(elements: readonly ExcalidrawElement[], spot: Rect): Rect[] {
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

/**
 * The boxes of what `sourceId` made that stands on the canvas, but `itemId`: its quick note, the outputs it showed and the
 * boards it opened (its attachments, ./attachments.ts), and its drawings, one box each. A note beside the source's top
 * heads the column: what comes next goes under it.
 */
function ownWorkOf(elements: readonly ExcalidrawElement[], sourceId: string, itemId: string): Rect[] {
  const anchorOf = anchorsOf(elements);
  const items = elements.filter((e) => !e.isDeleted && e.id !== itemId && nodeKindOf(e) !== null && anchorOf(e)?.anchor === sourceId);
  const drawings = [...agentDrawings(elements).values()].filter((members) => drawingMarkOf(members[0])?.drawnBy === sourceId);
  return [...items.map(({ x, y, width, height }) => ({ x, y, width, height })), ...drawings.map(boxOfElements)];
}

/** `spot` moved down under each of `work` it meets on its way, a frieze and air under it (ROW_GAP), as rows of a group are. */
function underOwnWork(spot: Rect, work: readonly Rect[]): Rect {
  let current = spot;
  for (;;) {
    const reach = { x: current.x - NODE_GAP, y: current.y - ROW_GAP, width: current.width + 2 * NODE_GAP, height: current.height + 2 * ROW_GAP };
    const met = work.filter((box) => overlap(reach, box) > 0);
    if (met.length === 0) return current;
    const below = Math.max(...met.map((box) => box.y + box.height)) + ROW_GAP;
    // Never up: a box met above the spot is passed below.
    if (below <= current.y) return current;
    current = { ...current, y: below };
  }
}

/**
 * `elements` with each agent drawing (`@/canvas/drawings`) that the group frame `was` grew over moved whole to the
 * nearest spot clear of every node, frame and other drawing, right or down first: room-making (./groupRoom.ts) moves
 * blocks, and a loose drawing is none, yet the one an agent made beside its group must not end up under it. One the
 * frame already covered, or the user put in a frame, stays where it is.
 */
export function withRoomForDrawings(elements: readonly ExcalidrawElement[], was: ExcalidrawElement): readonly ExcalidrawElement[] {
  const frame = elements.find((e) => e.id === was.id && !e.isDeleted);
  if (!frame) return elements;
  let next = elements;
  for (const [id, members] of agentDrawings(elements)) {
    const box = boxOfElements(members);
    if (members.some((m) => m.frameId !== null) || overlap(box, frame) === 0 || overlap(box, was) > 0) continue;
    const obstacles = [
      ...next.filter((e) => !e.isDeleted && (nodeKindOf(e) !== null || e.type === "frame")).map(({ x, y, width, height }) => ({ x, y, width, height })),
      ...[...agentDrawings(next).entries()].filter(([other]) => other !== id).map(([, others]) => boxOfElements(others)),
    ];
    const spot = freeSpot(box, obstacles);
    const [dx, dy] = [spot.x - box.x, spot.y - box.y];
    // Its labels with it, the ones the user typed in its shapes too.
    const ids = new Set(members.map((m) => m.id));
    next = next.map((e) => (ids.has(e.id) || ids.has(containerOf(e) ?? "") ? newElementWith(e, { x: e.x + dx, y: e.y + dy }) : e));
  }
  return next;
}

/** `element` at `spot`, in frame `frameId`: itself when it already stands so. */
function moved(element: ExcalidrawElement, spot: { x: number; y: number }, frameId: string | null): ExcalidrawElement {
  return element.x === spot.x && element.y === spot.y && element.frameId === frameId ? element : newElementWith(element, { x: spot.x, y: spot.y, frameId });
}
