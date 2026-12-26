import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore } from "@/canvas/canvasStore";
import { drawingMarkOf } from "@/canvas/drawings";
import { arrangedLayoutOf, groupInfoOf, insertIntoFrame, withArrangedLayout, type Rect } from "@/canvas/groups";
import { nodeKindOf, NODE_SIZE } from "@/canvas/nodeElement";
import { foldedIn, foldedInOf, isFoldedIn, STRIP_HEIGHT, stripMarkOf, stripPlaceOf, withStripMark, withStripPlace } from "@/canvas/strips";
import { NOTE_GAP, noteLinkOf, settleNotes, withNoteLink } from "@/nodes/note/link";
import { agentActivityStore } from "@/store/agentActivity";
import { isManagerNode, nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { agentStateOf } from "./agentState";
import { arrangedElements } from "./arrange";
import { anchorsOf } from "./attachments";
import { familiesOf, familyAt, isByHand, layoutFamily, placedByLayout, standsByHand, unfolded, withStripFormed, type Family, type Folded } from "./familyLayout";
import type { Size } from "./flowLayout";
import { GROUP_GAP, NODE_GAP, ROW_GAP } from "./groupLayout";
import { makingRoomFor, withFramesHolding, withRoomForGroups } from "./groupRoom";
import { viewOfScene } from "./sceneView";
import { changed, isDownTree, isPinned, spawnTreeOf, type ParentOf } from "./spawnLayout";
import { wiresAtRest } from "./wireRest";
import { faceWires, rerouteWires } from "./wires";

/**
 * The families of a scene (./familyLayout.ts), read with what the nodes keep: who spawned whom, which is a Manager. For a
 * scene on screen or stored alike: elements in, elements out, written by whoever asks.
 */

/** Who spawned a terminal, as its node keeps it. */
const spawnerOf = (nodeId: string): string | null => terminalOf(nodesStore.getState().nodes[nodeId])?.spawnedBy ?? null;

/** Whether `nodeId` is of a family whose group is laid out as one (not by its own Arrange: ./familyLayout.ts `Family.arranged`). */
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

/** How many finished sub-agents make a strip: one alone stays the card it is, which says more than a strip of one name. */
export const STRIP_MIN = 2;

/** A minimized terminal's size (@/nodes/terminal/minimize). */
const CARD: Size = { width: 280, height: STRIP_HEIGHT };

/**
 * Whether a sub-agent is finished: it reported done and nothing is under way in it. Not one that waits for the user, nor
 * one at work again; whether its process still runs says nothing (it stops a minute after its report). The Decider never
 * finishes: it answers for the others.
 */
export function isFinished(nodeId: string): boolean {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!payload || payload.decider || payload.lastReport?.status !== "done") return false;
  const state = agentStateOf(terminalStatusStore.getState().statuses[nodeId], agentActivityStore.getState().activities[nodeId], "done");
  return state !== "working" && state !== "waiting";
}

/** Whether it is shown as its card: finished, it shrank to it, and the user who opened it again has not shrunk it since. */
const isCard = (nodeId: string): boolean => terminalOf(nodesStore.getState().nodes[nodeId])?.minimized === true;

/** The size a minimized terminal expands to (@/nodes/terminal/minimize `expandedSize`). */
function fullSizeOf(nodeId: string): Size {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  return { width: payload?.expandedWidth ?? NODE_SIZE.terminal.width, height: payload?.expandedHeight ?? NODE_SIZE.terminal.height };
}

/**
 * The sub-agents of `family` folded in its strip: finished, shown as their cards, every sub-agent under them finished and
 * folded too, none standing where the user put it, or under one that does. Without `fold`, only those folded already: a
 * layout takes one out that may not stay, but folds none by the way (./foldWatch.ts says when). Null for fewer than
 * STRIP_MIN.
 */
function foldedOf(elements: readonly ExcalidrawElement[], family: Family, fold: boolean): Folded | null {
  const { rootId, ids, children } = family;
  const folded = foldedIn(elements, rootId).map((e) => e.id);
  const now = new Set(folded);
  if (!fold && now.size === 0) return null;
  const byHand = standsByHand(elements.filter((e) => !e.isDeleted && e.id !== rootId && ids.has(e.id)));
  const tree = spawnTreeOf(elements, spawnerOf, rootId)!;
  const done = new Map<string, boolean>();
  const allDone = (id: string): boolean => {
    const known = done.get(id);
    if (known !== undefined) return known;
    const is = isFinished(id) && (tree.children[id] ?? []).every(allDone);
    done.set(id, is);
    return is;
  };
  const may: string[] = [];
  const visit = (id: string) => {
    for (const kid of children[id] ?? []) {
      if (byHand.has(kid)) continue;
      if (isCard(kid) && allDone(kid) && (fold || now.has(kid))) may.push(kid);
      visit(kid);
    }
  };
  visit(rootId);
  // One goes with every sub-agent of its own in the columns: taking one out takes its spawners out.
  let chosen = new Set(may);
  for (let shrank = true; shrank; ) {
    const next = new Set([...chosen].filter((id) => (children[id] ?? []).every((kid) => byHand.has(kid) || chosen.has(kid))));
    shrank = next.size < chosen.size;
    chosen = next;
  }
  if (chosen.size < STRIP_MIN) return null;
  const kept = folded.filter((id) => chosen.has(id));
  const inOrder = [...kept, ...[...chosen].filter((id) => !now.has(id))];
  return { ids: inOrder, sizes: Object.fromEntries(inOrder.map((id) => [id, fullSizeOf(id)])), open: stripMarkOf(elements.find((e) => e.id === rootId))?.open === true };
}

/**
 * `elements` with the family of `nodeId` laid out in its group, its frame fitted, what may no longer be in its strip out of
 * it (and, with `fold`, what is finished in it); null when it is of none, or nothing changes.
 *
 * One that comes out of the strip while the user types in another moves none of those in the columns: it goes under them,
 * and the group closes up once the user leaves (./foldWatch.ts). `hold` asks for that whatever they are at.
 *
 * In a group its own Arrange laid out, all of it in that layout (`withGroupAsArranged`).
 */
export function familyLaidOut(elements: readonly ExcalidrawElement[], nodeId: string, fold = false, hold = false): ExcalidrawElement[] | null {
  const family = familyAt(elements, spawnerOf, nodeId, isManagerNode, true);
  if (!family) return null;
  if (family.arranged) return withGroupAsArranged(elements, family.frame.id, fold);
  const folded = foldedOf(elements, family, fold);
  const out = unfolded(elements, family.rootId, new Set(folded?.ids), (id) => (isCard(id) ? CARD : null));
  const yielding = makingRoomFor(elements, family.frame.id);
  const lay = (still?: ReadonlySet<string>) => layoutFamily(out, spawnerOf, nodeId, isManagerNode, yielding, folded, still) ?? (out === elements ? null : [...out]);
  const laid = lay();
  if (!hold && (fold || out === elements)) return laid;
  const { activeNode } = canvasStore.getState();
  const typedIn = (scene: readonly ExcalidrawElement[] | null) => scene?.find((e) => e.id === activeNode && family.ids.has(e.id) && !isFoldedIn(e));
  const [was, now] = [typedIn(elements), typedIn(laid)];
  const jumps = was !== undefined && now !== undefined && (Math.abs(was.x - now.x) > 0.5 || Math.abs(was.y - now.y) > 0.5);
  if (!hold && !jumps) return laid;
  return lay(new Set(elements.flatMap((e) => (family.ids.has(e.id) && !isFoldedIn(e) ? [e.id] : []))));
}

/**
 * What `lay` makes of `elements`, blind to the cards grown for a question that waits (@/nodes/terminal/askRoom): each is laid
 * out at its own size and place, and stays grown over whatever comes to stand around it. Else the group, tidied as another
 * of its agents finishes, would push its cards apart and send the question back down, out of sight.
 */
function blindToAsks<T extends readonly ExcalidrawElement[]>(elements: readonly ExcalidrawElement[], lay: (own: readonly ExcalidrawElement[]) => T | null): T | ExcalidrawElement[] | null {
  const rooms = new Map(
    elements.flatMap((e) => {
      const room = e.isDeleted || nodeKindOf(e) !== "terminal" ? undefined : terminalOf(nodesStore.getState().nodes[e.id])?.askRoom;
      // Resized by the person since, the size is theirs, and the layout's to reckon with.
      return room && Math.abs(e.height - room.to.height) <= 0.5 && Math.abs(e.width - room.to.width) <= 0.5 ? [[e.id, { grown: e, lift: room.to.y - room.from.y, own: room.from }] as const] : [];
    }),
  );
  if (rooms.size === 0) return lay(elements);
  const laid = lay(elements.map((e) => {
    const room = rooms.get(e.id);
    return room ? ({ ...e, y: e.y - room.lift, width: room.own.width, height: room.own.height } as ExcalidrawElement) : e;
  }));
  if (!laid) return null;
  const grown = laid.map((e) => {
    const room = rooms.get(e.id);
    if (!room) return e;
    const y = e.y + room.lift;
    const { width, height } = room.grown;
    return e.x === room.grown.x && y === room.grown.y && e.version === room.grown.version ? room.grown : changed(e, { y, width, height });
  });
  return [...rerouteWires(grown, new Set(rooms.keys()))];
}

/** `familyLaidOut`, and what the frame now covers moved out of its way (./groupRoom.ts). */
export function withFamilyLaidOut(elements: readonly ExcalidrawElement[], nodeId: string, fold = false, hold = false): readonly ExcalidrawElement[] | null {
  return blindToAsks(elements, (own) => {
    const laid = familyLaidOut(own, nodeId, fold, hold);
    return laid ? withRoomForGroups(own, laid) : null;
  });
}

/**
 * `elements` with the group `frameId` laid out again in the layout its own Arrange gave it, its agents in the order it kept
 * (./arrange.ts), as they open, close, expand, shrink and finish: the strip of each of its families as it should be first
 * (`foldedOf`), a strip in any layout being one thing at the foot of the group. What the frame now covers makes room, and
 * the wires are routed again. Null when nothing changes, or for a group that keeps no layout.
 */
export function withGroupAsArranged(elements: readonly ExcalidrawElement[], frameId: string, fold = false, view: Rect | null = viewOfScene(elements)): ExcalidrawElement[] | null {
  return blindToAsks(elements, (own) => groupAsArranged(own, frameId, fold, view));
}

function groupAsArranged(elements: readonly ExcalidrawElement[], frameId: string, fold: boolean, view: Rect | null): ExcalidrawElement[] | null {
  const layout = arrangedLayoutOf(elements.find((e) => e.id === frameId && !e.isDeleted));
  if (!layout) return null;
  let formed = elements;
  for (const family of familiesOf(elements, spawnerOf, isManagerNode, true)) {
    if (family.frame.id !== frameId) continue;
    const folded = foldedOf(formed, family, fold);
    formed = withStripFormed(unfolded(formed, family.rootId, new Set(folded?.ids), (id) => (isCard(id) ? CARD : null)), family, folded);
  }
  const { width, height } = canvasStore.getState().view;
  const result = arrangedElements({
    elements: formed,
    parentOf: spawnerOf,
    isMinimized: isCard,
    attachedTo: anchorsOf(formed),
    only: [frameId],
    layout,
    aspect: width > 0 && height > 0 ? width / height : undefined,
    view,
    clearTreeMarks: true,
    isDownRoot: isManagerNode,
    keepOrder: true,
  });
  const was = new Map(elements.map((e) => [e.id, e]));
  const came = formed === elements ? [] : formed.filter((e) => was.get(e.id) !== e).map((e) => e.id);
  if (result) return [...rerouteWires(result.elements, new Set([...result.movedNodeIds, ...came]))];
  return formed === elements ? null : [...rerouteWires(formed, new Set(came))];
}

/**
 * `elements` with each group of `after`, an arrange of it, that no longer holds a family (laid out downward as a tree) having its
 * strip's agents out of it, as their cards, for the arrange to place them one by one. The scene itself when no strip is
 * concerned: in any other layout, the strip stays one.
 */
export function withStripsOutFor(elements: readonly ExcalidrawElement[], after: readonly ExcalidrawElement[]): readonly ExcalidrawElement[] {
  const strays = strayFolds(after);
  const roots = new Set(elements.flatMap((e) => (strays.has(e.id) ? [foldedInOf(e)!.of] : [])));
  if (roots.size === 0) return elements;
  let next = elements;
  for (const rootId of roots) next = unfolded(next, rootId, new Set(), (id) => (isCard(id) ? CARD : null));
  return next.map((e) => (roots.has(e.id) ? changed(e, { customData: withStripMark(e.customData, null) }) : e));
}

/**
 * The group `frameId` back to its family's layout, whatever its own Arrange or the user's drags made of it: what the tree
 * is for a group one family fills (who opened whom, what each made with it). The scene itself when it stands so already;
 * null when it holds no family alone.
 */
export function withFamilyTree(elements: readonly ExcalidrawElement[], frameId: string): readonly ExcalidrawElement[] | null {
  const frame = elements.find((e) => e.id === frameId && !e.isDeleted);
  if (!frame || groupInfoOf(frame) === null) return null;
  const inside = new Set(elements.filter((e) => !e.isDeleted && e.frameId === frameId).map((e) => e.id));
  const cleared = elements.map((e) => {
    if (e === frame) return arrangedLayoutOf(e) ? changed(e, { customData: withArrangedLayout(e.customData, null) }) : e;
    // A strip the user dragged goes back to the end of its parent's column.
    if (!e.isDeleted && e.frameId === frameId && stripPlaceOf(e)) return changed(e, { customData: placedByLayout(withStripPlace(e.customData, null)) });
    const note = e.isDeleted ? null : noteLinkOf(e);
    if (note?.byHand && inside.has(note.of)) return changed(e, { customData: withNoteLink(e.customData, { of: note.of, x: "right", dx: NOTE_GAP, y: "top", dy: 0 }) });
    if (e.isDeleted || e.frameId !== frameId || !(isPinned(e) || isByHand(e) || isDownTree(e))) return e;
    return changed(e, { customData: placedByLayout(e.customData) });
  });
  const agents = cleared.filter((e) => !e.isDeleted && e.frameId === frameId && nodeKindOf(e) === "terminal" && terminalOf(nodesStore.getState().nodes[e.id])?.decider !== true);
  const family = agents[0] ? familyAt(cleared, spawnerOf, agents[0].id, isManagerNode) : null;
  if (!family || !agents.every((e) => family.ids.has(e.id))) return null;
  const laid = withFamilyLaidOut(cleared, family.rootId, true) ?? cleared;
  return laid.some((e, i) => e !== elements[i]) ? laid : elements;
}

/** The agent each family of `elements` laid out as one starts from. */
export const familyRoots = (elements: readonly ExcalidrawElement[]): string[] => familiesOf(elements, spawnerOf, isManagerNode).map((family) => family.rootId);

/** The families of `elements` whose strip is not what it should be: who is finished is not in it yet, or who is in it may not stay. */
export function familiesToFold(elements: readonly ExcalidrawElement[]): string[] {
  return familiesOf(elements, spawnerOf, isManagerNode, true).flatMap((family) => {
    const now = foldedIn(elements, family.rootId).map((e) => e.id);
    const then = foldedOf(elements, family, true)?.ids ?? [];
    return now.length === then.length && then.every((id) => now.includes(id)) ? [] : [family.rootId];
  });
}

/** `elements` with the strip of `rootId` open, its folded agents shown as their cards, or folded; null when it has none, or is so already. */
export function withStripOpen(elements: readonly ExcalidrawElement[], rootId: string, open: boolean): readonly ExcalidrawElement[] | null {
  const root = elements.find((e) => e.id === rootId && !e.isDeleted);
  const mark = stripMarkOf(root);
  if (!root || !mark || (mark.open === true) === open) return null;
  const marked = elements.map((e) => (e === root ? changed(e, { customData: withStripMark(e.customData, { ids: mark.ids, ...(open ? { open: true as const } : {}) }) }) : e));
  return withFamilyLaidOut(marked, rootId);
}

/**
 * `elements` with the strip of `rootId` moved by `delta`, where the user dragged it: its folded agents and their quick notes
 * with it, its place kept on the parent (@/canvas/strips `StripPlace`), the family laid out again around it (what they made
 * follows it). Null when it has no strip, or the drag went nowhere.
 */
export function withStripMoved(elements: readonly ExcalidrawElement[], rootId: string, delta: { x: number; y: number }): readonly ExcalidrawElement[] | null {
  const root = elements.find((e) => e.id === rootId && !e.isDeleted);
  const first = root && stripMarkOf(root) ? foldedIn(elements, rootId)[0] : undefined;
  if (!root || !first || (Math.abs(delta.x) <= 0.5 && Math.abs(delta.y) <= 0.5)) return null;
  const place = { x: first.x + delta.x - root.x, y: first.y + delta.y - root.y };
  const moved = elements.map((e) => {
    if (e === root) return changed(e, { customData: withStripPlace(e.customData, place) });
    if (e.isDeleted || foldedInOf(e)?.of !== rootId) return e;
    return changed(e, { x: e.x + delta.x, y: e.y + delta.y });
  });
  return withFamilyLaidOut(moved, rootId) ?? moved;
}

/** The agents marked as folded whose strip is no more: their parent closed or left the group, the group gone, or laid out downward as a tree. A folded group keeps its own as they are. */
function strayFolds(elements: readonly ExcalidrawElement[]): Set<string> {
  const marked = elements.filter((e) => !e.isDeleted && nodeKindOf(e) === "terminal" && foldedInOf(e) !== null);
  if (marked.length === 0) return new Set();
  const live = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const families = new Map(familiesOf(elements, spawnerOf, isManagerNode, true).map((f) => [f.rootId, f]));
  const strays = marked.filter((e) => {
    const { of } = foldedInOf(e)!;
    const frame = e.frameId ? live.get(e.frameId) : undefined;
    if (frame && groupInfoOf(frame)?.folded && live.get(of)?.frameId === frame.id) return false;
    return !families.get(of)?.ids.has(e.id);
  });
  return new Set(strays.map((e) => e.id));
}

/**
 * `elements` with every folded agent whose strip is no more out of it (`strayFolds`), as their cards, two by two where the
 * strip stood. The scene itself when there is none.
 */
export function withStraysOut(elements: readonly ExcalidrawElement[]): readonly ExcalidrawElement[] {
  const strays = strayFolds(elements);
  if (strays.size === 0) return elements;
  const roots = new Set(elements.flatMap((e) => (strays.has(e.id) ? [foldedInOf(e)!.of] : [])));
  let next = elements;
  for (const rootId of roots) {
    const staying = new Set(foldedIn(next, rootId).flatMap((e) => (strays.has(e.id) ? [] : [e.id])));
    next = unfolded(next, rootId, staying, (id) => (isCard(id) ? CARD : null));
  }
  let nth = 0;
  next = next.map((e) => {
    if (!strays.has(e.id)) return e;
    const [column, row] = [nth % 2, Math.floor(nth / 2)];
    nth += 1;
    return changed(e, { x: e.x + column * (CARD.width + NODE_GAP), y: e.y + row * (CARD.height + ROW_GAP) });
  });
  return withFramesHolding(next) ?? settleNotes(next);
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
 * Every family of `elements` laid out, who is finished folded, and their wires at rest: for a scene read from the database, its nodes known. A
 * group saved before families were laid out so comes out right when its canvas is opened, without waiting for one of its
 * agents to open, report or close. In a group its own Arrange laid out, only who is finished folds: the rest stands as it
 * was left. The scene itself when all is so already.
 */
export function familiesSettled(elements: readonly ExcalidrawElement[]): readonly ExcalidrawElement[] {
  let next = elements;
  next = withStraysOut(next);
  // Two families in one group go around each other: the one laid out first may have to go around the other where that one now stands.
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const before = next;
    for (const { rootId } of familiesOf(next, spawnerOf, isManagerNode)) next = withFamilyLaidOut(next, rootId, true) ?? next;
    if (next === before) break;
  }
  for (const rootId of familiesToFold(next)) next = withFamilyLaidOut(next, rootId, true) ?? next;
  return withWiresSettled(next);
}
