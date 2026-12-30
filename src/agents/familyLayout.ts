import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ArrangeLayout } from "./arrangeLayout";
import { lockedForGood } from "@/canvas/eraserLock";
import { agentDrawings, boxOfElements, drawingMarkOf } from "@/canvas/drawings";
import { arrangedLayoutOf, groupInfoOf, type Rect } from "@/canvas/groups";
import { heldOf, nestLinkOf } from "@/canvas/nests";
import { nodeKindOf, NODE_SIZE } from "@/canvas/nodeElement";
import { foldedInOf, stripHeight, stripMarkOf, stripPlaceOf, withFoldedIn, withStripMark, withStripPlace, type StripMark } from "@/canvas/strips";
import { TIMELINE_ROOM } from "@/canvas/overlay/timeline";
import { linkFor, NOTE_GAP, noteLinkOf, noteSpotFor, notesByHost, notesStandingWith, sameLink, settleNotes, standsApart, withNoteLink } from "@/nodes/note/link";
import { boxOf } from "./arrangeDrawings";
import { anchorsOf, isKeptOut } from "./attachments";
import { flowLayout, type Size } from "./flowLayout";
import { frameAround, NODE_GAP, ROW_GAP } from "./groupLayout";
import { bounds, changed, clearRegion, isDownTree, isPinned, liveNodes, liveParent, rerouted, spawnTreeOf, underFrame, type IsDownRoot, type ParentOf } from "./spawnLayout";
import type { Point } from "./terminals";
import { isWire, sameFlags, standsUnder, withWireFlags, withWireForms, wireFlagsOf, type WireFlags } from "./wires";

/**
 * A family's group, laid out so that who belongs to whom reads at a glance (the user, 2026-12-17: "it's a mess and hard
 * to follow which is related to which"; the design they approved is the drawing "Final: all three together"):
 *
 * - the parent on the left, its quick note straight under it (the two are one thing: the user, 2026-12-20), then what it
 *   made (its boards, outputs and drawings);
 * - its sub-agents in one column on its right, theirs in the next column; what a sub-agent with none of its own made
 *   stands in a column right of it, as before (./agentWork.ts);
 * - the sub-agents that are finished folded into one strip at the bottom of the parent's column (`Folded`, @/canvas/strips),
 *   theirs with them, what they made right of it;
 * - one line per agent: a trunk from the parent, a branch to each sub-agent (./wires.ts `trunk`), a line down to what is
 *   under it (`under`), linked to it by hand or made by it (`hangsUnder`). Every other wire between them stays, and says
 *   what it says to the tools, without being drawn (./wireRest.ts).
 *
 * It is the flowchart of ./flowLayout.ts. What differs from ./spawnLayout.ts `layoutSpawnTree`, which lays out any other
 * tree: the work goes under its parent, the frame fits what it holds both ways, and a node keeps its place only where the
 * user put it (`standsByHand`), where that layout keeps any pin.
 *
 * Only a flowchart: not a group its own Arrange laid out, a mission's or a Manager's team, a Fleet's family, a folded
 * group nor a group of groups (`familyAt`). What else stands in the frame (another agent, the Decider, a shape the user
 * drew) is gone around. A family whose group its own Arrange laid out is a family all the same (`anyLayout`): its finished
 * agents stay in its strip (`withStripFormed`) and the lines that repeat another stay undrawn (./wireRest.ts), while
 * ./arrange.ts says where everything stands. Pure: elements in, elements out.
 */

/**
 * `customData` mark of a sub-agent, a board, an output or a drawing the user dragged inside its group: the family's
 * layout leaves it where they put it. A pin alone (`isPinned`) does not say so: the app writes pins too, on every
 * sub-agent of a group whose Arrange layout gives way (./spawnTree.ts `released`) and on one it keeps out from under the
 * lane (./spawn.ts). Those kept the user's group of 2026-12-17 in rows nobody had put there.
 */
const BY_HAND = "byHand";
/** `customData` key of a parent: its sub-agents in the order of their column, so one that comes back goes to its end and moves none. */
const COLUMN = "column";

export const isByHand = (element: ExcalidrawElement): boolean => element.customData?.[BY_HAND] === true;
export const byHandData = (customData: ExcalidrawElement["customData"]): Record<string, unknown> => ({ ...customData, [BY_HAND]: true });

/** `customData` of a node with nothing left of the place a drag, or another layout, gave it. */
export function placedByLayout(customData: ExcalidrawElement["customData"]): Record<string, unknown> {
  const { pinned: _pinned, downTree: _downTree, [BY_HAND]: _byHand, ...rest } = customData ?? {};
  return rest;
}

/** A sub-agent moved by less than this from where a layout put it was not given another place: half the air between two nodes. */
export const NUDGE = 16;
/** Off a line by rounding only. */
const EXACT = 1;

/** A family in a group: its parent, its frame, and the tree's nodes that stand in it, or come into it as they are laid out. */
export interface Family {
  rootId: string;
  frame: ExcalidrawElement;
  /** Every node laid out here, the parent included. */
  ids: ReadonlySet<string>;
  /** Each node's sub-agents among them, in scene order; a spawner that is closed or out of the group leaves them to the next one up. */
  children: Readonly<Record<string, readonly string[]>>;
  /** The layout its group's own Arrange gave it (./arrange.ts places it); null for one laid out here. */
  arranged: ArrangeLayout | null;
}

/**
 * The family `nodeId` belongs to when its group is laid out as one (see above), or, with `anyLayout`, whatever layout its
 * group's own Arrange gave it; null for any other node. A sub-agent the user took out of the group is not of it, nor what
 * stands with that one out of the frame.
 */
export function familyAt(elements: readonly ExcalidrawElement[], parentOf: ParentOf, nodeId: string, isDownRoot: IsDownRoot, anyLayout = false): Family | null {
  const tree = spawnTreeOf(elements, parentOf, nodeId);
  if (!tree || !tree.children[tree.rootId]) return null;
  const live = liveNodes(elements);
  const root = live.get(tree.rootId)!;
  const frame = root.frameId ? elements.find((e) => e.id === root.frameId && !e.isDeleted) : undefined;
  const info = frame ? groupInfoOf(frame) : null;
  if (!frame || !info || info.folded || heldOf(frame).length > 0) return null;
  const arranged = arrangedLayoutOf(frame);
  if (arranged && !anyLayout) return null;
  if (nodeKindOf(root) !== "terminal") return null;
  if ([...tree.ids].some((id) => isDownRoot(id) || isDownTree(live.get(id)))) return null;
  const ids = new Set([tree.rootId]);
  const children: Record<string, string[]> = {};
  const visit = (id: string, home: string, joined: boolean) => {
    for (const kid of tree.children[id] ?? []) {
      const e = live.get(kid)!;
      // One beside its spawner in no frame comes in; not one the user took out, or dragged out: it stays where they let it go.
      const here = e.frameId === frame.id || (joined && e.frameId === null && nodeKindOf(e) === "terminal" && !isKeptOut(e) && !isPinned(e) && !isByHand(e));
      if (here) {
        ids.add(kid);
        (children[home] ??= []).push(kid);
      }
      visit(kid, here ? kid : home, here);
    }
  };
  visit(tree.rootId, tree.rootId, true);
  if (!children[tree.rootId]) return null;
  // In scene order, whatever depth a closed spawner's sub-agents come from.
  const order = new Map([...live.keys()].map((id, i) => [id, i]));
  for (const kids of Object.values(children)) kids.sort((a, b) => order.get(a)! - order.get(b)!);
  return { rootId: tree.rootId, frame, ids, children, arranged };
}

/** Every family of the scene laid out as one, or, with `anyLayout`, in any layout of its group (`familyAt`), in scene order. */
export function familiesOf(elements: readonly ExcalidrawElement[], parentOf: ParentOf, isDownRoot: IsDownRoot, anyLayout = false): Family[] {
  const live = liveNodes(elements);
  const parents = new Map([...live.keys()].map((id) => [id, liveParent(id, parentOf, live)]));
  const spawners = new Set(parents.values());
  return [...live.keys()].flatMap((id) => {
    const family = parents.get(id) === null && spawners.has(id) && live.get(id)!.frameId ? familyAt(elements, parentOf, id, isDownRoot, anyLayout) : null;
    return family ? [family] : [];
  });
}

/**
 * The sub-agents among `members` (one family's) that stand where the user put them: marked so as they were dragged, or
 * pinned before that mark was written and in no line with the rest. The app pinned whole rows: a pinned one level with
 * another pinned one (within NUDGE, a row nudged by hand is still a row), or exactly in line with any, was put there by a
 * layout, not by the user.
 */
export function standsByHand(members: readonly ExcalidrawElement[]): Set<string> {
  const inLine = (a: ExcalidrawElement, b: ExcalidrawElement) => {
    const off = Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
    return off <= (isPinned(b) ? NUDGE : EXACT);
  };
  return new Set(members.filter((m) => isByHand(m) || (isPinned(m) && !members.some((other) => other !== m && inLine(m, other)))).map((m) => m.id));
}

/** A thing an agent made that its layout moves with it: a node, or a drawing as one box. */
export interface Work {
  /** The elements it is: a node's, or every one of a drawing's. */
  elements: readonly ExcalidrawElement[];
  box: Rect;
}

/** What stands with a node, and the box of them all: where the node sits in it, and each thing's place from the node's corner. */
interface Print {
  size: Size;
  offset: Point;
  work: { item: Work; at: Point }[];
  /** The quick notes that go under it, each with its place. */
  notes: { note: ExcalidrawElement; at: Point }[];
}

/** The sub-agents to fold in the family's strip, in its order: each with every sub-agent of its own that stands in the family's columns. */
export interface Folded {
  ids: readonly string[];
  open: boolean;
  /** The size each has as a terminal, kept on it for when it comes out (@/canvas/strips `FoldedIn`). */
  sizes: Readonly<Record<string, Size>>;
}

/** The strip's place in the flowchart: the last of the parent's sub-agents. */
const STRIP_ID = "strip";

/** Where the strip of `rootId` stands: where the first of its agents folded in already is; null when none is. */
function stripSpot(elements: readonly ExcalidrawElement[], rootId: string, ids: readonly string[]): Point | null {
  const here = new Set(ids);
  const first = elements.find((e) => !e.isDeleted && here.has(e.id) && foldedInOf(e)?.of === rootId);
  return first ? { x: first.x, y: first.y } : null;
}

const rectOf = (e: Rect): Rect => ({ x: e.x, y: e.y, width: e.width, height: e.height });
const away = (a: Point, b: Point) => Math.abs(a.x - b.x) > 0.5 || Math.abs(a.y - b.y) > 0.5;

/**
 * The agent of the family whose board, output or other node `e` is, standing in its group where the layout puts it; null for
 * anything else: an agent, a quick note, one the user put elsewhere by hand, one they locked.
 */
export function makerOf(e: ExcalidrawElement, family: Family, anchorOf: ReturnType<typeof anchorsOf>): string | null {
  const kind = e.isDeleted || e.frameId !== family.frame.id || family.ids.has(e.id) ? null : nodeKindOf(e);
  if (!kind || kind === "terminal" || kind === "fleet" || kind === "subagent" || isByHand(e) || lockedForGood(e)) return null;
  const attachment = anchorOf(e);
  return attachment && !attachment.beside && family.ids.has(attachment.anchor) ? attachment.anchor : null;
}

/**
 * Whether the line that joins `agent` to `item` goes straight down beside those to its own work: a parent of the family, and
 * a board, an output, a file or a git node that stands under it in the group, whoever made it or linked it. Out of its right
 * side, as any other link, it would split the family's one line down in two.
 */
export function hangsUnder(item: ExcalidrawElement, agent: ExcalidrawElement, family: Family): boolean {
  const kind = nodeKindOf(item);
  if (kind !== "kanban" && kind !== "output" && kind !== "file" && kind !== "git") return false;
  return !item.isDeleted && item.frameId === family.frame.id && (family.children[agent.id]?.length ?? 0) > 0 && standsUnder(agent, item);
}

/** What each agent of the family made that stands in its group with it, but for what the user put elsewhere by hand: boards and outputs, then drawings. */
function workOf(elements: readonly ExcalidrawElement[], family: Family): Map<string, Work[]> {
  const anchorOf = anchorsOf(elements);
  const made = new Map<string, Work[]>();
  const add = (agent: string, item: Work) => made.set(agent, [...(made.get(agent) ?? []), item]);
  for (const e of elements) {
    const agent = makerOf(e, family, anchorOf);
    if (agent) add(agent, { elements: [e], box: rectOf(e) });
  }
  for (const members of agentDrawings(elements).values()) {
    const author = drawingMarkOf(members[0])?.drawnBy;
    if (!author || !family.ids.has(author) || members.some((m) => m.frameId !== family.frame.id || lockedForGood(m) || isByHand(m))) continue;
    // The labels the user typed in its shapes carry no mark: they move with the shape that holds them.
    const ids = new Set(members.map((m) => m.id));
    const labels = elements.filter((e) => !e.isDeleted && e.type === "text" && !ids.has(e.id) && e.containerId !== null && ids.has(e.containerId));
    add(author, { elements: [...members, ...labels], box: boxOfElements(members) });
  }
  return made;
}

/**
 * A node with what it made: under it for a parent, its right side being its trunk's (its quick notes standing there come
 * straight under it, before what it made: no note is an item of that column); in a column right of it, under a note that
 * stands there, for one that opened no sub-agent.
 */
export function printOf(node: Size & { id: string }, isParent: boolean, work: readonly Work[], notes: readonly ExcalidrawElement[]): Print {
  const own = { x: 0, y: 0, width: node.width, height: node.height };
  const boxes: Rect[] = [own];
  const standing = { ...own, id: node.id };
  const spots = new Map(notes.map((note) => [note, { ...noteSpotFor(noteLinkOf(note)!, own), width: note.width, height: note.height }]));
  const beside = (r: Rect) => r.x + r.width > node.width && r.y < node.height;
  // Not one the user put somewhere: so marked (`NoteLink.byHand`), or, saved before that mark was written, apart from its host.
  const userPlaced = (n: ExcalidrawElement) => {
    const link = noteLinkOf(n)!;
    return link.byHand === true || (link.stacked !== true && standsApart(spots.get(n)!, own, notes.filter((o) => o !== n).map((o) => spots.get(o)!)));
  };
  const under = isParent ? notes.filter((n) => !userPlaced(n) && (beside(spots.get(n)!) || spots.get(n)!.y >= node.height)) : [];
  const kept = notes.filter((n) => !under.includes(n));
  const keptBoxes = notesStandingWith(standing, kept);
  boxes.push(...keptBoxes);
  const placed: Print["work"] = [];
  const noted: Print["notes"] = [];
  if (isParent) {
    let foot = node.height;
    const put = (size: Size, gap: number): Point => {
      const at = { x: 0, y: foot + gap };
      boxes.push({ ...at, width: size.width, height: size.height });
      foot = at.y + size.height;
      return at;
    };
    // As near it as a note beside it, its frieze of steps in between.
    under.forEach((note, i) => noted.push({ note, at: put(note, i === 0 ? TIMELINE_ROOM + NOTE_GAP : NOTE_GAP) }));
    for (const item of work) placed.push({ item, at: put(item.box, ROW_GAP) });
  } else if (work.length > 0) {
    const x = node.width + NODE_GAP;
    const width = Math.max(...work.map((w) => w.box.width));
    const heads = keptBoxes.filter((b) => b.x < x + width && b.x + b.width > x && b.y + b.height > 0);
    let y = heads.length > 0 ? Math.max(...heads.map((b) => b.y + b.height)) + ROW_GAP : 0;
    for (const item of work) {
      placed.push({ item, at: { x, y } });
      boxes.push({ x, y, width: item.box.width, height: item.box.height });
      y += item.box.height + ROW_GAP;
    }
  }
  const box = bounds(boxes);
  return { size: { width: box.width, height: box.height }, offset: { x: -box.x, y: -box.y }, work: placed, notes: noted };
}

/** `ids` in the order of their column: the ones it had, as they stood in it, then the others as they came. */
function inColumn(parent: ExcalidrawElement, ids: readonly string[]): string[] {
  const stored = parent.customData?.[COLUMN];
  const kept = Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string" && ids.includes(id)) : [];
  return [...kept, ...ids.filter((id) => !kept.includes(id))];
}

const sameList = (a: unknown, b: readonly string[]) => Array.isArray(a) && a.length === b.length && b.every((id, i) => a[i] === id);

/**
 * The scene with the family of `nodeId` laid out in its group (see the top of this file), the parent where it stands, the
 * frame fitted around what it holds. `yielding` names what the family does not go around: what makes room for the frame
 * once it has grown (./groupRoom.ts); `folded`, who is in its strip: the others are laid out as they stand, so one that
 * came out of it is given its size first (`unfolded`). Null when `nodeId` is of no such family, or when nothing changes:
 * laying it out twice changes nothing. `still` names agents that keep the place they have for now, whatever the column
 * would give them: the rest goes under the last of them.
 */
export function layoutFamily(
  elements: readonly ExcalidrawElement[],
  parentOf: ParentOf,
  nodeId: string,
  isDownRoot: IsDownRoot,
  yielding?: ReadonlySet<string>,
  folded: Folded | null = null,
  still: ReadonlySet<string> = new Set(),
): ExcalidrawElement[] | null {
  const family = familyAt(elements, parentOf, nodeId, isDownRoot);
  if (!family) return null;
  const { rootId, frame, ids } = family;
  const live = liveNodes(elements);
  const node = (id: string) => live.get(id)!;
  const inStrip = new Set(folded?.ids ?? []);
  // Those that stand on their own: in the columns, or where the user put them.
  const shown = [...ids].filter((id) => !inStrip.has(id));
  // Told from where all of them stand, the ones about to be folded too: a row is a row with them in it.
  const byHand = standsByHand([...ids].filter((id) => id !== rootId).map(node));
  const notes = notesByHost(elements);
  const work = workOf(elements, family);
  const childrenOf = (id: string) => inColumn(node(id), (family.children[id] ?? []).filter((kid) => !inStrip.has(kid)));
  // One whose sub-agents are all folded keeps what it made where it was: under it.
  const isParent = (id: string) => (family.children[id]?.length ?? 0) > 0;
  const prints = new Map(shown.map((id) => [id, printOf(node(id), isParent(id), work.get(id) ?? [], notes.get(id) ?? [])]));
  // The strip is as wide as the column it closes.
  const strip = folded && inStrip.size > 0 ? stripSize(childrenOf(rootId).filter((id) => !byHand.has(id)).map((id) => node(id).width), folded) : null;
  if (strip) prints.set(STRIP_ID, printOf({ id: STRIP_ID, ...strip }, false, [...inStrip].flatMap((id) => work.get(id) ?? []), []));
  // A strip the user dragged (@/canvas/strips `StripPlace`) stays where its agents stand, as one of them put there by hand
  // would; one that forms again, where it stood from the parent. Any other closes the parent's column.
  const place = strip ? stripPlaceOf(node(rootId)) : null;
  const stripAt = place ? (stripSpot(elements, rootId, folded!.ids) ?? { x: node(rootId).x + place.x, y: node(rootId).y + place.y }) : null;
  /** Where a node stands now, the strip one too. */
  const rectAt = (id: string): Rect => (id === STRIP_ID ? { ...stripAt!, ...strip! } : rectOf(node(id)));
  const printRect = (id: string): Rect => {
    const { size, offset } = prints.get(id)!;
    const { x, y } = rectAt(id);
    return { x: x - offset.x, y: y - offset.y, ...size };
  };

  // What the family goes around: whatever else stands there, and what the user put in its place.
  const carried = new Set<string>(ids);
  for (const items of work.values()) for (const item of items) for (const e of item.elements) carried.add(e.id);
  for (const id of ids) for (const note of notes.get(id) ?? []) carried.add(note.id);
  const ownNest = nestLinkOf(frame);
  const outside: Rect[] = elements
    .filter((e) => !e.isDeleted && !carried.has(e.id) && e.id !== frame.id && e.id !== ownNest && !yielding?.has(e.id) && (nodeKindOf(e) !== null || e.type === "frame"))
    .map(rectOf);
  for (const members of agentDrawings(elements).values()) if (!members.some((m) => carried.has(m.id))) outside.push(boxOfElements(members));

  const targets = new Map<string, Point>();
  const stays = (id: string) => byHand.has(id) || still.has(id);
  const starts = [rootId, ...shown.filter((id) => id !== rootId && stays(id)), ...(stripAt ? [STRIP_ID] : [])];
  const placed: Rect[] = starts.map(rectAt);
  // Each starting node stays; what it made and its sub-agents go around it, as one block each.
  const sizes = Object.fromEntries([...prints].map(([id, print]) => [id, print.size]));
  const shifts = new Map<string, Point>();
  for (const start of starts) {
    const print = prints.get(start)!;
    let box = rectAt(start);
    targets.set(start, { x: box.x, y: box.y });
    const made = [...print.work.map(({ item, at }) => ({ ...at, width: item.box.width, height: item.box.height })), ...print.notes.map(({ note, at }) => ({ ...at, width: note.width, height: note.height }))].map((r) => ({ ...r, x: r.x + box.x, y: r.y + box.y }));
    if (made.length > 0) {
      const block = bounds(made);
      const spot = clearRegion(block, [...outside, ...placed.filter((r) => r !== placed[starts.indexOf(start)])]);
      shifts.set(start, { x: spot.x - block.x, y: spot.y - block.y });
      placed.push({ ...block, ...spot });
      box = bounds([printRect(start), { ...block, ...spot }]);
    } else box = printRect(start);
    const walked = Object.fromEntries(shown.map((id) => [id, [...childrenOf(id).filter((kid) => !stays(kid)), ...(strip && !stripAt && id === rootId ? [STRIP_ID] : [])]]));
    const positions = flowLayout({ rootId: start, root: box, children: walked, sizes });
    positions.delete(start);
    if (positions.size === 0) continue;
    const block = bounds([...positions].map(([id, p]) => ({ ...p, ...sizes[id] })));
    // Under the ones of its column that keep their place.
    const above = still.size > 0 ? childrenOf(start).filter((id) => still.has(id) && !byHand.has(id)).map((id) => printRect(id)) : [];
    const spot = clearRegion({ ...block, y: Math.max(block.y, ...above.map((r) => r.y + r.height + ROW_GAP)) }, [...outside, ...placed]);
    for (const [id, p] of positions) {
      const { offset } = prints.get(id)!;
      targets.set(id, { x: p.x + spot.x - block.x + offset.x, y: p.y + spot.y - block.y + offset.y });
    }
    placed.push({ ...block, ...spot });
  }

  // The elements at their places, with what they made.
  const next = new Map<string, ExcalidrawElement>();
  const write = (e: ExcalidrawElement, fields: Partial<ExcalidrawElement>) => next.set(e.id, changed(next.get(e.id) ?? e, fields));
  const joining = new Set<string>();
  const underWork = new Map<string, string>();
  const join = (e: ExcalidrawElement) => {
    if (e.frameId !== null) return;
    joining.add(e.id);
    write(e, { frameId: frame.id });
  };
  for (const [id, at] of targets) {
    const print = prints.get(id)!;
    const shift = shifts.get(id) ?? { x: 0, y: 0 };
    for (const { item, at: place } of print.work) {
      const dx = at.x + place.x + shift.x - item.box.x;
      const dy = at.y + place.y + shift.y - item.box.y;
      if (id !== STRIP_ID && isParent(id) && item.elements.length === 1) underWork.set(item.elements[0].id, id);
      if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5) continue;
      for (const part of item.elements) write(part, { x: part.x + dx, y: part.y + dy });
    }
    if (id === STRIP_ID) {
      // Each folded agent at the strip's place and size, its quick notes with it: nothing of them shows, or takes the pointer.
      for (const kid of inStrip) {
        join(node(kid));
        for (const [e, fields] of inStripAt({ ...at, ...strip! }, node(kid), notes.get(kid) ?? [], rootId, folded!.sizes[kid])) write(e, fields);
      }
      continue;
    }
    const e = node(id);
    if (away(e, at)) write(e, at);
    join(e);
    let data = settledData(e, byHand.has(id), childrenOf(id), id === rootId && strip ? { ids: [...inStrip], ...(folded!.open ? { open: true as const } : {}) } : null);
    // Where the strip the user placed stands from the parent: kept up to date, for when it forms again.
    const placed = id === rootId && stripAt ? { x: stripAt.x - at.x, y: stripAt.y - at.y } : null;
    const was = placed ? stripPlaceOf(e) : null;
    if (placed && (!was || away(was, placed))) data = withStripPlace(data ?? e.customData, placed);
    if (data) write(e, { customData: data });
    for (const { note, at: place } of print.notes) {
      const rect = { x: at.x + place.x + shift.x, y: at.y + place.y + shift.y, width: note.width, height: note.height };
      const link = { ...linkFor(id, rect, { ...at, width: e.width, height: e.height }), stacked: true as const };
      if (!sameLink(noteLinkOf(note), link)) write(note, { customData: withNoteLink(note.customData, link) });
      if (away(note, rect)) write(note, { x: rect.x, y: rect.y });
    }
  }

  const current = (e: ExcalidrawElement) => next.get(e.id) ?? e;
  const fitted = frameFitting(frame, elements.map(current));
  if (fitted) write(frame, fitted);

  // One line per agent: the trunk to each sub-agent the column holds, a line down to what is under its parent.
  let reflagged = false;
  const byId = new Map(elements.map((e) => [e.id, e]));
  const parentIn = new Map(Object.entries(family.children).flatMap(([id, kids]) => kids.map((kid) => [kid, id] as const)));
  const flagged = elements.map((e) => {
    if (next.has(e.id)) return next.get(e.id)!;
    if (e.isDeleted || e.type !== "arrow") return e;
    const { startBinding, endBinding, elbowed } = e as ExcalidrawArrowElement;
    if (!startBinding || !endBinding) return e;
    if (!isWire(e)) {
      // An elbow arrow the user drew follows its ends.
      const [from, to] = [byId.get(startBinding.elementId), byId.get(endBinding.elementId)];
      if (!elbowed || !from || !to || from.isDeleted || to.isDeleted || !(next.has(from.id) || next.has(to.id))) return e;
      return rerouted(e as ExcalidrawArrowElement, current(from), current(to), {});
    }
    const [start, end] = [startBinding.elementId, endBinding.elementId];
    if (!ids.has(start) && !ids.has(end)) return e;
    // Into the strip, the parent's lines alone run on the trunk: it stands at the end of the parent's column. Not one the user put elsewhere.
    const opened = (parent: string, child: string) => parentIn.get(child) === parent && !byHand.has(child) && !inStrip.has(parent) && (!inStrip.has(child) || (parent === rootId && !stripAt));
    const hangs = (item: string, agent: string) => !inStrip.has(agent) && byId.has(item) && byId.has(agent) && hangsUnder(current(byId.get(item)!), current(byId.get(agent)!), family);
    const before = wireFlagsOf(e);
    const flags: WireFlags = {
      ...before,
      down: undefined,
      riser: undefined,
      trunk: opened(start, end) || opened(end, start),
      under: underWork.get(end) === start || underWork.get(start) === end || hangs(end, start) || hangs(start, end),
    };
    if (sameFlags(flags, before)) return e;
    reflagged = true;
    return changed(e, { customData: withWireFlags(e, flags) });
  });
  const touched = new Set([...ids, ...next.keys()]);
  const routed = withWireForms(flagged, (wire) => touched.has(wire.startBinding?.elementId ?? "") || touched.has(wire.endBinding?.elementId ?? ""));
  if (next.size === 0 && !reflagged && routed === flagged) return null;
  return [...settleNotes(joining.size > 0 ? underFrame(routed, joining, frame.id) : routed)];
}

/** A strip's size: as wide as the widest of `widths`, the agents it stands under, and as a terminal at least. */
function stripSize(widths: readonly number[], { ids, open }: Folded): Size {
  const width = Math.max(NODE_SIZE.terminal.width, ...widths);
  return { width, height: stripHeight(ids.length, open, width) };
}

/** What puts `agent` and its quick notes in the strip of `rootId` standing at `box`, the size of each kept on it: nothing for what is in it already. */
function inStripAt(box: Rect, agent: ExcalidrawElement, notes: readonly ExcalidrawElement[], rootId: string, size: Size): [ExcalidrawElement, Partial<ExcalidrawElement>][] {
  const put = (e: ExcalidrawElement, own: Size, data: ExcalidrawElement["customData"]): [ExcalidrawElement, Partial<ExcalidrawElement>][] =>
    sameBox(e, box) && e.locked && foldedInOf(e)?.of === rootId && data === e.customData ? [] : [[e, { ...box, locked: true, customData: withFoldedIn(data, { of: rootId, size: own }) }]];
  return [
    ...put(agent, size, settledData(agent, false, []) ?? agent.customData),
    ...notes.flatMap((note) => put(note, foldedInOf(note)?.size ?? { width: note.width, height: note.height }, note.customData)),
  ];
}

/**
 * `elements` with `folded` in the strip of a family whose group its own Arrange laid out (`Family.arranged`), and the
 * strip's mark on its parent, or taken off it (`folded` null): where the strip stood, or under the parent for a new one, until
 * the group's layout places it (./arrange.ts). Who comes out is out already (`unfolded`). The scene itself when it is so.
 */
export function withStripFormed(elements: readonly ExcalidrawElement[], family: Family, folded: Folded | null): readonly ExcalidrawElement[] {
  const { rootId, frame, ids } = family;
  const live = liveNodes(elements);
  const root = live.get(rootId)!;
  const next = new Map<string, ExcalidrawElement>();
  const write = (e: ExcalidrawElement, fields: Partial<ExcalidrawElement>) => next.set(e.id, changed(next.get(e.id) ?? e, fields));
  const mark = folded ? { ids: [...folded.ids], ...(folded.open ? { open: true as const } : {}) } : null;
  if (!sameStrip(stripMarkOf(root), mark)) write(root, { customData: withStripMark(root.customData, mark) });
  const joining = new Set<string>();
  if (folded) {
    const notes = notesByHost(elements);
    const shown = [...ids].filter((id) => id !== rootId && !folded.ids.includes(id)).map((id) => live.get(id)!.width);
    const box = { ...(stripSpot(elements, rootId, folded.ids) ?? { x: root.x, y: root.y + root.height + ROW_GAP }), ...stripSize(shown, folded) };
    for (const id of folded.ids) {
      const e = live.get(id)!;
      for (const [part, fields] of inStripAt(box, e, notes.get(id) ?? [], rootId, folded.sizes[id])) write(part, fields);
      if (e.frameId !== null) continue;
      joining.add(id);
      write(e, { frameId: frame.id });
    }
  }
  if (next.size === 0) return elements;
  const formed = elements.map((e) => next.get(e.id) ?? e);
  return joining.size > 0 ? underFrame(formed, joining, frame.id) : formed;
}

const sameBox = (a: Rect, b: Rect) => !away(a, b) && Math.abs(a.width - b.width) <= 0.5 && Math.abs(a.height - b.height) <= 0.5;

const sameStrip = (a: StripMark | null, b: StripMark | null) => a === b || (a !== null && b !== null && a.open === b.open && sameList(a.ids, b.ids));

/**
 * `elements` with each agent folded in the strip of `rootId`, but for those of `staying`, out of it: unlocked, at the size
 * `sizeOf` gives it (its card's; null for one that is a terminal again, which takes the size it had as one: an undo may
 * have put the strip's back on it), its quick notes beside it again at theirs (a layout that reads their boxes would else
 * make no room for them). Where they go is the layout's to say. The scene itself when none comes out.
 */
export function unfolded(elements: readonly ExcalidrawElement[], rootId: string, staying: ReadonlySet<string>, sizeOf: (nodeId: string) => Size | null): readonly ExcalidrawElement[] {
  const out = new Set(elements.filter((e) => foldedInOf(e)?.of === rootId && nodeKindOf(e) === "terminal" && !staying.has(e.id)).map((e) => e.id));
  if (out.size === 0) return elements;
  const apart = elements.map((e) => {
    const mark = foldedInOf(e);
    if (mark?.of !== rootId) return e;
    if (out.has(e.id)) return changed(e, { ...(sizeOf(e.id) ?? mark.size), locked: false, customData: withFoldedIn(e.customData, null) });
    if (nodeKindOf(e) !== "note" || !out.has(noteLinkOf(e)?.of ?? "")) return e;
    return changed(e, { ...(mark.size ?? {}), locked: false, customData: withFoldedIn(e.customData, null) });
  });
  return settleNotes(apart);
}

/** A node's `customData` once laid out: no pin but the user's own, its column's order and its strip kept; null when it says so already. */
function settledData(e: ExcalidrawElement, byHand: boolean, column: readonly string[], strip: StripMark | null = null): Record<string, unknown> | null {
  const { pinned: _pinned, [BY_HAND]: _byHand, [COLUMN]: _column, ...rest } = withStripMark(e.customData, strip);
  const marked = (byHand ? isPinned(e) && isByHand(e) : !isPinned(e) && !isByHand(e)) && sameStrip(stripMarkOf(e), strip);
  if (marked && (column.length > 0 ? sameList(e.customData?.[COLUMN], column) : e.customData?.[COLUMN] === undefined)) return null;
  return { ...rest, ...(byHand ? { pinned: true, [BY_HAND]: true } : {}), ...(column.length > 0 ? { [COLUMN]: [...column] } : {}) };
}

/**
 * The box the group's `frame` takes to fit what it holds in `elements` (its nodes, their quick notes standing with them,
 * its drawings), the grid's padding around them: smaller as well as larger. Null when it fits.
 */
export function frameFitting(frame: ExcalidrawElement, elements: readonly ExcalidrawElement[]): Rect | null {
  const held = elements.filter((e) => !e.isDeleted && e.frameId === frame.id && !isWire(e));
  if (held.length === 0) return null;
  const byHost = notesByHost(elements);
  const boxes = held.flatMap((e) => [boxOf(e), ...(nodeKindOf(e) !== null ? notesStandingWith(e, byHost.get(e.id) ?? []) : [])]);
  const fit = frameAround(boxes);
  return (["x", "y", "width", "height"] as const).some((side) => Math.abs(fit[side] - frame[side]) > 0.5) ? fit : null;
}
