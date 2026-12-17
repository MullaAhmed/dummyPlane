import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { drawingMarkOf } from "@/canvas/drawings";
import { insertIntoFrame } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { isManagerNode, nodesStore, terminalOf } from "@/store/nodes";
import { anchorsOf } from "./attachments";
import { familiesOf, familyAt, layoutFamily } from "./familyLayout";
import { GROUP_GAP } from "./groupLayout";
import { makingRoomFor, withRoomForGroups } from "./groupRoom";
import type { ParentOf } from "./spawnLayout";
import { wiresAtRest } from "./wireRest";
import { faceWires } from "./wires";

/**
 * The families of a scene (./familyLayout.ts), read with what the nodes keep: who spawned whom, which is a Manager. For a
 * scene on screen or stored alike: elements in, elements out, written by whoever asks.
 */

/** Who spawned a terminal, as its node keeps it. */
const spawnerOf = (nodeId: string): string | null => terminalOf(nodesStore.getState().nodes[nodeId])?.spawnedBy ?? null;

/** Whether `nodeId` is of a family whose group is laid out as one. */
export function inFamilyGroup(elements: readonly ExcalidrawElement[], nodeId: string): boolean {
  return familyAt(elements, spawnerOf, nodeId, isManagerNode) !== null;
}

/** The agent whose board, output or drawing `id` is (a drawing's shape names its drawing's), in the group of its family; null for anything else. */
export function agentOfWork(elements: readonly ExcalidrawElement[], id: string): string | null {
  const item = elements.find((e) => e.id === id && !e.isDeleted);
  if (!item || !item.frameId || nodeKindOf(item) === "terminal") return null;
  const agentId = nodeKindOf(item) !== null ? anchorsOf(elements)(item)?.anchor : drawingMarkOf(item)?.drawnBy;
  const agent = elements.find((e) => e.id === agentId && !e.isDeleted);
  return agent && agent.frameId === item.frameId && inFamilyGroup(elements, agent.id) ? agent.id : null;
}

/**
 * `elements`, where the board or output `id` just took another size, with the family of the agent that made it laid out
 * again around it, the group's frame with it; null when it is in no family's group.
 */
export function withWorkResized(elements: readonly ExcalidrawElement[], id: string): readonly ExcalidrawElement[] | null {
  const agent = agentOfWork(elements, id);
  return agent ? (withFamilyLaidOut(elements, agent) ?? elements) : null;
}

/** `elements` with the family of `nodeId` laid out in its group, its frame fitted; null when it is of none, or nothing changes. */
export function familyLaidOut(elements: readonly ExcalidrawElement[], nodeId: string): ExcalidrawElement[] | null {
  const family = familyAt(elements, spawnerOf, nodeId, isManagerNode);
  return family ? layoutFamily(elements, spawnerOf, nodeId, isManagerNode, makingRoomFor(elements, family.frame.id)) : null;
}

/** `familyLaidOut`, and what the frame now covers moved out of its way (./groupRoom.ts). */
export function withFamilyLaidOut(elements: readonly ExcalidrawElement[], nodeId: string): readonly ExcalidrawElement[] | null {
  const laid = familyLaidOut(elements, nodeId);
  return laid ? withRoomForGroups(elements, laid) : null;
}

/**
 * `elements` with `child`, a sub-agent `parentId` just opened (its node says so), in the group `groupId` at its place in
 * the family's column, what the frame then covers moved out of its way; `wired` joins it to its parent and to its card's
 * board before the family is laid out. Null when the group is not laid out as a family with it: the caller gives it a
 * cell of the group's grid.
 */
export function withChildInFamily(
  elements: readonly ExcalidrawElement[],
  child: ExcalidrawElement,
  parentId: string,
  groupId: string,
  wired: (elements: readonly ExcalidrawElement[]) => readonly ExcalidrawElement[],
): readonly ExcalidrawElement[] | null {
  const parent = elements.find((e) => e.id === parentId && !e.isDeleted);
  const frame = elements.find((e) => e.id === groupId && !e.isDeleted);
  if (!parent || !frame) return null;
  const beside = { ...child, x: parent.x + parent.width + GROUP_GAP, y: parent.y, frameId: groupId } as ExcalidrawElement;
  const joined = insertIntoFrame(elements, beside, frame);
  if (!inFamilyGroup(joined, child.id)) return null;
  const scene = wired(joined);
  const laid = familyLaidOut(scene, child.id) ?? scene;
  return withWiresSettled(withRoomForGroups(elements, laid));
}

/** `withWiresAtRest`, and each wire drawn as the scene's layout says from there (one that is not drawn gives its place to the others): for a scene no canvas is watching. */
export function withWiresSettled(elements: readonly ExcalidrawElement[]): readonly ExcalidrawElement[] {
  const rested = withWiresAtRest(elements);
  return rested === elements ? elements : faceWires(rested);
}

/** `elements` with the wires that repeat another line not drawn, and every other one drawn (./wireRest.ts). The scene itself when that is so. */
export function withWiresAtRest<T extends ExcalidrawElement>(elements: readonly T[], parentOf: ParentOf = spawnerOf): readonly T[] {
  return wiresAtRest(elements, parentOf, isManagerNode);
}

/** More than the families of a group ever took to settle (12, on random scenes with two in one). */
const MAX_PASSES = 20;

/**
 * Every family of `elements` laid out, and their wires at rest: for a scene read from the database, its nodes known. A
 * group saved before families were laid out so comes out right when its canvas is opened, without waiting for one of its
 * agents to open, report or close. The scene itself when all is so already.
 */
export function familiesSettled(elements: readonly ExcalidrawElement[]): readonly ExcalidrawElement[] {
  let next = elements;
  // Two families in one group go around each other: the one laid out first may have to go around the other where that one now stands.
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const before = next;
    for (const { rootId } of familiesOf(next, spawnerOf, isManagerNode)) next = withFamilyLaidOut(next, rootId) ?? next;
    if (next === before) break;
  }
  return withWiresSettled(next);
}
