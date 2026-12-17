import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { groupInfoOf, type Rect } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { frameFitting } from "./familyLayout";
import { withRoomForGroups } from "./groupRoom";
import { besideAgent, besideAgentWhole, withAgentAndItem, type LinkGroupOptions, type LinkOutcome } from "./linkGroup";
import { placeBeside, withRoomForDrawings } from "./placeBeside";
import { changed } from "./spawnLayout";
import { rerouteWires } from "./wires";
import { withWorkGathered, workAround } from "./workGather";

/**
 * What an agent makes on the canvas (an output it shows, a drawing it draws) goes in its group with it, as anything
 * linked to an agent does (the user's rule of 2026-12-11, ./linkGroup.ts): placed beside it, under what it made before,
 * in a column right of it in the order it came (./placeBeside.ts), clear of every other agent and their things; into
 * its group's frame, the frame grown to hold it and what that covers moved out of its way. An agent in no group gets
 * one around it and its work, made where they stand (or around the agent, the work placed in beside it), and the
 * outputs and drawings it made before, loose on the canvas, come in with it, all in one straight column beside it
 * (./workGather.ts, as the user's Arrange gathers them). Before
 * (2026-12-17, Wanda's RAM plan): an output went above the terminal and four drawings across the canvas, one beside
 * another agent, in no group.
 *
 * The same rules hold as for a link: a mission's Manager, a Fleet, an agent in a frame drawn by hand or one whose spawn
 * tree a group would split keep their work beside them, in no new group; the work of an agent in a group joins it.
 */

/** The group `agentId` stands in, if any. */
function groupIdOf(elements: readonly ExcalidrawElement[], agentId: string): string | null {
  const agent = elements.find((e) => e.id === agentId && !e.isDeleted);
  const frame = agent?.frameId ? elements.find((e) => e.id === agent.frameId && !e.isDeleted) : undefined;
  return frame && groupInfoOf(frame) ? frame.id : null;
}

/**
 * `grouped`, and when it made the agent a new group, what the agent made before lined up in it (./workGather.ts): the
 * drawings still loose on the canvas, and whatever the new frame covered where it stood, in one column with what it just
 * made, what the frame then covers moved out of its way. Before (2026-12-18), a drawing the frame happened to cover stayed
 * where it was, out of the column.
 */
function withEarlierWork(
  before: readonly ExcalidrawElement[],
  grouped: { elements: readonly ExcalidrawElement[]; outcome: LinkOutcome },
  agentId: string,
  options: WorkOptions,
  avoid: readonly Rect[] = [],
): readonly ExcalidrawElement[] {
  const made = grouped.outcome.kind === "grouped" && groupIdOf(before, agentId) === null ? grouped.outcome.groupId : null;
  // What it just made stands beside it already: alone, nothing is to line up.
  if (!made || workAround(grouped.elements, agentId, made, options.isMissionBoard).length < 2) return grouped.elements;
  const gathered = withWorkGathered(grouped.elements, [agentId], options, avoid);
  const was = grouped.elements.find((e) => e.id === made);
  if (!gathered || !was) return grouped.elements;
  const fitted = frameFitting(was, gathered.elements);
  const framed = fitted ? gathered.elements.map((e) => (e.id === made ? changed(e, fitted) : e)) : gathered.elements;
  return withRoomForDrawings(withRoomForGroups(grouped.elements, rerouteWires(framed, new Set([...gathered.moved, made]))), was);
}

/** What the group rules ask besides a link's (./linkGroup.ts): whether a board is a Fleet's mission's, never taken from it. */
export type WorkOptions = LinkGroupOptions & { isMissionBoard?: (boardId: string) => boolean };

/**
 * `elements` with `element` (not among them), a node `sourceId` made beside itself (an output it shows, a board it
 * opens), placed beside it (`placeBeside`, which puts it in the source's group, under its earlier work), and a terminal
 * in no group made one with it (see above).
 */
export function withItemPlaced(
  elements: readonly ExcalidrawElement[],
  element: ExcalidrawElement,
  sourceId: string,
  options: WorkOptions,
  avoid: readonly Rect[] = [],
): readonly ExcalidrawElement[] {
  const placed = placeBeside(elements, element, sourceId, avoid);
  if (!isLooseAgent(placed, sourceId)) return placed;
  // As a link groups an item (`withItemLinkGroup`), placed again clear of `avoid` when the group is made around the agent alone.
  const place = (current: readonly ExcalidrawElement[]) => {
    const now = current.find((e) => e.id === element.id);
    return now ? besideAgent(current, now, sourceId, avoid) : current;
  };
  const mission = nodeKindOf(element) === "kanban" && options.isMissionBoard?.(element.id);
  const grouped = withAgentAndItem(placed, sourceId, [element.id], options, place, mission ? { reason: "missionBoard", board: element.id } : undefined, avoid);
  return withEarlierWork(placed, grouped, sourceId, options, avoid);
}


/**
 * `elements` with `drawing` (its elements, not among them, in its own coordinates), a drawing `sourceId` draws (draw),
 * placed whole beside it under what it made before, into its group, and a terminal in no group made one with it (see
 * above). Null when the source is not on the scene.
 */
export function withDrawingPlaced(
  elements: readonly ExcalidrawElement[],
  drawing: readonly ExcalidrawElement[],
  sourceId: string,
  options: LinkGroupOptions,
  avoid: readonly Rect[] = [],
): readonly ExcalidrawElement[] | null {
  if (!elements.some((e) => e.id === sourceId && !e.isDeleted) || drawing.length === 0) return null;
  const ids = new Set(drawing.map((e) => e.id));
  const placed = besideAgentWhole([...elements, ...drawing], ids, sourceId, avoid);
  if (!isLooseAgent(placed, sourceId)) return placed;
  // As a link groups a drawing (`withDrawingLinkGroup`), placed again clear of `avoid` when the group is made around the agent alone.
  const grouped = withAgentAndItem(placed, sourceId, [...ids], options, (current) => besideAgentWhole(current, ids, sourceId, avoid), undefined, avoid);
  return withEarlierWork(placed, grouped, sourceId, options, avoid);
}

/** Whether `id` is a terminal in no group: its work may make it one. */
function isLooseAgent(elements: readonly ExcalidrawElement[], id: string): boolean {
  const agent = elements.find((e) => e.id === id && !e.isDeleted);
  return agent !== undefined && nodeKindOf(agent) === "terminal" && groupIdOf(elements, id) === null && agent.frameId === null;
}
