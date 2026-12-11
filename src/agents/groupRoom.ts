import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { nodesStore } from "@/store/nodes";
import { outsideGroup, roomForGroups } from "./arrange";
import { anchorsOf } from "./attachments";
import { framesToHold, topLeftOnly, withFrameRects } from "./frameFit";
import { coveredTakenIn } from "./groupGather";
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
 * are never left under the frame, as after the group's Arrange.
 */
export function withRoomForGroups(before: readonly ExcalidrawElement[], after: readonly ExcalidrawElement[], back = false): ExcalidrawElement[] {
  // What a grown frame reached of its own (a sub-agent of one of its agents, an output or a board of theirs) comes into
  // it: nothing would move it out of its way, and it would stand under the frame as no member (./groupGather.ts).
  const gathered = coveredTakenIn(before, after, spawnerOf, anchorsOf(after)) ?? after;
  // The room a frame makes reads no tabs: minimized or not, a block moves whole.
  const room = roomForGroups(before, { elements: gathered, parentOf: spawnerOf, isMinimized: () => false, attachedTo: anchorsOf(gathered) }, back);
  return room ? [...rerouteWires(room.elements, room.movedNodeIds)] : [...gathered];
}

/**
 * `elements` with each group frame grown to hold its members (./frameFit.ts: a member dragged across an edge, one that
 * grew, one placed above or left of it), and what a grown frame now covers moved out of its way, whole: up or left for
 * what it grew into up there or left (`back`), right or down for the rest. Null when every frame holds its members.
 */
export function withFramesHolding(elements: readonly ExcalidrawElement[]): ExcalidrawElement[] | null {
  const rects = framesToHold(elements);
  if (rects.size === 0) return null;
  let next: ExcalidrawElement[] = [...elements];
  const upLeft = topLeftOnly(next, rects);
  if (upLeft.size > 0) next = withRoomForGroups(next, withFrameRects(next, upLeft), true);
  return withRoomForGroups(next, withFrameRects(next, rects));
}
