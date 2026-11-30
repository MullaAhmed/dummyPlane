import { newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { containerOf } from "@/agents/arrangeDrawings";
import { boundsOf, frameAround, freeSpot, freeSpotClear, NODE_GAP, overlap } from "@/agents/groupLayout";
import { makingRoomFor, withRoomForGroups } from "@/agents/groupRoom";
import { rerouteWires } from "@/agents/wires";
import { agentDrawings, boxOfElements } from "@/canvas/drawings";
import { groupInfoOf, insertIntoFrame, type Rect } from "@/canvas/groups";
import { nestLinkOf } from "@/canvas/nests";
import { nodeKindOf } from "@/canvas/nodeElement";

/**
 * `elements` with `element` (not among them), an item an agent or a Fleet made beside itself, `sourceId`: an output it
 * showed (show_output, src/nodes/output) or a board it opened (open_board, src/mcp/boardTools.ts). Right of the source,
 * NODE_GAP apart, its top level with the source's, then moved to the nearest spot clear of every node.
 *
 * - The source in a group (a terminal member, or a Fleet dragged into one): the item goes into that group too, a
 *   child of its frame (its `frameId`), and the frame grows to hold it with the grid's padding (`frameAround`), as it
 *   does for a new agent. An agent's item belongs to its group: Arrange lays it out beside its agent in the grid, a
 *   drag of the group takes it along, and "Remove from group" takes it out with its agent. The frame's other members
 *   are obstacles; the frame itself is not, nor what stands outside it: what the grown frame covers moves out of its
 *   way, right or down (./groupRoom.ts), an agent's drawing too (`withRoomForDrawings`).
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
  const beside = { x: source.x + source.width + NODE_GAP, y: source.y, width: element.width, height: element.height };
  // In a group, only its own block is in the way (its members, their items and quick notes): the rest makes room for the frame once it has grown.
  const makingRoom = frame ? makingRoomFor(elements, frame.id) : new Set<string>();
  // Nor the nest around its group (src/canvas/nests.ts), which fits it as it grows.
  const ownNest = nestLinkOf(frame);
  const obstacles = elements
    .filter((e) => !e.isDeleted && e.id !== element.id && e.id !== frame?.id && e.id !== ownNest && !makingRoom.has(e.id) && (nodeKindOf(e) !== null || e.type === "frame"))
    .map(({ x, y, width, height }) => ({ x, y, width, height }));
  // An agent's drawing too (draw, src/mcp/drawTools.ts), one box each: it stands beside its agent, where an output
  // shown after it would land.
  obstacles.push(...[...agentDrawings(elements).values()].map(boxOfElements));
  const spot = freeSpotClear(beside, obstacles, avoid);
  if (!frame) return [...elements, moved(element, spot, null)];
  const grown = boundsOf([frame, frameAround([spot])]);
  const next = insertIntoFrame(elements, moved(element, spot, frame.id), newElementWith(frame, grown));
  return withRoomForDrawings(withRoomForGroups(elements, rerouteWires(next, new Set([frame.id]))), frame);
}

/**
 * `elements` with each agent drawing (`@/canvas/drawings`) that the group frame `was` grew over moved whole to the
 * nearest spot clear of every node, frame and other drawing, right or down first: room-making (./groupRoom.ts) moves
 * blocks, and a loose drawing is none, yet the one an agent made beside its group must not end up under it. One the
 * frame already covered, or the user put in a frame, stays where it is.
 */
function withRoomForDrawings(elements: readonly ExcalidrawElement[], was: ExcalidrawElement): readonly ExcalidrawElement[] {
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
