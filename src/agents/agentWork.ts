import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { agentDrawings } from "@/canvas/drawings";
import { groupInfoOf, type Rect } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { besideAgent, besideAgentWhole, withAgentAndItem, type LinkGroupOptions, type LinkOutcome } from "./linkGroup";
import { placeBeside } from "./placeBeside";
import { wholeDrawings } from "./selectionGroup";

/**
 * What an agent makes on the canvas (an output it shows, a drawing it draws) goes in its group with it, as anything
 * linked to an agent does (the user's rule of 2026-12-11, ./linkGroup.ts): placed beside it, under what it made before,
 * in a column right of it in the order it came (./placeBeside.ts), clear of every other agent and their things; into
 * its group's frame, the frame grown to hold it and what that covers moved out of its way. An agent in no group gets
 * one around it and its work, made where they stand (or around the agent, the work placed in beside it), and the
 * outputs and drawings it made before, loose on the canvas, come in with it, beside it in the column. Before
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
 * After a new group was made for an agent's work: its drawings still loose on the canvas, in the order they came, each
 * moved whole into the group beside it (the column), unless locked (the user pinned it) or in a frame (the user put it
 * there). Its loose outputs came in with the group already (./selectionGroup.ts `withNewGroup`).
 */
function withLooseDrawingsIn(elements: readonly ExcalidrawElement[], agentId: string, groupId: string, avoid: readonly Rect[]): readonly ExcalidrawElement[] {
  let next = elements;
  const live = elements.filter((e) => !e.isDeleted);
  for (const [, members] of agentDrawings(elements)) {
    const mark = members[0].customData?.dummyplane as { drawnBy?: string } | undefined;
    if (mark?.drawnBy !== agentId) continue;
    // Whole: the labels the user typed in its shapes come with it (`wholeDrawings`).
    const ids = wholeDrawings(live, new Set(members.map((m) => m.id)));
    const whole = live.filter((e) => ids.has(e.id));
    if (whole.some((m) => m.locked || m.frameId !== null)) continue;
    next = besideAgentWhole(next, ids, agentId, avoid);
    if (next.find((e) => ids.has(e.id))?.frameId !== groupId) return next;
  }
  return next;
}

/** `grouped` with the agent's loose drawings taken in when the outcome made it a new group (`withLooseDrawingsIn`). */
function withEarlierWork(
  before: readonly ExcalidrawElement[],
  grouped: { elements: readonly ExcalidrawElement[]; outcome: LinkOutcome },
  agentId: string,
  avoid: readonly Rect[] = [],
): readonly ExcalidrawElement[] {
  const made = grouped.outcome.kind === "grouped" && groupIdOf(before, agentId) === null ? grouped.outcome.groupId : null;
  return made ? withLooseDrawingsIn(grouped.elements, agentId, made, avoid) : grouped.elements;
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
  return withEarlierWork(placed, grouped, sourceId, avoid);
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
  return withEarlierWork(placed, grouped, sourceId, avoid);
}

/** Whether `id` is a terminal in no group: its work may make it one. */
function isLooseAgent(elements: readonly ExcalidrawElement[], id: string): boolean {
  const agent = elements.find((e) => e.id === id && !e.isDeleted);
  return agent !== undefined && nodeKindOf(agent) === "terminal" && groupIdOf(elements, id) === null && agent.frameId === null;
}
