import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { agentDrawings, drawingIdOf, drawingMarkOf } from "@/canvas/drawings";
import { arrangedLayoutOf, arrangedOrderOf, groupInfoOf, withArrangedLayout, type Rect } from "@/canvas/groups";
import { nestFrameAround, nestIdsOf, nestsOf } from "@/canvas/nests";
import { nodeKindOf } from "@/canvas/nodeElement";
import { foldedInOf, stripPlaceOf, withStripPlace } from "@/canvas/strips";
import { settleNotes } from "@/nodes/note/link";
import { boxOf, containerOf, endsOf, followedArrow } from "./arrangeDrawings";
import { columnHeightsOf, DEFAULT_ARRANGE_LAYOUT, perRowOf, type ArrangeLayout } from "./arrangeLayout";
import { apartMade, roomMade } from "./arrangeRoom";
import { treesLaidBack, treesLaidDown, treesOf, wireParents } from "./arrangeTree";
import { isKeptOut, strandedItems, type Attachment } from "./attachments";
import { byHandData, isByHand } from "./familyLayout";
import { gatheredForArrange } from "./groupGather";
import { COLUMN_GAP, FAR, freeSpot, GROUP_GAP, MAX_ROWS, NODE_GAP, overlap, PADDING, PADDING_BOTTOM, PADDING_TOP, ROW_GAP } from "./groupLayout";
import { isDownTree, isPinned, type ParentOf } from "./spawnLayout";
import type { Point } from "./terminals";
import { isWire } from "./wires";

/**
 * "Arrange" (and Auto-arrange): the canvas laid out in a tidy grid.
 *
 * What moves as one block: a frame (a group, or a frame drawn by hand) with
 * everything in it, a frame drawn by hand inside a group's frame being one of
 * the group's members; a spawn tree (agents that opened agents) as it stands,
 * its flowchart kept; any other node alone. What belongs to a block goes with
 * it: an item attached to one of its nodes (./attachments.ts), a drawing in an
 * Excalidraw group with one of them. The blocks keep their reading order (top
 * to bottom, then left to right, as they stood), are packed in rows whose width
 * gives the whole about the view's shape, and start where the first of them
 * started. Minimized terminals are tabs: they gather in rows of their own under
 * the rest. Other drawings outside a frame stay where they are (the user's
 * Arrange has gathered the agents' in their groups by then: ./workGather.ts);
 * an arrow bound to something that moved follows it.
 *
 * Inside a group, every member is laid out again (`tidyGroup`) and the frame
 * fits them. The outputs and boards its agents made that stand outside every
 * frame, but for one the user took out of its agent's frame, are members first:
 * each is put beside its agent (`strandedTakenIn`), in the group's Arrange, the
 * canvas's and Auto-arrange's alike. Pieces that hold a node take the group's grid (columns of
 * MAX_ROWS, each as wide as its widest piece); the drawings go in rows under
 * it, the tabs under them (in the group's own Arrange, a piece of its grid like
 * the others, in the order it keeps). A folded group is left as it is (its terminals are
 * hidden), and so is one whose spawn tree reaches out of its frame (the
 * flowchart wins). A group's Arrange (the group alone) tidies it where it
 * stands, each of its agents a piece of its own (the family an "X's
 * sub-agents" group holds would else be one piece, the same in every layout),
 * the group keeping that layout for the next sub-agent, close, expand or minimize (./spawnTree.ts). When
 * its frame, grown by a layout that changes its shape, now covers blocks left out, those move out of its
 * way, right or down, whole (./arrangeRoom.ts). A selection is laid out from the corner of where its blocks
 * stood, or, where it would cover what it leaves out, in the free place nearest: nothing else moves. Pure: the
 * caller writes the scene.
 *
 * Several picked in a group, and not all of it (the user, 2026-12-30: "should only arrange the selected and its connected
 * nodes and not all"): they are laid out inside their frame, from the corner of where they stood or in the free place
 * nearest it, with what hangs from them (`pickedWith`); every other member stays exactly where it is, and the frame only
 * grows, to hold them (`arrangePicked`). Picked in several groups, or in a group and outside one: each lot where it
 * stands (`splitSelection`). All of a group picked is the group.
 *
 * That is the `grid` layout, the default. The others (./arrangeLayout.ts) keep
 * all of the above but the shape: the blocks go in one row, in one column, or
 * N to a row, whatever the view's shape; a group's grid is one row, one column
 * or N columns. The tabs still gather in rows under the rest.
 *
 * What an agent made is a node of its own in every layout but the tree (the user, 2026-12-18: "quick notes stay near
 * terminals but all the other nodes need to adhere to arrange settings"): its outputs, boards and any other node attached
 * to it, and its drawings (draw), each one box, take the group's grid as pieces of their own, right after their agent in
 * its order, and on the canvas are blocks of their own (`laidApart`). Kept with their agent as before: a quick note
 * (`beside`), what the user dragged in its group by hand (./familyLayout.ts `isByHand`), the work of an agent whose spawn
 * tree is laid out whole (a family's flowchart puts it under or beside its agent), and a mission's board, Manager and
 * Fleet, whose block keeps its shape. The tree keeps what an agent made with it, as the family's layout has it. The
 * user's own sketches go as before: in rows under a group's grid, and left where they are outside frames. The `tree` lays
 * each spawn tree out downward first, then hangs the blocks (in a group, its
 * pieces) under one another by their wires, the trees side by side
 * (./arrangeTree.ts). The user's Arrange in another layout lays the trees the
 * tree laid out downward back into their flowchart, their mark taken off, in
 * the same change (`clearTreeMarks`).
 *
 * A quick note and its terminal are one thing (the user, 2026-12-20: "quick notes should not count as an element it and
 * its agent are 1 component"): one cell, one block as big as both, the note where it stands from its terminal. It is no
 * item of its own: not in a count, a gap (`blockOf`) nor a selection (`readScene`).
 *
 * The finished agents of a family folded in its strip (@/canvas/strips) stay in it: no cell for any of them, the strip one
 * thing in a row of its own under the group's grid, or where the user dragged it since.
 */

export interface ArrangeInput {
  elements: readonly ExcalidrawElement[];
  /** Who spawned a node (spawn_agent), closed ones included. */
  parentOf: ParentOf;
  /** Whether a node is a minimized terminal (a tab). */
  isMinimized: (nodeId: string) => boolean;
  /** The element an item is attached to, which it moves with (./attachments.ts); none when absent. */
  attachedTo?: (element: ExcalidrawElement) => string | Attachment | null | undefined;
  /**
   * A selection to arrange instead of the whole canvas: nodes, frames and what a group holds (drawings outside groups are ignored).
   * One group, one member of it or all of them: that group is tidied inside. Several members of a group: those alone, the
   * rest of it left where it is. Several elements selected: their blocks alone, even when they make one block (it stays
   * where it stands) or none (nothing moves). A single element: the whole canvas (see `scope`).
   */
  only?: readonly string[];
  /** What is arranged: see `ArrangeScope`. `auto` when absent. */
  scope?: ArrangeScope;
  /** The shape of the layout (./arrangeLayout.ts): the grid when absent. */
  layout?: ArrangeLayout;
  /** Width over height the layout aims at: the view's. */
  aspect?: number;
  /** The scene box the user is looking at (./sceneView.ts): what stands in it never makes room for a group out of it (`makeRoom`). None when absent. */
  view?: Rect | null;
  /**
   * The user's Arrange, in a layout other than the tree: the spawn trees it arranges lose the tree's mark
   * (`isDownTree`), and those it tidies around are laid out as a flowchart again first (./arrangeTree.ts
   * `treesLaidBack`), so their next sub-agent keeps that shape. Auto-arrange leaves them as they stand: a group
   * arranged as a tree stays one.
   */
  clearTreeMarks?: boolean;
  /** A node whose tree lays out downward whatever the layout: a mission's Manager (`reflowSpawnTree`'s). */
  isDownRoot?: (nodeId: string) => boolean;
  /**
   * The spawn reflow's arrange of a group its own Arrange laid out: its agents in the order kept on its frame
   * (`arrangedOrderOf`), a new one last, rather than read from where they stand, so one that expands and minimizes
   * again goes back to its place.
   */
  keepOrder?: boolean;
}

/**
 * - `auto`: the selection `only` when it holds several elements (however few blocks they make: never the whole canvas
 *   then), or lies in one group; else, nothing or a single element selected, the whole canvas.
 * - `canvas`: the whole canvas, whatever is selected.
 * - `selection`: the selection only, never the whole canvas; nothing selected, nothing moves.
 */
export type ArrangeScope = "auto" | "canvas" | "selection";

/** The view's shape when none is given: a wide window. */
const DEFAULT_ASPECT = 16 / 10;

interface Block {
  /** Elements that move with it: its nodes and frames, whatever its frames hold, and the drawings joined to them. */
  ids: Set<string>;
  rect: Rect;
  /** A group, a frame, a tree or a node with what belongs to it, its quick notes aside: given more air around it than a lone node. */
  compound: boolean;
  /** Minimized terminals outside any frame (a lone one, or one with what is attached to it). */
  tab: boolean;
}

interface Placed<T> {
  item: T;
  x: number;
  y: number;
}

/** Between two blocks side by side: a group's gap beside a group, a frame, a tree or a node with what belongs to it; a node's between two lone nodes. */
const hGap = (a: Block, b: Block) => (a.compound || b.compound ? GROUP_GAP : NODE_GAP);
/** Between two rows of blocks: a group's gap when one of them holds more than a lone node, else the frieze and air under a terminal. */
const vGap = (above: readonly Block[], below: readonly Block[]) => ([...above, ...below].some((b) => b.compound) ? GROUP_GAP : ROW_GAP);

const rectOf = (e: Rect): Rect => ({ x: e.x, y: e.y, width: e.width, height: e.height });

function boundsOf(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y };
}

/**
 * Reading order: rows top to bottom, each left to right. An item joins the row
 * when its top is above the middle of the row's first item, so a laid-out grid
 * reads back in the order it was laid out (arranging twice moves nothing).
 */
export function readingOrder<T>(items: readonly T[], rect: (item: T) => Rect): T[] {
  const byTop = [...items].sort((a, b) => rect(a).y - rect(b).y || rect(a).x - rect(b).x);
  const rows: T[][] = [];
  let line = -Infinity;
  for (const item of byTop) {
    const r = rect(item);
    if (rows.length > 0 && r.y < line) rows[rows.length - 1].push(item);
    else {
      rows.push([item]);
      line = r.y + r.height / 2;
    }
  }
  return rows.flatMap((row) => row.sort((a, b) => rect(a).x - rect(b).x));
}

/** Column order, a group's grid's: columns left to right, each top to bottom (`readingOrder` turned a quarter). */
export function columnOrder<T>(items: readonly T[], rect: (item: T) => Rect): T[] {
  const turned = (item: T): Rect => {
    const r = rect(item);
    return { x: r.y, y: r.x, width: r.height, height: r.width };
  };
  return readingOrder(items, turned);
}

/**
 * Items packed in rows no wider than `wrap` and of `perRow` items at most (a
 * row holds one item at least), tops aligned, `hGap` between two side by side,
 * `vGap` between two rows. The positions are relative to the layout's corner;
 * `width` and `height` its size.
 */
function shelves<T>(
  items: readonly T[],
  size: (item: T) => { width: number; height: number },
  wrap: number,
  hGap: (left: T, right: T) => number,
  vGap: (above: readonly T[], below: readonly T[]) => number,
  perRow = Infinity,
): { placed: Placed<T>[]; width: number; height: number } {
  const rows: T[][] = [];
  let rowWidth = 0;
  for (const item of items) {
    const row = rows[rows.length - 1];
    const gap = row ? hGap(row[row.length - 1], item) : 0;
    if (row && row.length < perRow && rowWidth + gap + size(item).width <= wrap) {
      row.push(item);
      rowWidth += gap + size(item).width;
    } else {
      rows.push([item]);
      rowWidth = size(item).width;
    }
  }
  const placed: Placed<T>[] = [];
  let y = 0;
  let width = 0;
  rows.forEach((row, i) => {
    let x = 0;
    row.forEach((item, j) => {
      if (j > 0) x += hGap(row[j - 1], item);
      placed.push({ item, x, y });
      x += size(item).width;
    });
    width = Math.max(width, x);
    y += Math.max(...row.map((item) => size(item).height));
    if (i < rows.length - 1) y += vGap(row, rows[i + 1]);
  });
  return { placed, width, height: y };
}

/**
 * The rows of `items` that a view of shape `aspect` shows at the largest zoom
 * (the whole layout in view): each width the first items would take side by
 * side is tried; the smaller area wins a tie.
 */
function bestShelves<T>(
  items: readonly T[],
  size: (item: T) => { width: number; height: number },
  aspect: number,
  hGap: (left: T, right: T) => number,
  vGap: (above: readonly T[], below: readonly T[]) => number,
): { placed: Placed<T>[]; width: number; height: number } {
  const wraps: number[] = [];
  let run = 0;
  items.forEach((item, i) => {
    run += (i > 0 ? hGap(items[i - 1], item) : 0) + size(item).width;
    wraps.push(run);
  });
  let best: ReturnType<typeof shelves<T>> | null = null;
  let bestScore = -Infinity;
  for (const wrap of wraps) {
    const layout = shelves(items, size, wrap, hGap, vGap);
    // The zoom at which a view `aspect` wide and 1 high holds it all.
    const score = Math.min(aspect / Math.max(layout.width, 1), 1 / Math.max(layout.height, 1));
    if (!best || score > bestScore * (1 + 1e-9) || (Math.abs(score - bestScore) <= bestScore * 1e-9 && layout.width * layout.height < best.width * best.height)) {
      best = layout;
      bestScore = score;
    }
  }
  return best ?? { placed: [], width: 0, height: 0 };
}

/** Each element's unit: an element and the ones joined to it (by a frame, a spawn, an attachment, an Excalidraw group…). */
class Units {
  private parent = new Map<string, string>();
  add(id: string) {
    if (!this.parent.has(id)) this.parent.set(id, id);
  }
  has(id: string | null | undefined): id is string {
    return typeof id === "string" && this.parent.has(id);
  }
  find(id: string): string {
    let root = id;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    // Path halving is not worth it for a canvas of a few hundred nodes.
    return root;
  }
  join(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

/** The live node `nodeId` hangs from: its spawner, or the nearest live one up the chain. */
function liveParentOf(nodeId: string, parentOf: ParentOf, live: ReadonlySet<string>): string | null {
  const seen = new Set([nodeId]);
  for (let up = parentOf(nodeId); up && !seen.has(up); up = parentOf(up)) {
    if (live.has(up)) return up;
    seen.add(up);
  }
  return null;
}

/** A node the user took out of its group (./attachments.ts `isKeptOut`), standing in no frame. */
const outOfGroup = (e: ExcalidrawElement | undefined) => e !== undefined && e.frameId === null && isKeptOut(e);

const within = (a: Rect, b: Rect) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.width <= b.x + b.width + 0.5 && a.y + a.height <= b.y + b.height + 0.5;

/**
 * Each frame drawn by hand that lies inside a group's frame, and that group
 * (the smallest, when several hold it). Excalidraw does not nest frames: such
 * a frame is one of the group's members all the same.
 */
function hostsOf(frames: readonly ExcalidrawElement[]): Map<string, string> {
  const groups = frames.filter((f) => groupInfoOf(f) !== null);
  const hosts = new Map<string, string>();
  for (const frame of frames) {
    if (groupInfoOf(frame)) continue;
    const around = groups.filter((g) => within(frame, g)).sort((a, b) => a.width * a.height - b.width * b.height);
    if (around.length > 0) hosts.set(frame.id, around[0].id);
  }
  return hosts;
}

/**
 * Whether a group's `kept` members (its frame's children but the wires) can be laid out: it holds something to move, and
 * none of its spawn trees reaches out of its frame, but for a sub-agent or a spawner the user took out of the group
 * (`isOut`: "Remove from group"), which the layout moves out from under the frame (`tidyGroup`).
 */
function layable(kept: readonly ExcalidrawElement[], nodeIds: ReadonlySet<string>, liveParent: (nodeId: string) => string | null, isOut: (nodeId: string) => boolean = () => false): boolean {
  if (kept.length === 0) return false;
  const inGroup = new Set(kept.map((m) => m.id));
  for (const id of nodeIds) {
    const parent = liveParent(id);
    if (parent && inGroup.has(id) !== inGroup.has(parent) && !isOut(inGroup.has(id) ? parent : id)) return false;
  }
  return true;
}

/**
 * `elements` with the outputs and boards of the agents in `frames` (the groups an arrange tidies) that stand in no
 * frame taken into their agent's frame: one a member of it, right of its agent (NODE_GAP, tops level), clear of what is
 * attached to that agent, and just under its frame in the order (Excalidraw keeps a frame above its children). The group's
 * layout then lays it out with its agent and fits the frame (`tidyGroup`): the frame is not grown here, so the room an
 * arrange makes is measured from where it stood. What it leaves out: one the user took out of the frame (`isKeptOut`), a
 * locked one (the user pinned it), a quick note, an item whose agent is no terminal of the frame, and every group Arrange
 * does not lay out (folded, or a spawn tree reaching out of it). Null when nothing is taken in.
 */
function strandedTakenIn(elements: readonly ExcalidrawElement[], reading: SceneReading, frames: readonly ExcalidrawElement[]): { elements: ExcalidrawElement[]; taken: Set<string> } | null {
  const { live, byId, nodeIds, liveParent, attachmentOf, groupFrameOf } = reading;
  // The terminals standing directly in each group that is laid out, and the group's id.
  const homeOf = new Map<string, string>();
  for (const frame of frames) {
    const info = groupInfoOf(frame);
    if (!info || info.folded) continue;
    const kept = live.filter((e) => e.id !== frame.id && groupFrameOf(e) === frame.id && !isWire(e));
    if (!layable(kept, nodeIds, liveParent, (id) => outOfGroup(byId.get(id)))) continue;
    for (const m of kept) if (m.frameId === frame.id && nodeKindOf(m) === "terminal") homeOf.set(m.id, frame.id);
  }
  if (homeOf.size === 0) return null;
  const stranded = strandedItems(live, new Set(homeOf.keys()), attachmentOf).filter((e) => !e.locked);
  if (stranded.length === 0) return null;
  const strandedIds = new Set(stranded.map((e) => e.id));
  // What stands beside each agent already: its items in the frame and its quick notes, which the spot must clear.
  const aside = new Map<string, Rect[]>();
  for (const e of live) {
    const attachment = attachmentOf(e);
    const home = attachment && homeOf.get(attachment.anchor);
    if (!attachment || !home || strandedIds.has(e.id) || (e.frameId !== home && attachment.beside !== true)) continue;
    aside.set(attachment.anchor, [...(aside.get(attachment.anchor) ?? []), boxOf(e)]);
  }
  const spots = new Map<string, { x: number; y: number; frameId: string }>();
  for (const item of stranded) {
    const agent = byId.get(attachmentOf(item)!.anchor)!;
    const beside = { x: agent.x + agent.width + NODE_GAP, y: agent.y, width: item.width, height: item.height };
    const spot = freeSpot(beside, aside.get(agent.id) ?? []);
    aside.set(agent.id, [...(aside.get(agent.id) ?? []), spot]);
    spots.set(item.id, { x: spot.x, y: spot.y, frameId: homeOf.get(agent.id)! });
  }
  const inFrame = new Map<string, ExcalidrawElement[]>();
  const rest: ExcalidrawElement[] = [];
  for (const e of elements) {
    const to = spots.get(e.id);
    if (!to) {
      rest.push(e);
      continue;
    }
    inFrame.set(to.frameId, [...(inFrame.get(to.frameId) ?? []), changed(e, to)]);
  }
  const next = rest.flatMap((e) => [...(inFrame.get(e.id) ?? []), e]);
  return { elements: next, taken: strandedIds };
}

/** What `tidyGroup` reads of the scene. */
interface GroupScene {
  live: readonly ExcalidrawElement[];
  byId: ReadonlyMap<string, ExcalidrawElement>;
  nodeIds: ReadonlySet<string>;
  isMinimized: (nodeId: string) => boolean;
  liveParent: (nodeId: string) => string | null;
  attachmentOf: (element: ExcalidrawElement) => Attachment | null;
  /** Whether an element lies in no frame. */
  loose: (element: ExcalidrawElement) => boolean;
  aspect: number;
  /** The shape of the group's grid. */
  layout: ArrangeLayout;
  /**
   * Whether a spawned node is laid out with its spawner, its tree one piece (its flowchart, or the tree's downward shape,
   * kept); else it is a piece of its own, and the group keeps the layout (`arrangedLayoutOf`) for the spawn reflow.
   */
  withSpawner: (nodeId: string) => boolean;
  /** The group's own Arrange: its minimized agents follow the layout too, where they else gather in rows under it. */
  followsLayout: boolean;
  /** A strip the user dragged stays where they put it: not in their own Arrange, which places everything. */
  keepsStripPlaces: boolean;
  /** The members to lay out (`pickedWith`), the others left where they stand; all of them when absent. `outside`: what stands around the group. */
  picked?: { ids: ReadonlySet<string>; outside: readonly Rect[] };
}

/** Members of a group laid out together, and the room they take. */
interface Piece {
  elements: ExcalidrawElement[];
  box: Rect;
}

/**
 * A group's members laid out again and its frame fitted to them; the arrows
 * left to follow their ends (they join two pieces, or a piece and something
 * outside). Null when it holds nothing to move, or when one of its spawn trees
 * reaches out of its frame.
 *
 * Its pieces: a spawn tree whole (its flowchart kept; in the group's own
 * Arrange, each of its nodes apart, see `withSpawner`, hung under its spawner
 * in the tree), a node with what is
 * attached to it and the drawings its agent drew, an Excalidraw group whole, a shape with its label, drawings
 * joined by arrows (a diagram) whole, a frame drawn by hand with what it holds,
 * an arrow bound at one end with that end; else each member alone. The pieces
 * that hold a node not minimized take the group's grid: top to bottom, a new
 * column to the right after MAX_ROWS (the grid layout's; the others make one
 * row, one column or N columns), each column as wide as its widest piece.
 * The drawings go in rows under it, as wide as it; the tabs in rows under them,
 * but in the group's own Arrange (`followsLayout`): there a minimized agent is a
 * piece of the grid like any other, and the spawn reflow keeps their `order`.
 * The agents folded in a strip are one piece, right under the grid.
 * What is attached to a member but lies outside the frame stays outside and
 * moves with the side of the frame it stands by, or, kept `beside` its anchor
 * (a quick note), it is laid out with it; but an output or a board of one of
 * its terminals that stands in no frame is taken into the group before the
 * layout (`strandedTakenIn`), unless the user took it out (`isKeptOut`).
 *
 * With `picked`, the pieces that hold one of those alone, from the corner of where they stood, or where there is room
 * (`spotInFrame`): the others stay, and the frame grows if it has to, never shrinks.
 */
function tidyGroup(
  frame: ExcalidrawElement,
  members: readonly ExcalidrawElement[],
  scene: GroupScene,
  order: readonly string[] | null = null,
): { targets: Map<string, Rect>; followers: Set<string>; apart: Set<string>; order: string[] } | null {
  const { byId, nodeIds, isMinimized, liveParent, attachmentOf } = scene;
  const anchorOf = (e: ExcalidrawElement) => attachmentOf(e)?.anchor ?? null;
  // Wires are routed again between their ends once these stand where they go.
  const kept = members.filter((m) => !isWire(m));
  const { picked } = scene;
  if (!picked && !layable(kept, nodeIds, liveParent, (id) => outOfGroup(byId.get(id)))) return null;
  const inGroup = new Set(kept.map((m) => m.id));
  // Outside the frame, kept beside a member: laid out with it, the grid making room for it, still no member of the frame.
  const besides = scene.live.filter((e) => {
    if (inGroup.has(e.id) || e.id === frame.id || e.type === "frame" || !scene.loose(e)) return false;
    const attachment = attachmentOf(e);
    return attachment?.beside === true && inGroup.has(attachment.anchor);
  });
  const own = [...kept, ...besides];
  const ownIds = new Set(own.map((m) => m.id));
  // The sub-agents laid out apart from their spawner: each its own piece.
  const isApart = (id: string) => nodeIds.has(id) && liveParent(id) !== null && !scene.withSpawner(id);
  const apart = new Set(kept.filter((m) => isApart(m.id)).map((m) => m.id));

  // Arrows bound at both ends (outside an Excalidraw group): placed with their ends when one piece holds both, else following them.
  const links = own.filter((m) => {
    const { start, end } = endsOf(m);
    return start !== null && end !== null && (m.groupIds ?? []).length === 0;
  });
  const linkIds = new Set(links.map((l) => l.id));
  const pieces = new Units();
  const placed = own.filter((m) => !linkIds.has(m.id) && !linkIds.has(containerOf(m) ?? ""));
  for (const m of placed) pieces.add(m.id);
  // The agents laid out with a spawner or a sub-agent of theirs, their tree one piece: their work stays with them.
  const inTree = new Set<string>();
  for (const m of placed) {
    const parent = nodeIds.has(m.id) && !isApart(m.id) ? liveParent(m.id) : null;
    if (parent && pieces.has(parent)) inTree.add(m.id).add(parent);
  }
  const apartFrom = laidApart(scene.layout, byId, (id) => inTree.has(id));
  const drawnGroups = new Map<string, string[]>();
  for (const m of placed) {
    const container = containerOf(m);
    if (pieces.has(container)) pieces.join(m.id, container);
    if (pieces.has(m.frameId)) pieces.join(m.id, m.frameId);
    const parent = nodeIds.has(m.id) && !isApart(m.id) ? liveParent(m.id) : null;
    if (pieces.has(parent)) pieces.join(m.id, parent);
    const attachment = attachmentOf(m);
    if (attachment && pieces.has(attachment.anchor) && !(nodeIds.has(m.id) && apartFrom(m, attachment))) pieces.join(m.id, attachment.anchor);
    // An agent's drawing (draw) is a piece of its own, as its output is (`laidApart`); in the tree it goes with its agent.
    const author = drawingIdOf(m) ? (drawingMarkOf(m)?.drawnBy ?? null) : null;
    if (author && nodeIds.has(author) && pieces.has(author) && !apartFrom(m, { anchor: author })) pieces.join(m.id, author);
    const { start, end } = endsOf(m);
    if ((start === null) !== (end === null) && pieces.has(start ?? end)) pieces.join(m.id, (start ?? end)!);
    for (const g of m.groupIds ?? []) drawnGroups.set(g, [...(drawnGroups.get(g) ?? []), m.id]);
  }
  for (const ids of drawnGroups.values()) for (const id of ids.slice(1)) pieces.join(id, ids[0]);
  // The agents folded in a strip stand in one place: one piece, their quick notes with them.
  const strips = new Map<string, string>();
  for (const m of placed) {
    const of = foldedInOf(m)?.of;
    if (of === undefined || !isApart(m.id)) continue;
    if (strips.has(of)) pieces.join(m.id, strips.get(of)!);
    else strips.set(of, m.id);
  }
  // Drawings joined by an arrow are a diagram: kept whole.
  const drawing = (id: string | null): id is string => pieces.has(id) && !nodeIds.has(id) && byId.get(id)?.type !== "frame";
  for (const link of links) {
    const { start, end } = endsOf(link);
    if (drawing(start) && drawing(end)) pieces.join(start, end);
  }
  const followers = new Set<string>();
  for (const link of links) {
    const { start, end } = endsOf(link);
    if (pieces.has(start) && pieces.has(end) && pieces.find(start) === pieces.find(end)) {
      pieces.add(link.id);
      pieces.join(link.id, start);
    } else followers.add(link.id);
  }
  // A placed arrow's label goes with it (a follower's follows it, see arrangedElements).
  for (const m of own) {
    const container = containerOf(m);
    if (container && linkIds.has(container) && pieces.has(container)) {
      pieces.add(m.id);
      pieces.join(m.id, container);
    }
  }

  const grouped = new Map<string, ExcalidrawElement[]>();
  for (const m of own) {
    if (!pieces.has(m.id)) continue;
    const root = pieces.find(m.id);
    grouped.set(root, [...(grouped.get(root) ?? []), m]);
  }
  const standing: Piece[] = [...grouped.values()].map((elements) => ({ elements, box: boundsOf(elements.map(boxOf)) }));
  const isPicked = (p: Piece) => !picked || p.elements.some((e) => picked.ids.has(e.id));
  const all = standing.filter(isPicked);
  if (all.length === 0) return null;
  // Its nodes, not counting what is attached to another of them (a note beside a minimized terminal is a tab's).
  const nodesOf = (p: Piece) => hostsIn(p.elements, nodeIds, anchorOf);
  const boxOfPiece = (p: Piece) => p.box;
  // The grid fills column by column: read back that way, a tidy group stays as it is. The tree's rows read row by row.
  // In the group's own Arrange, a minimized agent is a piece of the grid like any other (one row, one column, N
  // columns, under its spawner in the tree); else the tabs gather in rows under the rest.
  const tree = scene.layout === "tree";
  // An agent's drawing laid out apart is one box of the grid, as a node is (`laidApart`); the user's sketches go in rows under it.
  const drawingOf = (p: Piece) => (nodesOf(p).length === 0 ? (p.elements.map(drawingIdOf).find((id) => id !== null) ?? null) : null);
  const stripRoots = new Map([...strips].map(([rootId, id]) => [pieces.find(id), rootId]));
  const stripOf = (p: Piece) => stripRoots.get(pieces.find(p.elements[0].id)) ?? null;
  const inGrid = (p: Piece) => stripOf(p) === null && (nodesOf(p).length > 0 ? scene.followsLayout || nodesOf(p).some((n) => !isMinimized(n.id)) : !tree && drawingOf(p) !== null);
  const keyOf = (p: Piece) => nodesOf(p)[0]?.id ?? drawingOf(p) ?? "";
  const read = (tree ? readingOrder : columnOrder)(all.filter(inGrid), boxOfPiece);
  // What an agent made, right after it (`afterTheirAgents`); in the order the group kept, for the spawn reflow: a new agent last.
  const pieceHolding = new Map(all.flatMap((piece) => piece.elements.map((e) => [e.id, piece] as const)));
  const agentPieceOf = (p: Piece): Piece | undefined => {
    const agent = workAgentOf(p.elements, nodesOf(p), apartFrom, attachmentOf);
    return agent ? pieceHolding.get(agent) : undefined;
  };
  const grid = afterTheirAgents(order ? inOrder(read, keyOf, order) : read, agentPieceOf);
  const drawings = readingOrder(
    all.filter((p) => nodesOf(p).length === 0 && !inGrid(p)),
    boxOfPiece,
  );
  const tabs = readingOrder(
    all.filter((p) => nodesOf(p).length > 0 && !inGrid(p) && stripOf(p) === null),
    boxOfPiece,
  );
  const folded = all.filter((p) => stripOf(p) !== null);
  const placeOf = (p: Piece) => (scene.keepsStripPlaces ? stripPlaceOf(byId.get(stripOf(p)!)) : null);

  const at = new Map<Piece, Point>();
  const corner = picked ? boundsOf(all.map(boxOfPiece)) : { x: frame.x + PADDING, y: frame.y + PADDING_TOP };
  const left = corner.x;
  const top = corner.y;
  let width = 0;
  let bottom = top;
  // Each band starts under the one above it: its friezes, then air.
  const nextBand = () => (bottom > top ? bottom + ROW_GAP : top);

  // The tree: its pieces hung under one another by their wires, the trees side by side (./arrangeTree.ts).
  if (tree && grid.length > 0) {
    const pieceOf = new Map(grid.flatMap((piece) => piece.elements.map((e) => [e.id, piece] as const)));
    const parents = withSpawners(
      grid,
      wireParents(grid, (id) => pieceOf.get(id), scene.live, (id) => nodeIds.has(id) && liveParent(id) !== null),
      (piece) => {
        // A sub-agent laid out apart hangs under its spawner's piece, as the tree lays out a family.
        const node = nodesOf(piece).find((n) => isApart(n.id));
        const spawner = node && liveParent(node.id);
        return (spawner && pieceOf.get(spawner)) || undefined;
      },
    );
    const trees = treesOf(grid, parents, boxOfPiece);
    const packed = bestShelves(trees, (t) => t, scene.aspect, () => COLUMN_GAP, () => ROW_GAP);
    for (const { item: laid, x: tx, y: ty } of packed.placed) for (const [piece, p] of laid.placed) at.set(piece, { x: left + tx + p.x, y: top + ty + p.y });
    width = packed.width;
    bottom = top + packed.height;
  }

  // The group's grid: top to bottom, a new column to the right after MAX_ROWS (or as the layout cuts it: one row, one column, N columns).
  let x = left;
  let next = 0;
  for (const rows of tree ? [] : columnHeightsOf(grid.length, scene.layout, MAX_ROWS)) {
    const column = grid.slice(next, next + rows);
    next += rows;
    let y = top;
    column.forEach((piece, r) => {
      if (r > 0) y += ROW_GAP;
      at.set(piece, { x, y });
      y += piece.box.height;
    });
    bottom = Math.max(bottom, y);
    x += Math.max(...column.map((p) => p.box.width)) + COLUMN_GAP;
  }
  if (grid.length > 0 && !tree) width = x - COLUMN_GAP - left;

  // The strips in a row right under the grid, as wide as it: what closes the group, whatever its layout.
  const closing = folded.filter((p) => placeOf(p) === null);
  if (closing.length > 0) {
    const layout = shelves(closing, boxOfPiece, Math.max(width, ...closing.map((p) => p.box.width)), () => COLUMN_GAP, () => ROW_GAP);
    const bandTop = nextBand();
    for (const { item, x: px, y: py } of layout.placed) at.set(item, { x: left + px, y: bandTop + py });
    width = Math.max(width, layout.width);
    bottom = bandTop + layout.height;
  }

  // Its drawings in rows under the grid, as wide as it (alone, about the view's shape).
  if (drawings.length > 0) {
    const layout =
      width > 0
        ? shelves(drawings, boxOfPiece, Math.max(width, ...drawings.map((p) => p.box.width)), () => COLUMN_GAP, () => COLUMN_GAP)
        : bestShelves(drawings, boxOfPiece, scene.aspect, () => COLUMN_GAP, () => COLUMN_GAP);
    const bandTop = nextBand();
    for (const { item, x: px, y: py } of layout.placed) at.set(item, { x: left + px, y: bandTop + py });
    width = Math.max(width, layout.width);
    bottom = bandTop + layout.height;
  }

  // Its tabs in rows under the rest, as wide as it (or four tabs, alone).
  if (tabs.length > 0) {
    const tabWidth = Math.max(...tabs.map((t) => t.box.width));
    const wrap = width > 0 ? Math.max(width, tabWidth) : Math.min(tabs.length, MAX_ROWS) * (tabWidth + COLUMN_GAP) - COLUMN_GAP;
    const layout = shelves(tabs, boxOfPiece, wrap, () => COLUMN_GAP, () => ROW_GAP);
    const bandTop = nextBand();
    for (const { item, x: px, y: py } of layout.placed) at.set(item, { x: left + px, y: bandTop + py });
    width = Math.max(width, layout.width);
    bottom = bandTop + layout.height;
  }

  // The picked ones, whole, off the members left where they stand.
  let shift: Point = { x: 0, y: 0 };
  if (picked) {
    const spot = spotInFrame({ x: left, y: top, width, height: bottom - top }, frame, standing.filter((p) => !isPicked(p)).map(boxOfPiece), picked.outside);
    shift = { x: spot.x - left, y: spot.y - top };
    for (const [piece, to] of at) at.set(piece, { x: to.x + shift.x, y: to.y + shift.y });
  }

  // A strip the user dragged: where they put it from its parent, clear of the rest and inside the frame's padding.
  for (const piece of folded) {
    const place = placeOf(piece);
    const parent = place && all.find((p) => p.elements.some((e) => e.id === stripOf(piece)));
    if (!place || !parent) continue;
    const root = byId.get(stripOf(piece)!)!;
    const to = at.get(parent)!;
    const host = { x: to.x + root.x - parent.box.x, y: to.y + root.y - parent.box.y };
    const wanted = { x: Math.max(left, host.x + place.x), y: Math.max(top, host.y + place.y), width: piece.box.width, height: piece.box.height };
    const taken = [...at].map(([p, spot]) => ({ ...p.box, ...spot }));
    // Right of it or under it, never over the frame's left or top edge.
    const spot = freeSpot(wanted, [...taken, ...beforeCorner({ x: left, y: top })]);
    at.set(piece, { x: spot.x, y: spot.y });
    width = Math.max(width, spot.x + spot.width - left);
    bottom = Math.max(bottom, spot.y + spot.height);
  }

  const targets = new Map<string, Rect>();
  for (const [piece, to] of at) {
    const dx = to.x - piece.box.x;
    const dy = to.y - piece.box.y;
    for (const e of piece.elements) targets.set(e.id, { x: e.x + dx, y: e.y + dy, width: e.width, height: e.height });
  }
  const fitted = picked
    ? holding(frame, { x: left + shift.x, y: top + shift.y, width, height: bottom - top })
    : { x: frame.x, y: frame.y, width: 2 * PADDING + width, height: PADDING_TOP + (bottom - top) + PADDING_BOTTOM };
  targets.set(frame.id, fitted);

  // Attached to a member but outside the frame (not kept beside it): it stays outside, moved with the side of the frame it stands by.
  // One the frame now covers (the user took it out, "Remove from group", or the frame grew over it) goes out from under
  // it, right of it, where it stood across: under the frame, it read as one of the group.
  const relativeOut = (e: ExcalidrawElement) => nodeIds.has(e.id) && outOfGroup(e) && [...inGroup].some((m) => liveParent(m) === e.id || liveParent(e.id) === m);
  for (const e of scene.live) {
    if (ownIds.has(e.id) || e.id === frame.id || e.type === "frame" || !scene.loose(e)) continue;
    const anchor = anchorOf(e);
    const own = (anchor !== null && inGroup.has(anchor)) || relativeOut(e);
    if (!own) continue;
    const box = boxOf(e);
    if (overlap(box, fitted) > 0 && (nodeIds.has(e.id) && attachmentOf(e)?.beside !== true)) {
      targets.set(e.id, { ...rectOf(e), x: e.x + fitted.x + fitted.width + GROUP_GAP - box.x });
      continue;
    }
    if (!anchor || !inGroup.has(anchor)) continue;
    const dx = box.x >= frame.x + frame.width ? fitted.width - frame.width : 0;
    const dy = box.y >= frame.y + frame.height ? fitted.height - frame.height : 0;
    if (dx !== 0 || dy !== 0) targets.set(e.id, { ...rectOf(e), x: e.x + dx, y: e.y + dy });
  }
  return { targets, followers, apart, order: grid.map(keyOf) };
}

/** Where a lot arranged alone goes, whole: `wanted` when it covers none of the `others`, which stay, else the free place nearest it, out of `walls` too. */
const clearSpot = (wanted: Rect, others: readonly Rect[]): Rect => (others.some((o) => overlap(wanted, o) > 0) ? freeSpot(wanted, others) : wanted);

/** A group's frame grown to hold `lot`, its corner and its padding kept; never shrunk. */
const holding = (frame: Rect, lot: Rect): Rect => ({
  x: frame.x,
  y: frame.y,
  width: Math.max(frame.width, lot.x + lot.width + PADDING - frame.x),
  height: Math.max(frame.height, lot.y + lot.height + PADDING_BOTTOM - frame.y),
});

/**
 * Where `lot`, some members of the group `frame` arranged alone, goes: off the `others` of the group, and so that the frame,
 * grown to hold it, reaches nothing that stands `outside`, as only what is picked moves. The first of these with room: the
 * place nearest where the lot stood; one inside the frame as it is; one the frame grows down for; one it grows right for.
 * With none of them, the nearest: what the frame then covers makes room.
 */
function spotInFrame(lot: Rect, frame: Rect, others: readonly Rect[], outside: readonly Rect[]): Rect {
  const edge = { x: frame.x + PADDING, y: frame.y + PADDING_TOP };
  const end = { x: frame.x + frame.width - PADDING, y: frame.y + frame.height - PADDING_BOTTOM };
  const wanted = { ...lot, x: Math.max(lot.x, edge.x), y: Math.max(lot.y, edge.y) };
  const wide = (r: Rect): Rect => ({ x: r.x - NODE_GAP, y: r.y - NODE_GAP, width: r.width + 2 * NODE_GAP, height: r.height + 2 * NODE_GAP });
  const reaches = (spot: Rect) => outside.some((o) => overlap(wide(holding(frame, spot)), o) > overlap(wide(frame), o) + 0.5);
  const right = { x: end.x + NODE_GAP, y: edge.y - FAR, width: FAR, height: 2 * FAR };
  const under = { x: edge.x - FAR, y: end.y + ROW_GAP, width: 2 * FAR, height: FAR };
  const spotWith = (walls: readonly Rect[], maxX: number, maxY: number): Rect | null => {
    const fits = (r: Rect) => r.x >= edge.x - 0.5 && r.y >= edge.y - 0.5 && r.x + r.width <= maxX + 0.5 && r.y + r.height <= maxY + 0.5 && others.every((o) => overlap(r, o) === 0);
    if (fits(wanted)) return wanted;
    const spot = freeSpot(wanted, [...others, ...beforeCorner(edge), ...walls]);
    return fits(spot) ? spot : null;
  };
  const spots = [spotWith([], Infinity, Infinity), spotWith([right, under], end.x, end.y), spotWith([right], end.x, Infinity), spotWith([under], Infinity, end.y)].filter((spot) => spot !== null);
  return spots.find((spot) => !reaches(spot)) ?? spots[0] ?? wanted;
}

/** For `freeSpot`: all that lies left of `corner` or above it, a node's gap aside, where nothing goes. */
const beforeCorner = (corner: Point): Rect[] => [
  { x: corner.x - NODE_GAP - FAR, y: corner.y - FAR, width: FAR, height: 2 * FAR },
  { x: corner.x - FAR, y: corner.y - ROW_GAP - FAR, width: 2 * FAR, height: FAR },
];

/**
 * Whether a layout places `element`, attached to `attachment.anchor` (an output to its agent, a board to the agent that
 * opened it) or drawn by it (`{ anchor: drawnBy }`), as a node of its own rather than with its agent (see the top of this
 * file): in every layout but the tree, for the work of a terminal; never a quick note (`beside`, or any note), what the user dragged
 * in its group by hand (`isByHand`), the work of an agent whose spawn tree is laid out whole (`inTree`), nor what hangs
 * from something else than a terminal (a mission's board from its Fleet, its Manager from the board).
 */
function laidApart(layout: ArrangeLayout, byId: ReadonlyMap<string, ExcalidrawElement>, inTree: (agentId: string) => boolean) {
  return (element: ExcalidrawElement, attachment: Attachment): boolean => {
    if (layout === "tree" || attachment.beside === true || nodeKindOf(element) === "note" || isByHand(element) || inTree(attachment.anchor)) return false;
    const agent = byId.get(attachment.anchor);
    return agent !== undefined && nodeKindOf(agent) === "terminal";
  };
}

/** The agent whose work a piece or block is, when it is laid out apart from it (`laidApart`): one node attached to it, or a drawing it drew. */
function workAgentOf(
  elements: readonly ExcalidrawElement[],
  hosts: readonly ExcalidrawElement[],
  apart: (element: ExcalidrawElement, attachment: Attachment) => boolean,
  attachmentOf: (element: ExcalidrawElement) => Attachment | null,
): string | null {
  if (hosts.length === 1) {
    const attachment = attachmentOf(hosts[0]);
    return attachment && apart(hosts[0], attachment) ? attachment.anchor : null;
  }
  if (hosts.length > 0) return null;
  const drawn = elements.find((e) => drawingIdOf(e) !== null);
  const author = drawn ? drawingMarkOf(drawn)!.drawnBy : null;
  return drawn && author && apart(drawn, { anchor: author }) ? author : null;
}

/**
 * `items` with what each agent made right after it, in the order it came (`agentOf`: the item of its agent, when it is
 * work laid out apart); the rest as they came. What an agent made goes on where it stood when its agent is not among
 * them (minimized among the tabs, out of the group).
 */
function afterTheirAgents<T>(items: readonly T[], agentOf: (item: T) => T | undefined): T[] {
  const among = new Set(items);
  const after = new Map<T, T[]>();
  const first: T[] = [];
  for (const item of items) {
    const agent = agentOf(item);
    if (agent !== undefined && agent !== item && among.has(agent)) after.set(agent, [...(after.get(agent) ?? []), item]);
    else first.push(item);
  }
  if (after.size === 0) return [...items];
  const out: T[] = [];
  const seen = new Set<T>();
  const visit = (item: T) => {
    if (seen.has(item)) return;
    seen.add(item);
    out.push(item);
    for (const work of after.get(item) ?? []) visit(work);
  };
  first.forEach(visit);
  // An agent that is itself someone's work, round in a loop: as they came.
  for (const item of items) visit(item);
  return out;
}

/** `items` in `order` (by `key`), those it does not name after them, as they came. */
function inOrder<T>(items: readonly T[], key: (item: T) => string, order: readonly string[]): T[] {
  const rank = new Map(order.map((id, i) => [id, i]));
  const at = (item: T) => rank.get(key(item)) ?? Infinity;
  return [...items].sort((a, b) => (at(a) === at(b) ? 0 : at(a) < at(b) ? -1 : 1));
}

/**
 * Who hangs under whom in a group laid out as a tree: each piece under its spawner's (`spawnerOf`) first, else under the
 * one its wires name (`byWires`), never under its own descendant.
 */
function withSpawners<T>(items: readonly T[], byWires: ReadonlyMap<T, T>, spawnerOf: (item: T) => T | undefined): Map<T, T> {
  const parents = new Map<T, T>();
  const above = (item: T, other: T) => {
    const seen = new Set<T>();
    for (let up: T | undefined = item; up !== undefined && !seen.has(up); up = parents.get(up)) {
      if (up === other) return true;
      seen.add(up);
    }
    return false;
  };
  const hang = (child: T, parent: T | undefined) => {
    if (parent !== undefined && parent !== child && !parents.has(child) && !above(parent, child)) parents.set(child, parent);
  };
  for (const item of items) hang(item, spawnerOf(item));
  for (const [child, parent] of byWires) hang(child, parent);
  return parents;
}

/** The nodes of `elements` that are not attached to another of them: those that make it a grid's piece or a tab. */
function hostsIn(elements: readonly ExcalidrawElement[], nodeIds: ReadonlySet<string>, anchorOf: (e: ExcalidrawElement) => string | null): ExcalidrawElement[] {
  const ids = new Set(elements.map((e) => e.id));
  return elements.filter((e) => nodeIds.has(e.id) && !ids.has(anchorOf(e) ?? ""));
}

/** Whether `ancestorId` is up `nodeId`'s chain of live spawners. */
function hasAncestor(nodeId: string, ancestorId: string, liveParent: (nodeId: string) => string | null): boolean {
  const seen = new Set([nodeId]);
  for (let up = liveParent(nodeId); up && !seen.has(up); up = liveParent(up)) {
    if (up === ancestorId) return true;
    seen.add(up);
  }
  return false;
}

/** How much wider a group, a frame or a tree stands in the tree's rows on each side: a group's gap beside it, as on the grid. */
const COMPOUND_MARGIN = (GROUP_GAP - COLUMN_GAP) / 2;

/**
 * The canvas's blocks as the tree lays them out (./arrangeTree.ts): hung under
 * one another by their wires, each tree downward, the trees side by side in
 * rows packed to the view's shape, as the grid packs its blocks. Positions
 * relative to the layout's corner.
 */
function forest(blocks: readonly Block[], live: readonly ExcalidrawElement[], spawned: (nodeId: string) => boolean, aspect: number): { placed: Placed<Block>[]; width: number; height: number } {
  const blockOf = new Map(blocks.flatMap((block) => [...block.ids].map((id) => [id, block] as const)));
  const parents = wireParents(blocks, (id) => blockOf.get(id), live, spawned);
  const trees = treesOf(blocks, parents, (b) => b.rect, (b) => (b.compound ? COMPOUND_MARGIN : 0)).map((laid) => ({
    laid,
    block: { ids: new Set<string>(), rect: { x: 0, y: 0, width: laid.width, height: laid.height }, compound: laid.items.length > 1 || laid.items.some((b) => b.compound), tab: false },
  }));
  const packed = bestShelves(
    trees,
    (t) => t.block.rect,
    aspect,
    (a, b) => hGap(a.block, b.block),
    (above, below) => vGap(above.map((t) => t.block), below.map((t) => t.block)),
  );
  const placed = packed.placed.flatMap(({ item, x, y }) => item.laid.items.map((block) => ({ item: block, x: x + item.laid.placed.get(block)!.x, y: y + item.laid.placed.get(block)!.y })));
  return { placed, width: packed.width, height: packed.height };
}

const random = () => Math.floor(Math.random() * 2 ** 31);

/** `customData` without a pin: a node moved by hand that a group's layout places now. */
function withoutPin(customData: ExcalidrawElement["customData"]): ExcalidrawElement["customData"] {
  const { pinned: _pinned, ...rest } = customData ?? {};
  return rest;
}

/** `element` with `fields`, its version bumped as Excalidraw's newElementWith does (tests cannot load Excalidraw). */
function changed(element: ExcalidrawElement, fields: Partial<ExcalidrawElement>): ExcalidrawElement {
  return { ...element, ...fields, version: element.version + 1, versionNonce: random(), updated: Date.now() } as ExcalidrawElement;
}

const differs = (a: Rect, b: Rect) => Math.abs(a.x - b.x) > 0.5 || Math.abs(a.y - b.y) > 0.5 || Math.abs(a.width - b.width) > 0.5 || Math.abs(a.height - b.height) > 0.5;

/**
 * The scene arranged (see the top of this file), with the elements that moved
 * changed and every other one as it was; the ids of the nodes and frames that
 * moved, for their wires to be routed again. Null when nothing moves.
 */
export function arrangedElements(input: ArrangeInput): { elements: ExcalidrawElement[]; movedNodeIds: Set<string> } | null {
  const split = splitSelection(input);
  if (!split) return arrange(input, false);
  let elements = input.elements;
  const movedNodeIds = new Set<string>();
  const take = (result: ReturnType<typeof arrange>) => {
    if (!result) return;
    elements = result.elements;
    for (const id of result.movedNodeIds) movedNodeIds.add(id);
  };
  for (const [frameId, ids] of split.inGroups) take(arrangePicked({ ...input, elements }, frameId, ids));
  if (split.rest.length > 0) take(arrange({ ...input, elements, only: split.rest, scope: "selection" }, false));
  return elements === input.elements ? null : { elements: [...elements], movedNodeIds };
}

/**
 * `input.elements`, a change of `before` that grew group frames (an agent opened in the group, its spawn tree took more
 * room, an output or a board came in), with the blocks a grown frame now covers moved out of its way, right or down,
 * whole, as a group's Arrange makes room for the frame it grows (./arrangeRoom.ts): unrelated agents, other groups,
 * never left under it. Only what the growth reached moves; a folded group's frame pushes nothing. Null when nothing is
 * in its way. `back`: the frames grew up and left (./frameFit.ts, a member dragged across their top or left edge), and
 * what they reached moves up or left, whole, the same way mirrored. `input.view`: what the user is looking at stays, the
 * frame that grew out of view moving instead (`makeRoom`).
 */
export function roomForGroups(
  before: readonly ExcalidrawElement[],
  input: Pick<ArrangeInput, "elements" | "parentOf" | "isMinimized" | "attachedTo" | "view">,
  back = false,
): { elements: ExcalidrawElement[]; movedNodeIds: Set<string> } | null {
  const stood = new Map(before.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  // A new frame stood nowhere: whatever it covers, it grew into.
  const grew = (frame: ExcalidrawElement) => {
    const was = stood.get(frame.id);
    if (!was) return true;
    return frame.x < was.x - 0.5 || frame.y < was.y - 0.5 || frame.x + frame.width > was.x + was.width + 0.5 || frame.y + frame.height > was.y + was.height + 0.5;
  };
  // A nest's frame only follows its inner groups (./nests.ts): they make the room, and it is fitted around them after.
  const nestIds = nestIdsOf(input.elements);
  const grown = input.elements.filter((e) => !e.isDeleted && groupInfoOf(e) !== null && !groupInfoOf(e)!.folded && !nestIds.has(e.id) && grew(e));
  if (grown.length === 0) return null;
  const reading = readScene({ ...input, scope: "canvas" });
  const scope = new Set(grown.map((frame) => reading.unitOf(frame.id)));
  const was = (e: ExcalidrawElement): Rect => {
    const then = stood.get(e.id);
    return then ? boxOf(then) : e.type === "frame" ? { x: e.x, y: e.y, width: 0, height: 0 } : boxOf(e);
  };
  const targets = new Map<string, Rect>();
  makeRoom(reading, input.isMinimized, scope, targets, was, input.view ?? null, back);
  nestsFitted(reading, targets);
  return targets.size === 0 ? null : written(input.elements, reading, targets, new Set(), new Map());
}

/** The boxes of a block that say whether it is in view: its frames, whatever hangs on them elsewhere, else all it has. */
function shownBy(boxes: readonly ExcalidrawElement[]): readonly ExcalidrawElement[] {
  const frames = boxes.filter((b) => b.type === "frame");
  return frames.length > 0 ? frames : boxes;
}

/**
 * `input.elements` with no two group frames on each other: of two that overlap, one's block moves out of the other's
 * way, whole (its frame, its members, what goes with them), the shortest way, and what it then lands on moves on in turn
 * (./arrangeRoom.ts `apartMade`). Which one moves: the block `holds` ranks lower (it is given each block's ids and the boxes that show it, `shownBy`),
 * on a tie the later in reading order. Unlike `roomForGroups`, an overlap already there is undone: a group dragged onto
 * another, a frame resized over one, a scene loaded so. Not a nest's frame (it fits its inner groups, which are pulled
 * apart as any group is), nor a frame drawn by hand. Null when no two group frames overlap.
 */
export function groupsApart(
  input: Pick<ArrangeInput, "elements" | "parentOf" | "isMinimized" | "attachedTo">,
  holds: (ids: ReadonlySet<string>, boxes: readonly Rect[]) => number,
): { elements: ExcalidrawElement[]; movedNodeIds: Set<string> } | null {
  const nestIds = nestIdsOf(input.elements);
  const groups = input.elements.filter((e) => !e.isDeleted && e.type === "frame" && groupInfoOf(e) !== null && !nestIds.has(e.id));
  if (!groups.some((a, i) => groups.slice(i + 1).some((b) => overlap(a, b) > 1))) return null;
  const reading = readScene({ ...input, scope: "canvas" });
  const { byId, unitMembers, groupFrameOf, inFrame, unitOf } = reading;
  const groupIds = new Set(groups.map((g) => g.id));
  const { rectNow, boxNow, blockOf } = standingOf(reading, input.isMinimized, new Map());
  const units = readingOrder([...unitMembers.keys()], (unit) => blockOf(unit).rect);
  const bodies = units.map((unit) => {
    // A block's boxes: its frames, and what of it stands outside them (a frame covers what it holds).
    const boxes = (unitMembers.get(unit) ?? []).filter((m) => {
      const holder = groupFrameOf(m) ?? inFrame(m);
      return !holder || unitOf(holder) !== unit;
    });
    const block = blockOf(unit);
    return { ...block, boxes: boxes.map(boxNow), groups: boxes.map((b) => groupIds.has(b.id)), rank: holds(block.ids, shownBy(boxes).map(boxNow)) };
  });
  const shifts = apartMade(bodies, hGap, (above, below) => vGap([above], [below]));
  const targets = new Map<string, Rect>();
  bodies.forEach((body, i) => {
    const { x: dx, y: dy } = shifts[i];
    if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5) return;
    for (const id of body.ids) {
      const e = byId.get(id);
      if (!e) continue;
      const at = rectNow(e);
      targets.set(id, { ...at, x: at.x + dx, y: at.y + dy });
    }
  });
  nestsFitted(reading, targets);
  return targets.size === 0 ? null : written(input.elements, reading, targets, new Set(), new Map());
}

/**
 * The nodes and frames of `input.elements` in other blocks than the group `frameId`'s: what moves out of the way of its
 * frame as it grows (`roomForGroups`). Its members and what goes with them (their outputs, boards and quick notes,
 * outside the frame too) are in its block: those stay, and what the group lays out must go around them.
 */
export function outsideGroup(frameId: string, input: Pick<ArrangeInput, "elements" | "parentOf" | "isMinimized" | "attachedTo">): Set<string> {
  const { live, nodeIds, frameIds, units, unitOf } = readScene({ ...input, scope: "canvas" });
  if (!frameIds.has(frameId)) return new Set();
  const own = unitOf(frameId);
  return new Set(live.filter((e) => (nodeIds.has(e.id) || frameIds.has(e.id)) && units.has(e.id) && unitOf(e.id) !== own).map((e) => e.id));
}

/** `arrangedElements`; `treesLaid` once the tree's spawn trees are laid out downward (./arrangeTree.ts). */
/**
 * What an arrange reads of the scene before it lays anything out: its blocks (units), and which of them the selection
 * asks for (`scope`, tidied inside `insideOne` when the selection lies in one group). `laying`: an arrange's layout reads
 * it, where an agent's work is a block of its own (`laidApart`); the room a group makes (`roomForGroups`, `groupsApart`,
 * `outsideGroup`) moves it with its agent.
 */
function readScene(input: ArrangeInput, laying = false) {
  const { elements, parentOf } = input;
  const aspect = input.aspect && Number.isFinite(input.aspect) && input.aspect > 0 ? input.aspect : DEFAULT_ASPECT;
  const layout = input.layout ?? DEFAULT_ARRANGE_LAYOUT;
  const asked = input.scope ?? "auto";
  const live = elements.filter((e) => !e.isDeleted);
  const byId = new Map(live.map((e) => [e.id, e]));
  // A nest's frame (src/agents/nests.ts) is no block of its own, nor any element's frame: its inner groups are blocks,
  // kept together by the nest passes (`apartInNests`, `nestsFitted`, `arrangeNest`).
  const nests = nestsOf(live);
  const frames = live.filter((e) => e.type === "frame" && !nests.has(e.id));
  const frameIds = new Set(frames.map((f) => f.id));
  const nodes = live.filter((e) => nodeKindOf(e) !== null);
  const nodeIds = new Set(nodes.map((n) => n.id));
  const inFrame = (e: ExcalidrawElement) => (e.frameId && frameIds.has(e.frameId) ? e.frameId : null);
  const liveParent = (nodeId: string) => liveParentOf(nodeId, parentOf, nodeIds);
  const attachmentOf = (e: ExcalidrawElement): Attachment | null => {
    const found = input.attachedTo?.(e);
    const attachment = typeof found === "string" ? { anchor: found } : found;
    return attachment && attachment.anchor !== e.id && byId.has(attachment.anchor) ? attachment : null;
  };
  const anchorOf = (e: ExcalidrawElement) => attachmentOf(e)?.anchor ?? null;
  const hostOf = hostsOf(frames);
  /** The group an element is laid out in: its frame's, or the one around its frame drawn by hand. */
  const groupFrameOf = (e: ExcalidrawElement): string | null => {
    if (hostOf.has(e.id)) return hostOf.get(e.id)!;
    const frameId = inFrame(e);
    if (!frameId) return null;
    return groupInfoOf(byId.get(frameId)!) ? frameId : (hostOf.get(frameId) ?? null);
  };

  // Units: a frame with its nodes, a spawn tree, a node alone.
  const units = new Units();
  for (const e of [...frames, ...nodes]) units.add(e.id);
  for (const node of nodes) {
    const frameId = inFrame(node);
    if (frameId) units.join(node.id, frameId);
    const parent = liveParent(node.id);
    if (parent) units.join(node.id, parent);
  }
  for (const [frameId, hostId] of hostOf) units.join(frameId, hostId);
  // What an element moves with: itself when it is a unit's, else its frame; nothing for a drawing outside frames.
  const carrier = (e: ExcalidrawElement) => (units.has(e.id) ? e.id : inFrame(e));
  // Elements that go together: what holds a node or a frame joins its unit, drawings joined to it included; drawings alone stay put.
  const together = (members: readonly ExcalidrawElement[]) => {
    const carried = members.map(carrier);
    if (carried.every((c) => c === null)) return;
    const ids = members.map((m, i) => {
      const id = carried[i];
      if (id) return id;
      units.add(m.id);
      return m.id;
    });
    for (const id of ids.slice(1)) units.join(id, ids[0]);
  };
  // What an arrange lays out in a layout but the tree: an agent's work is a block of its own (`laidApart`), but for the work
  // of a spawn tree that stands outside frames, which moves whole; its drawings outside frames too, each one block, but
  // for one the user locked (the user's own sketches stay where they are).
  const spawners = new Set(nodes.map((n) => liveParent(n.id)).filter((id): id is string => id !== null));
  const looseTree = (id: string) => inFrame(byId.get(id)!) === null && (liveParent(id) !== null || spawners.has(id));
  const apart = laying ? laidApart(layout, byId, looseTree) : () => false;
  for (const e of live) {
    const attachment = attachmentOf(e);
    if (attachment && !(nodeIds.has(e.id) && apart(e, attachment))) together([e, byId.get(attachment.anchor)!]);
  }
  const drawingUnits = new Set<string>();
  if (laying && layout !== "tree") {
    for (const members of agentDrawings(live).values()) {
      if (members.some((m) => inFrame(m) !== null || m.locked)) continue;
      for (const m of members) {
        units.add(m.id);
        units.join(m.id, members[0].id);
        drawingUnits.add(m.id);
      }
    }
  }
  const drawnGroups = new Map<string, ExcalidrawElement[]>();
  for (const e of live) for (const g of e.groupIds ?? []) drawnGroups.set(g, [...(drawnGroups.get(g) ?? []), e]);
  for (const members of drawnGroups.values()) if (members.length > 1) together(members);

  const unitOf = (id: string) => units.find(id);
  const unitMembers = new Map<string, ExcalidrawElement[]>();
  for (const e of live) {
    if (!units.has(e.id)) continue;
    const unit = unitOf(e.id);
    unitMembers.set(unit, [...(unitMembers.get(unit) ?? []), e]);
  }

  // What is picked: a quick note is its terminal, the two one thing, however many of them the selection holds.
  const only = [
    ...new Set(
      (input.only ?? []).map((id) => {
        const attachment = byId.has(id) ? attachmentOf(byId.get(id)!) : null;
        return attachment?.beside ? attachment.anchor : id;
      }),
    ),
  ];
  // What to arrange: the selection's units, else all of them (the whole canvas asked for: all of them, whatever is selected).
  const selected = (asked === "canvas" ? [] : only).filter(
    (id) => nodeIds.has(id) || frameIds.has(id) || drawingUnits.has(id) || (byId.has(id) && groupFrameOf(byId.get(id)!) !== null),
  );
  const frameOfSelected = (id: string): string | null => {
    if (frameIds.has(id)) return hostOf.get(id) ?? id;
    const e = byId.get(id)!;
    return groupFrameOf(e) ?? inFrame(e);
  };
  const selectedFrames = new Set(selected.map(frameOfSelected));
  const insideOne = selected.length > 0 && selectedFrames.size === 1 && !selectedFrames.has(null) ? [...selectedFrames][0] : null;
  const selectedUnits = new Set(selected.map((id) => unitOf(units.has(id) ? id : frameOfSelected(id)!)));
  // The selection alone: when asked for, and in `auto` as soon as several elements are selected, however few blocks they
  // make (two terminals of one spawn tree are one block; a terminal and a drawing, one). Never the whole canvas then: one
  // block stays where it stands. A single element selected in `auto` (a stray selection) is still the whole canvas.
  const alone = asked === "selection" || (asked === "auto" && only.filter((id) => byId.has(id)).length >= 2);
  const scope = insideOne ? new Set([unitOf(insideOne)]) : alone ? selectedUnits : new Set(unitMembers.keys());
  return { aspect, layout, live, byId, frames, frameIds, nodes, nodeIds, inFrame, liveParent, attachmentOf, anchorOf, groupFrameOf, units, unitOf, unitMembers, selected, insideOne, alone, scope, nests, apart };
}

/**
 * Whether this arrange takes the whole canvas: nothing selected, or a single element selected that lies in no group,
 * and not the selection alone asked for. The reading `arrangedElements` makes, whether or not anything moves.
 */
export function arrangesWholeCanvas(input: ArrangeInput): boolean {
  const { insideOne, alone, nests } = readScene(input, true);
  // A nest alone selected: its own Arrange (`arrangeNest`).
  if ((input.scope ?? "auto") !== "canvas" && input.only?.length === 1 && nests.has(input.only[0])) return false;
  return !insideOne && !alone;
}

/**
 * The agents this arrange lays out: those of the group it tidies, of the selection's blocks, else of the canvas. None for
 * a nest's own Arrange, which moves its groups whole. Their work is gathered first (./workGather.ts).
 */
export function agentsArranged(input: ArrangeInput): string[] {
  const split = splitSelection(input);
  if (split) {
    const reading = readScene({ ...input, scope: "canvas" });
    const inGroups = [...split.inGroups].flatMap(([frameId, ids]) => [...pickedWith(reading, frameId, ids).ids]);
    const rest = split.rest.length > 0 ? agentsArranged({ ...input, only: split.rest, scope: "selection" }) : [];
    return [...inGroups.filter((id) => nodeKindOf(reading.byId.get(id)!) === "terminal"), ...rest];
  }
  const { nodes, insideOne, alone, selected, scope, nests, groupFrameOf, unitOf } = readScene(input, true);
  if ((input.scope ?? "auto") !== "canvas" && input.only?.length === 1 && nests.has(input.only[0])) return [];
  if (alone && selected.length === 0) return [];
  const laidOut = (n: ExcalidrawElement) => (insideOne ? groupFrameOf(n) === insideOne : scope.has(unitOf(n.id)));
  return nodes.filter((n) => nodeKindOf(n) === "terminal" && laidOut(n)).map((n) => n.id);
}

function arrange(input: ArrangeInput, treesLaid: boolean, laidDown: ReadonlySet<string> = new Set(), taken = false): { elements: ExcalidrawElement[]; movedNodeIds: Set<string> } | null {
  const { elements, parentOf, isMinimized } = input;
  const reading = readScene(input, true);
  const { aspect, layout, live, byId, frames, nodes, nodeIds, inFrame, liveParent, attachmentOf, anchorOf, groupFrameOf, unitOf, unitMembers, selected, insideOne, alone, scope } = reading;
  // A nest's own Arrange (its menu's, its ring's): its inner groups laid out as blocks.
  const nestAsked = (input.scope ?? "auto") !== "canvas" && input.only?.length === 1 ? input.only[0] : null;
  if (nestAsked && reading.nests.has(nestAsked)) return arrangeNest(input, reading, nestAsked);
  // The selection alone, and nothing in it to arrange (drawings outside frames): nothing moves, not even the rest.
  if (alone && selected.length === 0) return null;
  // The groups this arrange lays out.
  const tidyFrames = insideOne ? [byId.get(insideOne)!] : frames.filter((f) => scope.has(unitOf(f.id)));

  // The outputs and boards of their agents that stand outside them (shown before the agent was grouped, or left behind) are
  // members of the groups first, each beside its agent: the layout below then lays them out with it and fits the frame.
  // Before them, what belongs to the groups and stands outside or under them comes in (./groupGather.ts): their agents'
  // loose sub-agents and spawners (a spawn tree reaching out of its frame would leave the whole group as it is), the
  // outputs and boards under the frame, and the quick notes left apart, back beside their agent.
  if (!treesLaid && !taken) {
    const gathered = gatheredForArrange(
      elements,
      tidyFrames.map((f) => f.id),
      parentOf,
      attachmentOf,
    );
    const base = gathered?.elements ?? elements;
    const adopted = strandedTakenIn(base, gathered ? readScene({ ...input, elements: base }, true) : reading, tidyFrames);
    if (gathered || adopted) {
      const next = adopted?.elements ?? base;
      const changedIds = new Set([...(gathered?.changed ?? []), ...(adopted?.taken ?? [])]);
      const inner = arrange({ ...input, elements: next }, false, laidDown, true);
      if (!inner) return { elements: [...next], movedNodeIds: changedIds };
      for (const id of changedIds) inner.movedNodeIds.add(id);
      return inner;
    }
  }

  // The tree: first, each spawn tree of what is arranged laid out downward from its root, alone (./arrangeTree.ts); then the
  // rest as for any layout, each tree moving whole. Only a tree the rest of the arrange tidies around it, which carries
  // nothing but quick notes (the layout makes room for those; an output it showed would be left where it was):
  // - all of it directly in one unfolded group: a folded one is left as it is, and so is a tree that reaches out of its
  //   frame (the flowchart wins there) or stands in a frame drawn by hand;
  // - or all of it outside frames, its block holding nothing else (not a mission's Fleet, board and Manager, whose block
  //   keeps its shape). Any other tree stays as it stands, as in the other layouts.
  const tidied = (rootId: string): boolean => {
    const members = nodes.filter((n) => n.id === rootId || hasAncestor(n.id, rootId, liveParent));
    const ids = new Set(members.map((m) => m.id));
    const note = (e: ExcalidrawElement) => {
      const attachment = attachmentOf(e);
      return attachment?.beside === true && ids.has(attachment.anchor);
    };
    if (live.some((e) => !ids.has(e.id) && ids.has(anchorOf(e) ?? "") && !note(e))) return false;
    const home = inFrame(byId.get(rootId)!);
    if (members.some((m) => inFrame(m) !== home)) return false;
    if (home) {
      const info = groupInfoOf(byId.get(home)!);
      // A group its own Arrange laid out keeps that layout (its mark) whatever else is arranged: only its own lays it down.
      return info !== null && !info.folded && (insideOne ? home === insideOne : arrangedLayoutOf(byId.get(home)) === null);
    }
    return !insideOne && (unitMembers.get(unitOf(rootId)) ?? []).every((e) => ids.has(e.id) || note(e));
  };
  let laid: { elements: readonly ExcalidrawElement[]; moved: Set<string> } | null = null;
  // The roots of the trees the tree laid out downward, whole: their shape is the spawn layout's.
  let downRoots = laidDown;
  if (layout === "tree" && !treesLaid) {
    const spawners = new Set(nodes.map((n) => liveParent(n.id)).filter((id): id is string => id !== null));
    const roots = [...spawners].filter((id) => liveParent(id) === null && scope.has(unitOf(id)) && tidied(id));
    downRoots = new Set(roots);
    laid = treesLaidDown(elements, roots, parentOf);
  } else if (input.clearTreeMarks && !treesLaid) {
    // The user's Arrange in another layout: what the tree laid out downward loses its mark, and the trees the rest is tidied
    // around go back to their flowchart, as the next sub-agent would lay them out, before the rest moves them whole. Any
    // other marked tree loses its mark alone and stands as it is: its next sub-agent lays it out as a flowchart.
    const marked = nodes.filter((n) => isDownTree(n) && scope.has(unitOf(n.id)));
    const rootOf = (nodeId: string) => {
      const seen = new Set([nodeId]);
      let root = nodeId;
      for (let up = liveParent(root); up && !seen.has(up); up = liveParent(up)) {
        seen.add(up);
        root = up;
      }
      return root;
    };
    const roots = [...new Set(marked.map((n) => rootOf(n.id)))].filter(tidied);
    laid = treesLaidBack(elements, new Set(marked.map((n) => n.id)), roots, parentOf, input.isDownRoot ?? (() => false));
  }
  if (laid && laid.elements !== elements) {
    const inner = arrange({ ...input, elements: laid.elements }, true, downRoots);
    if (!inner) return { elements: [...laid.elements], movedNodeIds: laid.moved };
    for (const id of laid.moved) inner.movedNodeIds.add(id);
    return inner;
  }

  const targets = new Map<string, Rect>();
  const followers = new Set<string>();
  // New `customData` for an element: a group's layout kept or taken off, a pin taken off.
  const data = new Map<string, ExcalidrawElement["customData"]>();

  // The user's Arrange of one group (its menu's, its ring's, a selection in it) lays out each of its agents in the layout
  // picked: a family, which is all an "X's sub-agents" group holds, would else be one piece, the same in every layout. The
  // group keeps the layout on its frame, for the spawn reflow to lay it out in again (./spawnTree.ts `spawnLayoutOf`). Not
  // a tree the tree laid out downward whole, nor a Manager's (its team keeps the vertical tree); and not Auto-arrange,
  // nor a group tidied by the canvas's Arrange: a tree moves whole there, but for one that keeps a layout.
  // A group that keeps a layout of its own is laid out in it, and in the order it kept, by every other arrange: taken for
  // one block among the group's others, its family carried a hole where another agent stood between two of its own.
  const ownArrange = insideOne !== null && input.clearTreeMarks === true;
  const keepsOwn = (frame: ExcalidrawElement) => !ownArrange && arrangedLayoutOf(frame) !== null;
  const withSpawner = (nodeId: string): boolean => {
    const seen = new Set<string>();
    let root = nodeId;
    for (let up: string | null = nodeId; up && !seen.has(up); up = liveParent(up)) {
      if (input.isDownRoot?.(up)) return true;
      seen.add(up);
      root = up;
    }
    return downRoots.has(root);
  };

  // Inside each group in scope: every member laid out again. Not a folded group (its terminals are hidden).
  const sceneFor = (frame: ExcalidrawElement): GroupScene => ({
    live,
    byId,
    nodeIds,
    isMinimized,
    liveParent,
    attachmentOf,
    loose: (e) => inFrame(e) === null,
    aspect,
    layout: keepsOwn(frame) ? arrangedLayoutOf(frame)! : layout,
    withSpawner: ownArrange || keepsOwn(frame) ? withSpawner : () => true,
    followsLayout: ownArrange || keepsOwn(frame),
    keepsStripPlaces: input.keepOrder === true || keepsOwn(frame),
  });
  for (const frame of tidyFrames) {
    const info = groupInfoOf(frame);
    if (!info || info.folded) continue;
    // The spawn reflow lays the group out again in the layout and the order it kept.
    const kept = keepsOwn(frame) || (ownArrange && input.keepOrder === true && arrangedLayoutOf(frame) === layout) ? arrangedOrderOf(frame) : null;
    const tidy = tidyGroup(
      frame,
      live.filter((e) => e.id !== frame.id && groupFrameOf(e) === frame.id),
      sceneFor(frame),
      kept,
    );
    if (!tidy) continue;
    // The frame stays where it is and fits its members.
    for (const [id, rect] of tidy.targets) targets.set(id, rect);
    for (const id of tidy.followers) followers.add(id);
    if (ownArrange) {
      // One owner of the family's shape: the group's layout when it laid agents out apart; else the flowchart or the tree's mark.
      const owned = tidy.apart.size > 0 ? layout : null;
      const order = owned ? tidy.order : [];
      const stored = arrangedOrderOf(frame);
      const sameOrder = stored.length === order.length && stored.every((id, i) => id === order[i]);
      if (arrangedLayoutOf(frame) !== owned || !sameOrder) data.set(frame.id, withArrangedLayout(frame.customData, owned, order));
      for (const id of tidy.apart) {
        const member = byId.get(id)!;
        // A pin the user gave: the group's layout places it now.
        if (isPinned(member)) data.set(id, withoutPin(member.customData));
      }
      // A strip they dragged, the same: it closes the group again, until the next drag.
      for (const id of tidy.targets.keys()) {
        const parent = byId.get(id)!;
        if (input.keepOrder !== true && stripPlaceOf(parent)) data.set(id, withStripPlace(data.get(id) ?? parent.customData, null));
      }
    }
  }

  // The blocks, as they stand once their groups are tidied; a nest's inner groups kept clear of one another, then one block.
  const { rectNow, blockOf } = standingOf(reading, isMinimized, targets);
  if (!insideOne) apartInNests(reading, isMinimized, targets, scope);
  const blocks: Block[] = insideOne ? [] : nestBlocks(reading, isMinimized, targets, [...scope].map((unit) => ({ unit, block: blockOf(unit) })));

  if (blocks.length > 0) {
    const origin = boundsOf(blocks.map((b) => b.rect));
    const size = (b: Block) => b.rect;
    // What an agent made, a block of its own, right after its agent's block (`afterTheirAgents`).
    const blockHolding = new Map(blocks.flatMap((block) => [...block.ids].map((id) => [id, block] as const)));
    const agentBlockOf = (block: Block): Block | undefined => {
      const elements = [...block.ids].flatMap((id) => byId.get(id) ?? []);
      if (elements.some((e) => e.type === "frame")) return undefined;
      const agent = workAgentOf(elements, hostsIn(elements, nodeIds, anchorOf), reading.apart, attachmentOf);
      return agent ? blockHolding.get(agent) : undefined;
    };
    const full = afterTheirAgents(
      readingOrder(
        blocks.filter((b) => !b.tab),
        (b) => b.rect,
      ),
      agentBlockOf,
    );
    const tabs = readingOrder(
      blocks.filter((b) => b.tab),
      (b) => b.rect,
    );
    // The grid packs to the view's shape; the other layouts cut the rows at their count, whatever the view.
    const perRow = perRowOf(layout);
    const main =
      layout === "tree"
        ? forest(full, live, (id) => nodeIds.has(id) && liveParent(id) !== null, aspect)
        : perRow === null
          ? bestShelves(full, size, aspect, hGap, vGap)
          : shelves(full, size, Infinity, hGap, vGap, perRow);
    const tabTop = main.height > 0 ? main.height + (full.some((b) => b.compound) ? GROUP_GAP : ROW_GAP) : 0;
    const tabRows =
      tabs.length === 0
        ? { placed: [] as Placed<Block>[] }
        : main.width > 0
          ? shelves(tabs, size, Math.max(main.width, ...tabs.map((t) => t.rect.width)), () => NODE_GAP, () => ROW_GAP)
          : bestShelves(tabs, size, aspect, () => NODE_GAP, () => ROW_GAP);
    const placed = [...main.placed, ...tabRows.placed.map((p) => ({ ...p, y: p.y + tabTop }))];
    // A selection goes where it covers nothing left out: only what is picked moves (the user, 2026-12-30).
    const lot = boundsOf(placed.map(({ item, x, y }) => ({ x: origin.x + x, y: origin.y + y, width: item.rect.width, height: item.rect.height })));
    const spot = alone ? clearSpot(lot, leftOut(reading, scope)) : lot;
    for (const { item, x, y } of placed) {
      const dx = origin.x + x + spot.x - lot.x - item.rect.x;
      const dy = origin.y + y + spot.y - lot.y - item.rect.y;
      if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5) continue;
      for (const id of item.ids) {
        const e = byId.get(id);
        if (!e) continue;
        const at = rectNow(e);
        targets.set(id, { ...at, x: at.x + dx, y: at.y + dy });
      }
    }
  }

  // What was arranged, over the blocks left out: those move out of its way. The whole canvas leaves none out.
  makeRoom(reading, isMinimized, scope, targets, boxOf, input.view ?? null);
  nestsFitted(reading, targets);
  return written(elements, reading, targets, followers, data);
}

/** The boxes of the blocks a selection (`scope`) leaves out: each frame, and what stands in none. Not the groups of a group of groups it reaches into. */
function leftOut(reading: SceneReading, scope: ReadonlySet<string>): Rect[] {
  const { unitMembers, unitOf, groupFrameOf, inFrame, nests } = reading;
  const reached = new Set([...nests.values()].filter((children) => children.some((c) => scope.has(unitOf(c.id)))).flatMap((children) => children.map((c) => unitOf(c.id))));
  return [...unitMembers].flatMap(([unit, members]) => (scope.has(unit) || reached.has(unit) ? [] : members.filter((m) => !(groupFrameOf(m) ?? inFrame(m))).map(boxOf)));
}

/**
 * Each nest with an inner group in `scope`: its inner groups kept clear of one another as their tidying left them
 * (one grown over the next pushes it right or down, ./arrangeRoom.ts), their moves added to `targets`.
 */
function apartInNests(reading: SceneReading, isMinimized: (nodeId: string) => boolean, targets: Map<string, Rect>, scope: ReadonlySet<string>) {
  const { byId, unitOf } = reading;
  const { rectNow, boxNow, blockOf } = standingOf(reading, isMinimized, targets);
  for (const children of reading.nests.values()) {
    if (!children.some((c) => scope.has(unitOf(c.id)))) continue;
    const units = [...new Set(children.map((c) => unitOf(c.id)))];
    const bodies = units.map((unit) => {
      const frames = children.filter((c) => unitOf(c.id) === unit);
      return { ...blockOf(unit), was: frames.map(boxOf), now: frames.map(boxNow), fixed: false };
    });
    const shifts = roomMade(bodies, hGap, (above, below) => vGap([above], [below]));
    bodies.forEach((body, i) => {
      const { x: dx, y: dy } = shifts[i];
      if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5) return;
      for (const id of body.ids) {
        const e = byId.get(id);
        if (!e) continue;
        const at = rectNow(e);
        targets.set(id, { ...at, x: at.x + dx, y: at.y + dy });
      }
    });
  }
}

/**
 * The canvas's blocks with the inner groups of each nest made one block, the nest's frame with them: it moves whole,
 * as a group does, its rect the nest's frame fitted around them as they now stand.
 */
function nestBlocks(reading: SceneReading, isMinimized: (nodeId: string) => boolean, targets: Map<string, Rect>, blocks: readonly { unit: string; block: Block }[]): Block[] {
  const { unitOf } = reading;
  const { rectNow } = standingOf(reading, isMinimized, targets);
  const nestOfUnit = new Map<string, string>();
  for (const [nestId, children] of reading.nests) for (const child of children) nestOfUnit.set(unitOf(child.id), nestId);
  const merged = new Map<string, Block>();
  const out: Block[] = [];
  for (const { unit, block } of blocks) {
    const nestId = nestOfUnit.get(unit);
    if (!nestId) {
      out.push(block);
      continue;
    }
    const was = merged.get(nestId);
    const fitted = nestFrameAround(reading.nests.get(nestId)!.map(rectNow));
    targets.set(nestId, fitted);
    const ids = new Set([...(was?.ids ?? []), ...block.ids, nestId]);
    const nest: Block = { ids, rect: fitted, compound: true, tab: false };
    if (!was) out.push(nest);
    else out[out.indexOf(was)] = nest;
    merged.set(nestId, nest);
  }
  return out;
}

/** Each nest's frame fitted around its inner groups where `targets` takes them (./nests.ts keeps it so between writes). */
function nestsFitted(reading: SceneReading, targets: Map<string, Rect>) {
  for (const [nestId, children] of reading.nests) {
    const nest = reading.byId.get(nestId)!;
    const fitted = nestFrameAround(children.map((c) => targets.get(c.id) ?? rectOf(c)));
    if (differs(targets.get(nestId) ?? rectOf(nest), fitted)) targets.set(nestId, fitted);
  }
}

/**
 * A nest's own Arrange: its inner groups laid out as blocks in the layout (one row, one column, N to a row, the grid
 * packed to the view's shape, the tree hung by their wires), each whole with its frame, its members and their
 * layout, from the nest's corner; the nest's frame fitted around them, the layout kept on it (`arrangedLayoutOf`). What
 * they now cover moves out of their way. One undoable step, as any Arrange.
 */
function arrangeNest(input: ArrangeInput, reading: SceneReading, nestId: string): { elements: ExcalidrawElement[]; movedNodeIds: Set<string> } | null {
  const { byId, unitOf, live, nodeIds, liveParent, aspect, layout } = reading;
  const nest = byId.get(nestId)!;
  const children = reading.nests.get(nestId)!;
  const targets = new Map<string, Rect>();
  const { rectNow, blockOf } = standingOf(reading, input.isMinimized, targets);
  const units = [...new Set(children.map((c) => unitOf(c.id)))];
  const blocks = readingOrder(units.map(blockOf), (b) => b.rect);
  const perRow = perRowOf(layout);
  const main =
    layout === "tree"
      ? forest(blocks, live, (id) => nodeIds.has(id) && liveParent(id) !== null, aspect)
      : perRow === null
        ? bestShelves(blocks, (b) => b.rect, aspect, hGap, vGap)
        : shelves(blocks, (b) => b.rect, Infinity, hGap, vGap, perRow);
  const origin = { x: nest.x + PADDING, y: nest.y + PADDING_TOP };
  for (const { item, x, y } of main.placed) {
    const dx = origin.x + x - item.rect.x;
    const dy = origin.y + y - item.rect.y;
    if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5) continue;
    for (const id of item.ids) {
      const e = byId.get(id);
      if (!e) continue;
      const at = rectNow(e);
      targets.set(id, { ...at, x: at.x + dx, y: at.y + dy });
    }
  }
  makeRoom(reading, input.isMinimized, new Set(units), targets, boxOf, input.view ?? null);
  nestsFitted(reading, targets);
  const data = new Map<string, ExcalidrawElement["customData"]>();
  if (arrangedLayoutOf(nest) !== layout) data.set(nestId, withArrangedLayout(nest.customData, layout));
  return written(input.elements, reading, targets, new Set(), data);
}

type SceneReading = ReturnType<typeof readScene>;

/**
 * What goes with the members `picks` of the group `frameId` when they are arranged and the rest of it is not: their quick
 * notes, what they made (outputs, boards, drawings), what is drawn with them, and the sub-agents of a picked agent, with
 * theirs, which keep their place from it (`carried`). Not its sub-agents when some of them are picked too: those are the
 * ones the user chose. Never who opened it.
 */
function pickedWith(reading: SceneReading, frameId: string, picks: readonly string[]): { ids: Set<string>; carried: Set<string> } {
  const { live, nodes, liveParent, anchorOf, groupFrameOf, inFrame } = reading;
  const chosen = new Set(picks);
  const here = (e: ExcalidrawElement) => groupFrameOf(e) === frameId;
  const carried = new Set<string>();
  for (const pick of picks) {
    const under = nodes.filter((n) => here(n) && hasAncestor(n.id, pick, liveParent));
    if (!under.some((n) => chosen.has(n.id))) for (const n of under) carried.add(n.id);
  }
  const ids = new Set([...chosen, ...carried]);
  // What is attached to one, drawn by one or drawn with one, on to what hangs from that in turn. A quick note stands in no frame.
  const rest = live.filter((e) => e.id !== frameId && !ids.has(e.id) && !isWire(e) && (here(e) || inFrame(e) === null));
  const goes = (e: ExcalidrawElement): boolean => {
    if (here(e) || reading.attachmentOf(e)?.beside === true) {
      if (ids.has(anchorOf(e) ?? "") || ids.has(containerOf(e) ?? "")) return true;
    }
    if (!here(e) || reading.nodeIds.has(e.id)) return false;
    if (ids.has(e.frameId ?? "") || ids.has(drawingMarkOf(e)?.drawnBy ?? "")) return true;
    const { start, end } = endsOf(e);
    if (start || end) return (!start || ids.has(start)) && (!end || ids.has(end));
    return (e.groupIds ?? []).some((g) => live.some((o) => ids.has(o.id) && (o.groupIds ?? []).includes(g)));
  };
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of rest) {
      if (ids.has(e.id) || !goes(e)) continue;
      ids.add(e.id);
      grew = true;
    }
  }
  return { ids, carried };
}

/**
 * A selection of several elements that holds some members of a group and not all of it: those of each such group, to be
 * laid out inside it (`arrangePicked`), and the rest (loose nodes, whole groups, which count as picked when all they hold
 * is), to be laid out as a selection. Null for any other: a group or one member of it, a whole group picked by its
 * members, nothing of a group, the whole canvas. An agent folded in a strip cannot be picked: it is not missed.
 */
function splitSelection(input: ArrangeInput): { inGroups: Map<string, string[]>; rest: string[] } | null {
  if ((input.scope ?? "auto") === "canvas" || (input.only?.length ?? 0) < 2) return null;
  const reading = readScene(input, true);
  const { selected, frameIds, byId, live, groupFrameOf } = reading;
  if (selected.length < 2) return null;
  const inGroups = new Map<string, string[]>();
  const rest: string[] = [];
  for (const id of selected) {
    const frameId = frameIds.has(id) ? null : groupFrameOf(byId.get(id)!);
    if (!frameId || groupInfoOf(byId.get(frameId)!)?.folded || selected.includes(frameId)) rest.push(id);
    else inGroups.set(frameId, [...(inGroups.get(frameId) ?? []), id]);
  }
  for (const [frameId, picks] of inGroups) {
    const { ids } = pickedWith(reading, frameId, picks);
    const missed = live.some((e) => e.id !== frameId && !isWire(e) && groupFrameOf(e) === frameId && !ids.has(e.id) && foldedInOf(e) === null);
    if (missed) continue;
    rest.push(frameId);
    inGroups.delete(frameId);
  }
  return inGroups.size > 0 ? { inGroups, rest } : null;
}

/**
 * Some members of the group `frameId` laid out inside it, with what goes with them (`pickedWith`), the rest of the group
 * left where it is. They are the user's to place then, as after a drag (./spawnTree.ts): a sub-agent among them keeps
 * its place when the family is laid out again, and a layout the group's own Arrange gave it gives way, its other
 * sub-agents pinned where they stand. What the frame now covers, grown to hold them, moves out of its way.
 */
function arrangePicked(input: ArrangeInput, frameId: string, picks: readonly string[]): { elements: ExcalidrawElement[]; movedNodeIds: Set<string> } | null {
  const { elements, isMinimized } = input;
  const reading = readScene({ ...input, only: picks, scope: "selection" }, true);
  const { live, byId, nodeIds, liveParent, attachmentOf, groupFrameOf, inFrame, aspect, layout, unitOf } = reading;
  const frame = byId.get(frameId)!;
  const { ids, carried } = pickedWith(reading, frameId, picks);
  const tidy = tidyGroup(
    frame,
    live.filter((e) => e.id !== frameId && groupFrameOf(e) === frameId),
    {
      live,
      byId,
      nodeIds,
      isMinimized,
      liveParent,
      attachmentOf,
      loose: (e) => inFrame(e) === null,
      aspect,
      layout,
      withSpawner: (id) => carried.has(id),
      followsLayout: true,
      keepsStripPlaces: true,
      picked: { ids, outside: live.filter((e) => e.id !== frameId && (nodeIds.has(e.id) || reading.frameIds.has(e.id)) && !groupFrameOf(e) && !inFrame(e) && attachmentOf(e)?.beside !== true).map(boxOf) },
    },
  );
  if (!tidy) return null;
  const targets = new Map([...tidy.targets].filter(([id, rect]) => differs(rectOf(byId.get(id)!), rect)));
  if (targets.size === 0) return null;
  const followers = new Set([...tidy.followers].filter((id) => Object.values(endsOf(byId.get(id)!)).some((end) => end !== null && targets.has(end))));
  const data = new Map<string, ExcalidrawElement["customData"]>();
  const released = arrangedLayoutOf(frame) !== null;
  if (released) data.set(frameId, withArrangedLayout(frame.customData, null));
  for (const e of live) {
    if (nodeKindOf(e) !== "terminal" || groupFrameOf(e) !== frameId || liveParent(e.id) === null || carried.has(e.id)) continue;
    if (ids.has(e.id)) data.set(e.id, { ...byHandData(e.customData), pinned: true });
    else if (released && !isPinned(e)) data.set(e.id, { ...e.customData, pinned: true });
  }
  makeRoom(reading, isMinimized, new Set([unitOf(frameId)]), targets, boxOf, input.view ?? null);
  nestsFitted(reading, targets);
  return written(elements, reading, targets, followers, data);
}

/** Where the elements of the scene stand once `targets` (where an arrange takes them) is applied, and the blocks they make. */
function standingOf(reading: SceneReading, isMinimized: (nodeId: string) => boolean, targets: ReadonlyMap<string, Rect>) {
  const { live, frameIds, nodeIds, attachmentOf, anchorOf, unitMembers } = reading;
  const rectNow = (e: ExcalidrawElement): Rect => targets.get(e.id) ?? rectOf(e);
  const boxNow = (e: ExcalidrawElement): Rect => {
    const box = boxOf(e);
    const to = targets.get(e.id);
    return to ? { x: box.x + to.x - e.x, y: box.y + to.y - e.y, width: box.width + to.width - e.width, height: box.height + to.height - e.height } : box;
  };
  const blockOf = (unit: string): Block => {
    const members = unitMembers.get(unit) ?? [];
    const ids = new Set(members.map((m) => m.id));
    const held = new Set(members.filter((m) => frameIds.has(m.id)).map((m) => m.id));
    for (const e of live) if (e.frameId && held.has(e.frameId)) ids.add(e.id);
    const unitNodes = hostsIn(members, nodeIds, anchorOf);
    // A terminal and its quick notes are one thing: alone, they keep a lone node's gap.
    const own = members.filter((m) => !(attachmentOf(m)?.beside === true && ids.has(attachmentOf(m)!.anchor)));
    const lone = own.length === 1 && nodeIds.has(own[0].id);
    const tab = held.size === 0 && unitNodes.length > 0 && unitNodes.every((n) => isMinimized(n.id));
    return { ids, rect: boundsOf(members.map(boxNow)), compound: !lone, tab };
  };
  return { rectNow, boxNow, blockOf };
}

/**
 * What was laid out (the units of `scope`: a group tidied where it stands, its frame grown; a selection laid out over
 * the rest; a group's frame a new member grew), over the blocks left out: those move out of its way, right or down,
 * whole (./arrangeRoom.ts), their moves added to `targets`. `was`: an element's box before (an arrange's, where it stands).
 *
 * But what the user is looking at (a block that stood in `view` before, even in part: `shownBy`) is never moved by one laid out
 * or grown out of view (the user, 2026-12-17: "the ones not in view need to be adjusted"): then every block in view
 * stays, and the ones out of view go elsewhere, the shortest way, the one that grew among them (`apartMade`), pushing
 * on what they land on out of view. Both in view, or no view (a canvas not shown): right or down, as above.
 */
function makeRoom(
  reading: SceneReading,
  isMinimized: (nodeId: string) => boolean,
  scope: ReadonlySet<string>,
  targets: Map<string, Rect>,
  was: (e: ExcalidrawElement) => Rect,
  view: Rect | null,
  back = false,
) {
  const { byId, unitMembers, groupFrameOf, inFrame, unitOf } = reading;
  const others = [...unitMembers.keys()].filter((unit) => !scope.has(unit));
  if (others.length === 0) return;
  const { rectNow, boxNow: boxStanding, blockOf: blockStanding } = standingOf(reading, isMinimized, targets);
  // Mirrored through the origin when the room is made up and left: the pushes right and down are then up and left.
  const flip = (r: Rect): Rect => (back ? { x: -(r.x + r.width), y: -(r.y + r.height), width: r.width, height: r.height } : r);
  const boxNow = (e: ExcalidrawElement) => flip(boxStanding(e));
  const blockOf = (unit: string): Block => {
    const block = blockStanding(unit);
    return { ...block, rect: flip(block.rect) };
  };
  // A block's boxes: its frames, and what of it stands outside them (a frame covers what it holds).
  const outline = (unit: string) =>
    (unitMembers.get(unit) ?? []).filter((m) => {
      const holder = groupFrameOf(m) ?? inFrame(m);
      return !holder || unitOf(holder) !== unit;
    });
  // In view before: by its boxes then, or, its frame new, by what it was made around.
  const stoodInView = (unit: string, boxes: readonly ExcalidrawElement[]) => {
    if (!view) return false;
    const then = shownBy(boxes).map(was).filter((r) => r.width > 0 && r.height > 0);
    return (then.length > 0 ? then : (unitMembers.get(unit) ?? []).map(was)).some((r) => overlap(r, view) > 0);
  };
  const standing = (unit: string) => {
    const boxes = outline(unit);
    return {
      ...blockOf(unit),
      was: boxes.map((b) => flip(was(b))),
      now: boxes.map(boxNow),
      fixed: scope.has(unit),
      groups: boxes.map((b) => b.type === "frame" && groupInfoOf(b) !== null),
      seen: stoodInView(unit, boxes),
    };
  };
  const arranged = readingOrder([...scope].map(standing), (b) => b.rect);
  const bodies = [...arranged, ...readingOrder(others.map(standing), (b) => b.rect)];
  const below = (above: Block, under: Block) => vGap([above], [under]);
  let shifts = roomMade(bodies, hGap, below);
  const moves = (p: Point) => Math.abs(p.x) > 0.5 || Math.abs(p.y) > 0.5;
  if (bodies.some((b) => b.fixed && !b.seen) && bodies.some((b, i) => b.seen && moves(shifts[i]))) {
    shifts = apartMade(
      bodies.map((b) => ({ ...b, boxes: b.now, rank: (b.seen ? 2 : 0) + (b.fixed ? 1 : 0) })),
      hGap,
      below,
    );
  }
  bodies.forEach((body, i) => {
    const dx = back ? -shifts[i].x : shifts[i].x;
    const dy = back ? -shifts[i].y : shifts[i].y;
    if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5) return;
    for (const id of body.ids) {
      const e = byId.get(id);
      if (!e) continue;
      const at = rectNow(e);
      targets.set(id, { ...at, x: at.x + dx, y: at.y + dy });
    }
  });
}

/**
 * The scene with `targets` applied, the elements that moved changed and every other one as it was: the arrows that
 * follow their ends (`followers`, and the drawn ones outside frames bound to something) reshaped, the labels with their
 * containers, the elements of `data` given their new `customData`, the quick notes settled; the ids of the nodes and frames that moved. Null when
 * nothing changes.
 */
function written(
  elements: readonly ExcalidrawElement[],
  reading: SceneReading,
  targets: Map<string, Rect>,
  followers: Set<string>,
  data: ReadonlyMap<string, ExcalidrawElement["customData"]>,
): { elements: ExcalidrawElement[]; movedNodeIds: Set<string> } | null {
  const { live, byId, units, inFrame, nodeIds, frameIds } = reading;
  const rectNow = (e: ExcalidrawElement): Rect => targets.get(e.id) ?? rectOf(e);

  // Arrows that follow their ends: those a group left to them, and the drawn ones outside frames bound to something.
  for (const e of live) {
    const { start, end } = endsOf(e);
    if ((start || end) && !isWire(e) && !units.has(e.id) && inFrame(e) === null) followers.add(e.id);
  }
  const shiftOf = (id: string | null): Point => {
    const e = id ? byId.get(id) : undefined;
    const to = e && targets.get(e.id);
    return e && to ? { x: to.x - e.x, y: to.y - e.y } : { x: 0, y: 0 };
  };
  const standing = (id: string | null) => {
    const e = id ? byId.get(id) : undefined;
    return e && ({ ...e, ...rectNow(e) } as ExcalidrawElement);
  };
  const reshaped = new Map<string, Partial<ExcalidrawElement>>();
  for (const id of followers) {
    const arrow = byId.get(id) as ExcalidrawArrowElement;
    const { start, end } = endsOf(arrow);
    // Computed from where it stood, whatever block it rode with.
    targets.delete(id);
    const shape = followedArrow(arrow, shiftOf(start), shiftOf(end), { from: standing(start), to: standing(end) });
    if (shape) reshaped.set(id, shape as Partial<ExcalidrawElement>);
  }
  for (const e of live) {
    const container = containerOf(e);
    if (!container || !followers.has(container)) continue;
    // A follower's label: half way between how far its ends went.
    const { start, end } = endsOf(byId.get(container)!);
    const a = shiftOf(start);
    const b = shiftOf(end);
    const dx = (a.x + b.x) / 2;
    const dy = (a.y + b.y) / 2;
    if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5) targets.delete(e.id);
    else targets.set(e.id, { ...rectOf(e), x: e.x + dx, y: e.y + dy });
  }

  // Text bound to a moved element (a label in a drawn shape) follows it.
  for (const e of live) {
    const container = byId.get(containerOf(e) ?? "");
    if (!container || targets.has(e.id) || !targets.has(container.id)) continue;
    const to = targets.get(container.id)!;
    targets.set(e.id, { ...rectOf(e), x: e.x + to.x - container.x, y: e.y + to.y - container.y });
  }

  const movedNodeIds = new Set<string>();
  let any = false;
  const next = elements.map((e) => {
    if (e.isDeleted) return e;
    const shape = reshaped.get(e.id);
    if (shape) {
      any = true;
      return changed(e, shape);
    }
    const target = targets.get(e.id);
    const marks = data.has(e.id) ? { customData: data.get(e.id) } : null;
    if (!target || !differs(rectOf(e), target)) {
      if (!marks) return e;
      any = true;
      return changed(e, marks);
    }
    any = true;
    if (nodeIds.has(e.id) || frameIds.has(e.id)) movedNodeIds.add(e.id);
    return changed(e, { ...target, ...marks });
  });
  // Each quick note at its place beside its host, in no frame (src/nodes/note): what `beside` laid out, settled.
  const settled = settleNotes(next);
  return any || settled !== next ? { elements: [...settled], movedNodeIds } : null;
}
