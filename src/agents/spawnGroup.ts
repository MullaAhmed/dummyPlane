import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore } from "@/canvas/canvasStore";
import { createGroupFrame, groupInfoOf, type Rect } from "@/canvas/groups";
import { NODE_SIZE, nodeKindOf } from "@/canvas/nodeElement";
import { notesByHost } from "@/nodes/note/link";
import { withRoomForGroups } from "./groupRoom";
import { isKeptOut, withoutKeptOut } from "./attachments";
import { frameAround, freeSpot, GROUP_GAP, NODE_GAP, overlap } from "./groupLayout";
import { sceneAccess } from "./sceneAccess";
import { isPinned, spawnTreeOf, type ParentOf } from "./spawnLayout";

/**
 * The group an agent in no group gathers its sub-agents in: spawn_agent
 * (./spawn.ts) makes it at the first one, the next ones join it as they join
 * any group.
 *
 * The parent is in it, with its whole live spawn tree: a group holds a family,
 * not just the children. The layouts need it so: the flowchart
 * (`layoutSpawnTree`) grows only the frame of the tree's root and takes any
 * other frame for an obstacle, so children in a frame their parent is not in
 * would be pushed out of it; and a group's Arrange leaves alone a group whose
 * spawn tree reaches out of its frame (`tidyGroup`). With the parent in it,
 * the frame grows with the tree, Arrange lays the family out inside it (each agent apart in the group's own Arrange), folding the
 * group folds the family, and closing or ungrouping it does what it does to
 * any group. The parent closed alone leaves its sub-agents in the group.
 *
 * What its agents made before it (an output, a board) joins it too, as "Group"
 * takes a selection's outputs in: left out, it stood in the way and no group was
 * made, or it stayed behind, outside the frame, when the group moved or was laid
 * out. Where the frame would cover it, it stays; where it stood elsewhere, it
 * is placed beside its agent. Not one the user took out of its agent's frame.
 *
 * A Fleet's family is framed the same way, the Fleet in it with its ad-hoc
 * sub-agents: a Fleet is otherwise wired to its groups, not held in one, but
 * the flowchart grows only its root's frame. Its mission (its board, its
 * Manager and team, in their own group) is never taken in: it settles under the
 * family once the tree is laid out (./missionLayout.ts `settledMission`).
 *
 * Whatever else stands where the frame goes moves out of its way, as when a
 * group grows (./groupRoom.ts): before, the family got no group at all.
 */

export interface FamilyOptions {
  /** The frame's name, from the tree's root: "Batman's sub-agents". */
  label: (rootId: string) => string;
  /** The set the family's new agents are named from: its root's name's set (`pantheonForNewGroup`), else one no group uses. */
  pantheon: string;
  /**
   * A mission's Manager: its team keeps the vertical tree it lays out, in the mission's own group
   * (src/mission/manager.ts), which its agents' sub-agents join; never in an "X's sub-agents" group.
   */
  isManager: (nodeId: string) => boolean;
  /** The room a terminal takes once open (a minimized one expands): Excalidraw clips a child to its frame. */
  fullRect: (element: ExcalidrawElement) => Rect;
  /**
   * The agent each output or board of the scene goes into a group with (./attachments.ts, `groupItemAnchors`); null
   * for anything else. Without it, nothing but the tree goes in.
   */
  itemAnchor?: (elements: readonly ExcalidrawElement[]) => (element: ExcalidrawElement) => string | null;
  /**
   * The mission of the Fleet `fleetId` as `elements` hold it (./missionLayout.ts `missionBlockOf`); nothing for any other
   * root. Neither taken in nor in the way: it settles under the family once the tree is laid out.
   */
  missionOf?: (elements: readonly ExcalidrawElement[], fleetId: string) => ReadonlySet<string> | null | undefined;
  /** Whether the user drags the node or frame `id` now (`draggedNow`): the room made for the frame never moves it. */
  isDragged?: (id: string) => boolean;
}

/** What the user drags in workspace `workspaceId`'s scene at this moment, on screen: nothing when it is not shown. */
export function draggedNow(workspaceId: string): (id: string) => boolean {
  const api = sceneAccess(workspaceId)?.shown ? canvasStore.getState().api : null;
  const state = api?.getAppState();
  return (id) => Boolean(state?.selectedElementsAreBeingDragged && state.selectedElementIds[id]);
}

/**
 * A node or frame the room made for a family's frame must leave where it is: one the user drags (or whose frame they
 * drag), pins (a sub-agent moved by hand) or locks. Not a folded group's terminal, which its fold locks, not the user.
 */
function heldByUser(element: ExcalidrawElement, byId: ReadonlyMap<string, ExcalidrawElement>, isDragged: (id: string) => boolean): boolean {
  if (isDragged(element.id) || (element.frameId !== null && isDragged(element.frameId)) || isPinned(element)) return true;
  if (!element.locked) return false;
  const frame = element.frameId ? byId.get(element.frameId) : undefined;
  return !(nodeKindOf(element) === "terminal" && frame && groupInfoOf(frame)?.folded);
}

const random = () => Math.floor(Math.random() * 2 ** 31);

/** `element` with `fields`, its version bumped as Excalidraw's newElementWith does (tests cannot load Excalidraw). */
function changed<T extends ExcalidrawElement>(element: T, fields: Partial<T>): T {
  return { ...element, ...fields, version: element.version + 1, versionNonce: random(), updated: Date.now() };
}

/**
 * The scene with a new group around `parentId`'s family, and the group's id;
 * null when its sub-agent opens beside it instead, as before. A family gets a
 * group when its whole live spawn tree is terminals in no frame (its root may
 * be a Fleet), none of them a Manager (a mission's team keeps its own layout).
 * The frame goes around the tree's members, the grid's padding on every side,
 * and, for a parent with no live child yet, the spot its first one takes right
 * of it (the flowchart's), so the frame is the size it ends at. The members'
 * quick notes are not in the way: they stand in no frame, beside their host.
 * Their outputs and boards in no frame that the frame would cover go in with
 * them, the frame grown around them (one taken in may reach the next); the
 * others go in beside their agent (the frame does not stretch to where they
 * stood), but for the ones the user took out of their agent's frame, which stay.
 * What else the frame covers, nodes and other groups, moves out of its way,
 * right or down, whole (./groupRoom.ts): never into the family, nor into another
 * group. Null when that would move what the user holds (`heldByUser`), or when
 * something that cannot move (it goes with the family) would still stand under
 * the frame. The frame comes last, above its members, as Excalidraw keeps it.
 */
export function withFamilyGroup(
  elements: readonly ExcalidrawElement[],
  parentId: string,
  parentOf: ParentOf,
  options: FamilyOptions,
): { elements: ExcalidrawElement[]; frameId: string } | null {
  const live = elements.filter((e) => !e.isDeleted);
  const parent = live.find((e) => e.id === parentId);
  if (!parent) return null;
  const tree = spawnTreeOf(elements, parentOf, parentId);
  if (!tree) return null;
  const members = live.filter((e) => tree.ids.has(e.id));
  // Terminals, but the root, which may be a Fleet: its ad-hoc sub-agents gather with it as an agent's do.
  const agent = (m: ExcalidrawElement) => nodeKindOf(m) === "terminal" || (m.id === tree.rootId && nodeKindOf(m) === "fleet");
  if (members.some((m) => !agent(m) || m.frameId || options.isManager(m.id))) return null;
  const mission = options.missionOf?.(elements, tree.rootId) ?? new Set<string>();
  const rects = members.map(options.fullRect);
  if (!tree.children[parentId]?.length) {
    rects.push({ x: parent.x + parent.width + GROUP_GAP, y: parent.y, width: NODE_SIZE.terminal.width, height: NODE_SIZE.terminal.height });
  }
  const anchorOf = options.itemAnchor?.(elements);
  let waiting = anchorOf ? live.filter((e) => !e.frameId && !tree.ids.has(e.id) && !mission.has(e.id) && tree.ids.has(anchorOf(e) ?? "")) : [];
  const items = new Set<string>();
  let box = frameAround(rects);
  // What the frame covers goes in with the family, the frame grown around it (one taken in may reach the next).
  const reach = () => {
    for (;;) {
      const reached = waiting.filter((e) => overlap(e, box) > 0);
      if (reached.length === 0) break;
      for (const item of reached) {
        items.add(item.id);
        rects.push({ x: item.x, y: item.y, width: item.width, height: item.height });
      }
      waiting = waiting.filter((e) => !items.has(e.id));
      box = frameAround(rects);
    }
  };
  reach();
  const byHost = notesByHost(elements);
  const notes = new Set(members.flatMap((m) => (byHost.get(m.id) ?? []).map((n) => n.id)));
  const isDragged = options.isDragged ?? (() => false);
  const stood = new Map(live.map((e) => [e.id, e]));
  // What its agents made and the frame does not reach, in no frame: shown before the family was grouped. A member of the
  // group all the same, each beside its agent as show_output puts it in a group (the frame grown to hold it, never
  // stretched across the canvas), so a drag of the group takes it along. Not the ones the user took out (`isKeptOut`),
  // nor one the user holds (`heldByUser`): it would have to move.
  const placed = new Map<string, Rect>();
  const stranded = waiting.filter((e) => !isKeptOut(e) && !heldByUser(e, stood, isDragged));
  if (anchorOf && stranded.length > 0) {
    const strandedIds = new Set(stranded.map((e) => e.id));
    const standing: Rect[] = live
      .filter((e) => !tree.ids.has(e.id) && !items.has(e.id) && !notes.has(e.id) && !mission.has(e.id) && !strandedIds.has(e.id) && (nodeKindOf(e) !== null || e.type === "frame"))
      .map(({ x, y, width, height }) => ({ x, y, width, height }));
    for (const item of stranded) {
      const agent = stood.get(anchorOf(item) ?? "");
      if (!agent) continue;
      const beside = { x: agent.x + agent.width + NODE_GAP, y: agent.y, width: item.width, height: item.height };
      const spot = freeSpot(beside, [...standing, ...placed.values()]);
      placed.set(item.id, spot);
      items.add(item.id);
    }
    waiting = waiting.filter((e) => !items.has(e.id));
    rects.push(...placed.values());
    box = frameAround(rects);
    // The grown frame may now cover one left out, which would show in the group and stay behind on its drag.
    reach();
  }
  const frame = createGroupFrame(box, options.label(tree.rootId), { role: "general", pantheon: options.pantheon });
  const framed = [
    ...elements.map((e) => {
      const spot = placed.get(e.id);
      if (spot) return changed(withoutKeptOut(e), { frameId: frame.id, x: spot.x, y: spot.y });
      return tree.ids.has(e.id) || items.has(e.id) ? changed(withoutKeptOut(e), { frameId: frame.id }) : e;
    }),
    frame,
  ];
  // What the new frame covers moves out of its way, as when a group grows: never what the user holds.
  const roomy = withRoomForGroups(elements, framed);
  const block = (e: ExcalidrawElement) => nodeKindOf(e) !== null || e.type === "frame";
  const moved = (e: ExcalidrawElement) => {
    const was = stood.get(e.id);
    return was !== undefined && (Math.abs(was.x - e.x) > 0.5 || Math.abs(was.y - e.y) > 0.5);
  };
  if (roomy.some((e) => !e.isDeleted && block(e) && moved(e) && heldByUser(stood.get(e.id)!, stood, isDragged))) return null;
  // What went with the family could not move: still under the frame, where that now stands (a family out of view goes
  // elsewhere rather than push what is in view), it is in the way.
  const stands = roomy.find((e) => e.id === frame.id) ?? frame;
  const inTheWay = roomy.some(
    (e) => !e.isDeleted && e.id !== frame.id && !tree.ids.has(e.id) && !items.has(e.id) && !notes.has(e.id) && !mission.has(e.id) && block(e) && overlap(e, stands) > 0,
  );
  return inTheWay ? null : { elements: roomy, frameId: frame.id };
}
