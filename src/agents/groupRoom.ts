import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { Rect } from "@/canvas/groups";
import { nodesStore } from "@/store/nodes";
import { groupsApart, outsideGroup, roomForGroups } from "./arrange";
import { anchorsOf } from "./attachments";
import { framesToHold, topLeftOnly, withFrameRects } from "./frameFit";
import { coveredTakenIn } from "./groupGather";
import { overlap } from "./groupLayout";
import { viewOfScene } from "./sceneView";
import { rerouteWires } from "./wires";

/** Who spawned a node, as ./spawnTree.ts `spawnedBy` reads it: the spawn reflow calls this module, which must not call back. */
function spawnerOf(nodeId: string): string | null {
  const record = nodesStore.getState().nodes[nodeId];
  return record?.kind === "terminal" ? (record.payload.spawnedBy ?? null) : null;
}

/**
 * What makes room for the group `frameId`'s frame as it grows rather than stands in its way: the nodes and frames of
 * other blocks (./arrange.ts `outsideGroup`). What the group lays out (its spawn tree, an output) goes around the rest.
 */
export function makingRoomFor(elements: readonly ExcalidrawElement[], frameId: string): ReadonlySet<string> {
  return outsideGroup(frameId, { elements, parentOf: spawnerOf, isMinimized: () => false, attachedTo: anchorsOf(elements) });
}

/**
 * `after`, a change of `before` that grew group frames, with what a grown frame now covers moved out of its way, right
 * or down, whole, and the wires of what moved routed again (./arrange.ts `roomForGroups`): `after` itself when nothing
 * stands in the way. For every write that grows a group: an agent opening in it (a sub-agent, one added to it, a
 * preset's, a copy), its spawn tree laid out again, an output or a board joining it. Unrelated agents and other groups
 * are never left under the frame, as after the group's Arrange. What stands in `view`, the scene box the user is looking
 * at (the canvas on screen's, read from the scene: ./sceneView.ts), stays for a group that grows out of it: that group
 * moves instead, so a caller reads where things stand from the scene returned.
 */
export function withRoomForGroups(before: readonly ExcalidrawElement[], after: readonly ExcalidrawElement[], back = false, view: Rect | null = viewOfScene(after)): ExcalidrawElement[] {
  // What a grown frame reached of its own (a sub-agent of one of its agents, an output or a board of theirs) comes into
  // it: nothing would move it out of its way, and it would stand under the frame as no member (./groupGather.ts).
  const gathered = coveredTakenIn(before, after, spawnerOf, anchorsOf(after)) ?? after;
  // The room a frame makes reads no tabs: minimized or not, a block moves whole.
  const room = roomForGroups(before, { elements: gathered, parentOf: spawnerOf, isMinimized: () => false, attachedTo: anchorsOf(gathered), view }, back);
  return room ? [...rerouteWires(room.elements, room.movedNodeIds)] : [...gathered];
}

/**
 * `elements` with each group frame grown to hold its members (./frameFit.ts: a member dragged across an edge, one that
 * grew, one placed above or left of it), and what a grown frame now covers moved out of its way, whole: up or left for
 * what it grew into up there or left (`back`), right or down for the rest. What stands in `view` stays, as for any
 * growth (`withRoomForGroups`). Null when every frame holds its members.
 */
export function withFramesHolding(elements: readonly ExcalidrawElement[], view: Rect | null = viewOfScene(elements)): ExcalidrawElement[] | null {
  const rects = framesToHold(elements);
  if (rects.size === 0) return null;
  const upLeft = topLeftOnly(elements, rects);
  if (upLeft.size === 0) return withRoomForGroups(elements, withFrameRects(elements, rects), false, view);
  const next = withRoomForGroups(elements, withFrameRects(elements, upLeft), true, view);
  // Read again from where the first step left the frames: one that grew out of view may have moved itself.
  return withRoomForGroups(next, withFrameRects(next, framesToHold(next)), false, view);
}

const differs = (a: Rect, b: Rect) => Math.abs(a.x - b.x) > 0.5 || Math.abs(a.y - b.y) > 0.5 || Math.abs(a.width - b.width) > 0.5 || Math.abs(a.height - b.height) > 0.5;

/**
 * `after`, a change of `before`, with no two group frames on each other (./arrange.ts `groupsApart`): of two that
 * overlap, the block that moves out of the other's way is, first, the one out of `view` (the scene box the user is
 * looking at; null for a canvas not shown: none is in view), then the one the change did not move or resize (the group
 * the user dragged, or resized, or that a write grew, stays where it was put), then the later in reading order. Its
 * wires are routed again. Room is made as a frame grows (`withRoomForGroups`), but an overlap that nothing grew into
 * was left there: a group dragged onto another, a frame resized over one by hand, a scene loaded so. Null when no two
 * group frames overlap.
 */
export function withGroupsApart(before: readonly ExcalidrawElement[], after: readonly ExcalidrawElement[], view: Rect | null): ExcalidrawElement[] | null {
  const was = new Map(before.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const acted = new Set(after.filter((e) => !e.isDeleted && (!was.has(e.id) || differs(was.get(e.id)!, e))).map((e) => e.id));
  const holds = (ids: ReadonlySet<string>, boxes: readonly Rect[]) => (view !== null && boxes.some((box) => overlap(box, view) > 0) ? 2 : 0) + ([...ids].some((id) => acted.has(id)) ? 1 : 0);
  const apart = groupsApart({ elements: after, parentOf: spawnerOf, isMinimized: () => false, attachedTo: anchorsOf(after) }, holds);
  return apart ? [...rerouteWires(apart.elements, apart.movedNodeIds)] : null;
}
