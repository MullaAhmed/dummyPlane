import { newElementWith } from "@excalidraw/excalidraw";
import { oneLine } from "@/lib/oneLine";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { groupInfoOf, type Rect } from "@/canvas/groups";
import { boxOfElements } from "@/canvas/drawings";
import { nodeKindOf, type NodeKind } from "@/canvas/nodeElement";
import { placeBeside } from "./placeBeside";
import { anchorsOf, isGroupItem, isKeptOut, withoutKeptOut } from "./attachments";
import { withFamilyLaidOut } from "./families";
import { overlap } from "./groupLayout";
import { groupingOf, wholeDrawings, withNewGroup } from "./selectionGroup";
import { spawnTreeOf, type ParentOf } from "./spawnLayout";
import { placeTerminal } from "./terminals";
import { rerouteWires } from "./wires";

/**
 * Two agents the user links (./agentLinks.ts) become a group: the wire says they
 * work together, the group keeps them together on the canvas.
 *
 * - Both in no group: a new group around them where they stand, as "Group" makes
 *   it for a selection (`groupingOf`, `withNewGroup`). When something stands
 *   between them, the group is made around the first one, and the other joins it
 *   (else around the other one, the first joining it).
 * - One in a group: the other joins it, in the first free cell of its grid, as a
 *   new agent of the group does (`placeTerminal`); its outputs come with it, but for one the user took out of its agent's frame.
 *   Never when the frame, grown, would cover a node or a group outside it.
 * - Both in the same group: nothing more.
 * - In two groups: never merged. They are linked, each in its own group, and the
 *   user is told why.
 *
 * Nor does a group take an agent that would leave its spawn tree behind (Arrange
 * leaves a group whose tree reaches out of its frame as it stands), a mission's
 * Manager, an agent into a mission's group (it would close with the mission), nor
 * one out of a frame drawn by hand: linked all the same, the user is told why.
 *
 * A Kanban board the user wires to an agent groups with it the same way
 * (`withBoardLinkGroup`): it works with that agent as a linked agent does.
 */

/**
 * Why two linked agents, or an agent and the board wired to it, were not made a group, with what the notice names
 * (node ids for agents and boards, names for groups).
 */
export type NotGrouped =
  | { reason: "otherGroups"; groups: [string, string] }
  | { reason: "inTheWay" }
  | { reason: "family" | "mission" | "frame"; agent: string }
  | { reason: "missionBoard"; board: string }
  | { reason: "missionGroup"; group: string };

/** What a link did besides the wire: made or grew a group, nothing more (same group), or nothing, and why. */
export type LinkOutcome = { kind: "grouped"; groupId: string } | { kind: "linked" } | ({ kind: "notGrouped" } & NotGrouped);

export interface LinkGroupOptions {
  /** The set the names of a new group's agents come from: that of its agents' names (`memberIds`), else one no group uses. */
  pantheon: (memberIds: readonly string[]) => string;
  /** Who spawned a node (`spawnedBy`). */
  parentOf: ParentOf;
  /** A mission's Manager: it keeps its mission's group. */
  isManager: (nodeId: string) => boolean;
  /** The groups a mission keeps for its team: closed with it. */
  missionGroups: ReadonlySet<string>;
}

const notGrouped = (why: NotGrouped): LinkOutcome => ({ kind: "notGrouped", ...why });

/**
 * `elements` with agents `fromId` and `toId` (live terminals) in one group, as
 * above, in one scene, and what was done. The wire between them is the
 * caller's, drawn after: it then runs between where they stand at the end.
 */
export function withLinkGroup(elements: readonly ExcalidrawElement[], fromId: string, toId: string, options: LinkGroupOptions): { elements: readonly ExcalidrawElement[]; outcome: LinkOutcome } {
  const byId = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const from = byId.get(fromId);
  const to = byId.get(toId);
  const kept = (why: NotGrouped) => ({ elements, outcome: notGrouped(why) });
  if (!from || !to || fromId === toId) return { elements, outcome: { kind: "linked" } };
  const frameOf = (e: ExcalidrawElement) => (e.frameId ? byId.get(e.frameId) : undefined);
  const groupOf = (e: ExcalidrawElement) => {
    const frame = frameOf(e);
    return frame && groupInfoOf(frame) ? frame : undefined;
  };
  const fromGroup = groupOf(from);
  const toGroup = groupOf(to);
  if (fromGroup && toGroup) {
    const nameOf = (frame: ExcalidrawElement) => (frame.type === "frame" ? oneLine(frame.name ?? "") : "");
    return fromGroup.id === toGroup.id ? { elements, outcome: { kind: "linked" } } : kept({ reason: "otherGroups", groups: [nameOf(fromGroup), nameOf(toGroup)] });
  }
  for (const agent of [from, to]) if (agent.frameId && !groupOf(agent)) return kept({ reason: "frame", agent: agent.id });
  for (const agent of [from, to]) if (options.isManager(agent.id)) return kept({ reason: "mission", agent: agent.id });

  // One in a group: the other joins it.
  const group = fromGroup ?? toGroup;
  if (group) {
    const [member, joiner] = fromGroup ? [from, to] : [to, from];
    if (options.missionGroups.has(group.id)) return kept({ reason: "mission", agent: member.id });
    const stay = new Set(elements.filter((e) => !e.isDeleted && e.frameId === group.id).map((e) => e.id));
    const split = splitFamily(elements, [joiner.id], stay, options.parentOf);
    if (split) return kept({ reason: "family", agent: split });
    const next = joined(elements, joiner, group.id);
    return next ? { elements: next, outcome: { kind: "grouped", groupId: group.id } } : kept({ reason: "inTheWay" });
  }

  // Both in no group: a new one, where they stand when nothing is in its way; else around one of them, the other
  // joining it (the first one's group, then the other's), when that covers nothing either.
  const split = splitFamily(elements, [fromId, toId], new Set(), options.parentOf);
  if (split) return kept({ reason: "family", agent: split });
  if (!groupingOf(elements, [fromId, toId]).blocked) {
    const made = withNewGroup(elements, [from, to], options.pantheon([from.id, to.id]));
    return { elements: made.elements, outcome: { kind: "grouped", groupId: made.frame.id } };
  }
  for (const [first, other] of [
    [from, to],
    [to, from],
  ]) {
    if (groupingOf(elements, [first.id]).blocked) continue;
    const made = withNewGroup(elements, [first], options.pantheon([first.id, other.id]), [], [from.id, to.id]);
    const next = joined(made.elements, other, made.frame.id);
    if (next) return { elements: next, outcome: { kind: "grouped", groupId: made.frame.id } };
  }
  return kept({ reason: "inTheWay" });
}

/** What an item's link needs besides an agents' link: whether a board is a Fleet's mission's, kept beside its Fleet (`missionAnchor`). */
export interface ItemLinkGroupOptions extends LinkGroupOptions {
  isMissionBoard: (boardId: string) => boolean;
}

/** The nodes the user links to an agent that then join its group with it: a Kanban board, an output, a file, a git node. */
export const LINKED_ITEMS: readonly NodeKind[] = ["kanban", "output", "file", "git"];

type Grouped = { elements: readonly ExcalidrawElement[]; outcome: LinkOutcome };

/**
 * `elements` with agent `agentId` (a live terminal) and the node `itemId` the user links to it (`LINKED_ITEMS`) in one
 * group, and what was done: an item linked to an agent works with it, as two linked agents do (`withLinkGroup`), and
 * the same rules hold, the item in the place of the second agent:
 * - the agent in a group: the item joins it, beside the agent, the frame grown to hold it and what it then covers
 *   moved out of its way (`placeBeside`, as for a board the agent opened itself); one the user took out of the frame
 *   is no longer marked so: they put it back on purpose;
 * - the item in a group: the agent joins it, in the first free cell of its grid (`joined`);
 * - both in no group: a new one around them where they stand, else around the agent, the item joining it;
 * - both in the same group: nothing more; in two groups, or either in a frame drawn by hand: never moved.
 * Nor is a Fleet's mission board taken from beside its Fleet, a mission's Manager or group regrouped, nor an agent
 * parted from its spawn tree. The wire is the caller's, drawn after, between where they stand at the end.
 */
export function withItemLinkGroup(elements: readonly ExcalidrawElement[], agentId: string, itemId: string, options: ItemLinkGroupOptions): Grouped {
  const item = elements.find((e) => e.id === itemId && !e.isDeleted);
  const kind = item ? nodeKindOf(item) : null;
  if (!item || !kind || !LINKED_ITEMS.includes(kind)) return { elements, outcome: { kind: "linked" } };
  const place = (current: readonly ExcalidrawElement[]) => {
    const now = current.find((e) => e.id === itemId);
    return now ? besideAgent(current, now, agentId) : current;
  };
  const refusal: NotGrouped | undefined = kind === "kanban" && options.isMissionBoard(itemId) ? { reason: "missionBoard", board: itemId } : undefined;
  return withAgentAndItem(elements, agentId, [itemId], options, place, refusal);
}

/** `withItemLinkGroup` for a Kanban board, as a board's link groups it (`@/agents/boardLinks`). */
export const withBoardLinkGroup = withItemLinkGroup;

/**
 * `elements` with the drawing the user links to agent `agentId` by one of its elements (`elementId`: a text, a shape,
 * an arrow drawn by hand, a freehand stroke, an image) in the agent's group, whole (`wholeDrawings`: its Excalidraw
 * group, a shape's label), as `withItemLinkGroup` puts an item there: moved beside the agent into its group's frame,
 * the frame grown to hold it; or the agent into the drawing's group; or a new group around both where they stand,
 * else around the agent, the drawing moved in beside it. No wire: a drawing is no node a wire joins. A locked drawing
 * (pinned by the user, or hidden by a folded group) is never moved. What was done, as for an item.
 */
export function withDrawingLinkGroup(elements: readonly ExcalidrawElement[], agentId: string, elementId: string, options: LinkGroupOptions): Grouped & { ids: string[] } {
  const live = elements.filter((e) => !e.isDeleted);
  const picked = live.find((e) => e.id === elementId);
  const ids = picked && nodeKindOf(picked) === null ? [...wholeDrawings(live, new Set([elementId]))].filter((id) => nodeKindOf(live.find((e) => e.id === id)!) === null) : [];
  const members = live.filter((e) => ids.includes(e.id));
  if (members.length === 0 || members.some((e) => e.locked)) return { elements, outcome: { kind: "linked" }, ids };
  // A drawing split across frames is none a link moves.
  if (new Set(members.map((e) => e.frameId ?? null)).size > 1) return { elements, outcome: notGrouped({ reason: "frame", agent: elementId }), ids };
  return { ...withAgentAndItem(elements, agentId, ids, options, (current) => besideAgentWhole(current, new Set(ids), agentId)), ids };
}

/**
 * The rules of `withItemLinkGroup`, for an item of one element or several (a drawing, whole): `place` moves it into
 * the agent's group, beside the agent, once the agent stands in one; `refusal`, a reason the two are never grouped
 * (a mission's board), told once they are not in one group already; `avoid`, what a new group's items keep clear of
 * as they are placed beside their agent (an occupied lane).
 */
export function withAgentAndItem(
  elements: readonly ExcalidrawElement[],
  agentId: string,
  itemIds: readonly string[],
  options: LinkGroupOptions,
  place: (elements: readonly ExcalidrawElement[]) => readonly ExcalidrawElement[],
  refusal?: NotGrouped,
  avoid: readonly Rect[] = [],
): Grouped {
  const byId = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const agent = byId.get(agentId);
  const item = byId.get(itemIds[0]);
  const kept = (why: NotGrouped): Grouped => ({ elements, outcome: notGrouped(why) });
  if (!agent || !item || nodeKindOf(agent) !== "terminal") return { elements, outcome: { kind: "linked" } };
  const groupOf = (e: ExcalidrawElement) => {
    const frame = e.frameId ? byId.get(e.frameId) : undefined;
    return frame && groupInfoOf(frame) ? frame : undefined;
  };
  const nameOf = (frame: ExcalidrawElement) => (frame.type === "frame" ? oneLine(frame.name ?? "") : "");
  const agentGroup = groupOf(agent);
  const itemGroup = groupOf(item);
  if (agentGroup && itemGroup) {
    return agentGroup.id === itemGroup.id ? { elements, outcome: { kind: "linked" } } : kept({ reason: "otherGroups", groups: [nameOf(agentGroup), nameOf(itemGroup)] });
  }
  for (const node of [agent, item]) if (node.frameId && !groupOf(node)) return kept({ reason: "frame", agent: node.id });
  if (refusal) return kept(refusal);
  if (options.isManager(agentId)) return kept({ reason: "mission", agent: agentId });

  // The agent in a group: the item joins it, beside the agent.
  if (agentGroup) {
    if (options.missionGroups.has(agentGroup.id)) return kept({ reason: "mission", agent: agentId });
    return { elements: place(elements), outcome: { kind: "grouped", groupId: agentGroup.id } };
  }

  // The item in a group: the agent joins it.
  if (itemGroup) {
    if (options.missionGroups.has(itemGroup.id)) return kept({ reason: "missionGroup", group: nameOf(itemGroup) });
    const stay = new Set(elements.filter((e) => !e.isDeleted && e.frameId === itemGroup.id).map((e) => e.id));
    const split = splitFamily(elements, [agentId], stay, options.parentOf);
    if (split) return kept({ reason: "family", agent: split });
    const next = joined(elements, agent, itemGroup.id);
    return next ? { elements: next, outcome: { kind: "grouped", groupId: itemGroup.id } } : kept({ reason: "inTheWay" });
  }

  // Both in no group: a new one where they stand when nothing is in its way, else around the agent, the item beside it.
  const split = splitFamily(elements, [agentId], new Set(), options.parentOf);
  if (split) return kept({ reason: "family", agent: split });
  const together = groupingOf(elements, [agentId, ...itemIds]);
  if (!together.blocked && itemIds.every((id) => together.members.some((m) => m.id === id))) {
    const made = withNewGroup(elements, together.members, options.pantheon(together.members.map((m) => m.id)), avoid);
    return { elements: made.elements, outcome: { kind: "grouped", groupId: made.frame.id } };
  }
  if (groupingOf(elements, [agentId]).blocked) return kept({ reason: "inTheWay" });
  const made = withNewGroup(elements, [agent], options.pantheon([agent.id]), avoid);
  // The item may have come in with its agent already (a board it opened: `strandedItems`; a drawing the frame covers).
  const inFrame = itemIds.every((id) => made.elements.find((e) => e.id === id)?.frameId === made.frame.id);
  return { elements: inFrame ? made.elements : place(made.elements), outcome: { kind: "grouped", groupId: made.frame.id } };
}

/** `elements` with `item` moved beside the agent `agentId`, into its group's frame (`placeBeside`), no longer marked kept out; its wires routed again. Clear of `avoid` too (an occupied lane). */
export function besideAgent(elements: readonly ExcalidrawElement[], item: ExcalidrawElement, agentId: string, avoid: readonly Rect[] = []): readonly ExcalidrawElement[] {
  const placed = placeBeside(
    elements.filter((e) => e.id !== item.id),
    withoutKeptOut(item),
    agentId,
    avoid,
  );
  return rerouteWires(placed, new Set([item.id]));
}

/** A stand-in for a drawing's box while `placeBeside` finds it a spot: never written to the scene. */
const DRAWING_BOX = "dummyplane-drawing-box";

/**
 * `elements` with the drawing `ids` (its elements, whole) moved as one beside the agent `agentId`, into its group's
 * frame, as `placeBeside` puts a node there: its box placed first, then each of its elements moved by as much and made
 * a child of that frame, in their order, where the box stood. Clear of `avoid` too (an occupied lane).
 */
export function besideAgentWhole(elements: readonly ExcalidrawElement[], ids: ReadonlySet<string>, agentId: string, avoid: readonly Rect[] = []): readonly ExcalidrawElement[] {
  const members = elements.filter((e) => ids.has(e.id) && !e.isDeleted);
  if (members.length === 0) return elements;
  const box = boxOfElements(members);
  // A plain box: none of a line's points, nor a turn, which would make it read as another box (`boxOf`).
  const { points: _points, ...first } = members[0] as ExcalidrawElement & { points?: unknown };
  const stand = { ...first, ...box, id: DRAWING_BOX, type: "rectangle", angle: 0, frameId: null, groupIds: [], boundElements: null, customData: undefined, locked: false } as unknown as ExcalidrawElement;
  const placed = placeBeside(
    elements.filter((e) => !ids.has(e.id)),
    stand,
    agentId,
    avoid,
  );
  const at = placed.findIndex((e) => e.id === DRAWING_BOX);
  if (at === -1) return elements;
  const spot = placed[at];
  const [dx, dy] = [spot.x - box.x, spot.y - box.y];
  const moved = members.map((m) => newElementWith(m, { x: m.x + dx, y: m.y + dy, frameId: spot.frameId }));
  const standing = [...placed.slice(0, at), ...moved, ...placed.slice(at + 1)];
  // Now that it is the agent's drawing again, and not a box: the place its family's layout gives it (./familyLayout.ts).
  return withFamilyLaidOut(standing, agentId) ?? standing;
}

/**
 * The first of `moving` whose spawn tree a group of `moving` and `staying` would
 * split: one of its relatives (its spawner, a sub-agent of it…) neither moves
 * with it nor is in that group. Null when none would. An agent's update_group
 * (`@/mcp/nodeEdits`) asks it too before an agent joins a group.
 */
export function splitFamily(elements: readonly ExcalidrawElement[], moving: readonly string[], staying: ReadonlySet<string>, parentOf: ParentOf): string | null {
  const together = new Set([...moving, ...staying]);
  for (const id of moving) {
    const tree = spawnTreeOf(elements, parentOf, id);
    if (tree && [...tree.ids].some((relative) => !together.has(relative))) return id;
  }
  return null;
}

/**
 * `elements` with terminal `joiner` (live, standing in no frame) in the group `groupId`: in the first free
 * cell of its grid, the frame grown if it was full and unfolded (`placeTerminal`,
 * as for a new agent of the group, a folded group's terminals unlocked), what the
 * grown frame covers moved out of its way (./groupRoom.ts). The
 * outputs it showed and the boards it opened come with it, each beside it in
 * the group (`placeBeside`), but for the ones the user took out of its frame.
 * The wires of what moved, and of the frame (a Fleet's), are routed again.
 * `moving`: the ids that moved with it, the joiner's own included. Null when the group's frame is not in `elements`.
 * A link (`joined`) and an agent's update_group (./groups.ts `withMemberJoined`) both join this way.
 */
export function joinedGroup(elements: readonly ExcalidrawElement[], joiner: ExcalidrawElement, groupId: string): { elements: readonly ExcalidrawElement[]; moving: Set<string> } | null {
  const frameBefore = elements.find((e) => e.id === groupId);
  if (!frameBefore) return null;
  const folded = groupInfoOf(frameBefore)?.folded === true;
  const unlocked = folded ? elements.map((e) => (e.frameId === groupId && e.locked && nodeKindOf(e) === "terminal" ? newElementWith(e, { locked: false }) : e)) : elements;
  let next: readonly ExcalidrawElement[] = placeTerminal(
    unlocked.filter((e) => e.id !== joiner.id),
    joiner,
    groupId,
  );
  const attachedTo = anchorsOf(next);
  // Not the ones the user took out of their agent's frame: they stay where they put them.
  const outputs = next.filter((e) => !e.isDeleted && isGroupItem(e) && !isKeptOut(e) && attachedTo(e)?.anchor === joiner.id);
  for (const output of outputs) {
    next = placeBeside(
      next.filter((e) => e.id !== output.id),
      output,
      joiner.id,
    );
  }
  const moving = new Set([joiner.id, ...outputs.map((o) => o.id)]);
  return { elements: rerouteWires(next, new Set([...moving, groupId])), moving };
}

/**
 * `joinedGroup` for a link: null when the frame, grown, would cover a node or a frame it did not cover
 * before: the grid's free cells are counted inside the frame only.
 */
function joined(elements: readonly ExcalidrawElement[], joiner: ExcalidrawElement, groupId: string): readonly ExcalidrawElement[] | null {
  const frameBefore = elements.find((e) => e.id === groupId);
  const done = joinedGroup(elements, joiner, groupId);
  if (!frameBefore || !done) return null;
  const { moving } = done;
  // What stays outside the group, where it stands: the frame, grown, must not cover it.
  const anchorOf = anchorsOf(elements);
  const inGroup = (id: string) => id === joiner.id || elements.some((e) => e.id === id && e.frameId === groupId);
  const outside = elements.filter((e) => {
    if (e.isDeleted || e.id === groupId || moving.has(e.id) || e.frameId === groupId) return false;
    if (nodeKindOf(e) === null && e.type !== "frame") return false;
    // A member's quick note stands beside it, in no frame: it goes where its host goes.
    const attachment = anchorOf(e);
    return !(attachment?.beside === true && inGroup(attachment.anchor));
  });
  const frameAfter = done.elements.find((e) => e.id === groupId);
  if (!frameAfter || outside.some((e) => overlap(e, frameAfter) > 0 && overlap(e, frameBefore) === 0)) return null;
  return done.elements;
}
