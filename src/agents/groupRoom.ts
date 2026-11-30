import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { nodesStore } from "@/store/nodes";
import { outsideGroup, roomForGroups } from "./arrange";
import { anchorsOf } from "./attachments";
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
export function withRoomForGroups(before: readonly ExcalidrawElement[], after: readonly ExcalidrawElement[]): ExcalidrawElement[] {
  // The room a frame makes reads no tabs: minimized or not, a block moves whole.
  const room = roomForGroups(before, { elements: after, parentOf: spawnerOf, isMinimized: () => false, attachedTo: anchorsOf(after) });
  return room ? [...rerouteWires(room.elements, room.movedNodeIds)] : [...after];
}
