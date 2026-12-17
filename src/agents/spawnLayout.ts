import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { agentDrawings, boxOfElements } from "@/canvas/drawings";
import { groupInfoOf, type Rect } from "@/canvas/groups";
import { heldOf, nestLinkOf } from "@/canvas/nests";
import { nodeKindOf } from "@/canvas/nodeElement";
import { footprint, notesByHost, settleNotes } from "@/nodes/note/link";
import { flowLayout, type Size } from "./flowLayout";
import { frameHolding, withTheirNotes } from "./frameFit";
import { COLUMN_GAP, ROW_GAP } from "./groupLayout";
import type { Point } from "./terminals";
import { downLayout } from "./treeLayout";
import { elbowForm, isWire, sameFlags, withWireFlags, withWireForms, wireFlagsOf, type TreeRoute, type WireFlags } from "./wires";

/** Who spawned a node (its `spawnedBy`), deleted nodes included; null or undefined for none. */
export type ParentOf = (nodeId: string) => string | null | undefined;

/** A spawned node the user moved by hand: reflows leave it where it is, its own children follow it. */
export function isPinned(element: ExcalidrawElement): boolean {
  return element.customData?.pinned === true;
}

/**
 * A spawn tree's root that Arrange laid out as a tree (./arrangeTree.ts): its
 * tree lays out downward from it from then on, as a Manager's does, so the
 * next sub-agent, a close or an undo keep the shape the user asked for.
 */
export function isDownTree(element: ExcalidrawElement | undefined): boolean {
  return element?.customData?.downTree === true;
}

const random = () => Math.floor(Math.random() * 2 ** 31);

/** `element` with `fields`, its version bumped as Excalidraw's newElementWith does (tests cannot load Excalidraw). */
export function changed<T extends ExcalidrawElement>(element: T, fields: Partial<T>): T {
  return { ...element, ...fields, version: element.version + 1, versionNonce: random(), updated: Date.now() };
}

function overlaps(a: Rect, b: Rect): boolean {
  return Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
}

export function bounds(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y };
}

/**
 * Where a spawn tree's descendants go when `region` would cover something
 * else: moved down or right only (never back over their parent), COLUMN_GAP
 * clear of every obstacle beside them and ROW_GAP above and below (the friezes
 * of steps hang there), the smallest move first. Always finds one: past the right
 * edge of every obstacle is free.
 */
export function clearRegion(region: Rect, obstacles: readonly Rect[]): Point {
  const grown = obstacles.map((o) => ({ x: o.x - COLUMN_GAP, y: o.y - ROW_GAP, width: o.width + 2 * COLUMN_GAP, height: o.height + 2 * ROW_GAP }));
  const isFree = (r: Rect) => grown.every((o) => !overlaps(r, o));
  if (isFree(region)) return { x: region.x, y: region.y };
  const xs = [region.x, ...grown.map((o) => o.x + o.width).filter((x) => x > region.x)];
  const ys = [region.y, ...grown.map((o) => o.y + o.height).filter((y) => y > region.y)];
  const candidates = xs
    .flatMap((x) => ys.map((y) => ({ ...region, x, y })))
    .sort((a, b) => Math.hypot(a.x - region.x, a.y - region.y) - Math.hypot(b.x - region.x, b.y - region.y));
  const found = candidates.find(isFree);
  return found ? { x: found.x, y: found.y } : { x: Math.max(...xs), y: region.y };
}

/** The live nodes of the scene by id. */
export function liveNodes(elements: readonly ExcalidrawElement[]): Map<string, ExcalidrawElement> {
  return new Map(elements.filter((e) => !e.isDeleted && nodeKindOf(e) !== null).map((e) => [e.id, e]));
}

/**
 * The live node `nodeId` hangs from: its spawner, or the nearest live one up
 * the `spawnedBy` chain when that one was closed (its children move up a
 * column). Null for a root, or when the chain is broken.
 */
export function liveParent(nodeId: string, parentOf: ParentOf, live: ReadonlyMap<string, ExcalidrawElement>): string | null {
  const seen = new Set([nodeId]);
  let parent = parentOf(nodeId);
  while (parent && !seen.has(parent)) {
    if (live.has(parent)) return parent;
    seen.add(parent);
    parent = parentOf(parent);
  }
  return null;
}

/** A spawn tree as the scene holds it: its root and each node's live children, in scene order. */
export interface SpawnTree {
  rootId: string;
  children: Record<string, string[]>;
  /** Every node of the tree, the root included. */
  ids: Set<string>;
}

/**
 * The spawn tree `nodeId` belongs to, from any of its nodes, `nodeId` itself
 * possibly closed (its nearest live ancestor stands for it). Null when no
 * live node stands for it.
 */
export function spawnTreeOf(elements: readonly ExcalidrawElement[], parentOf: ParentOf, nodeId: string): SpawnTree | null {
  const live = liveNodes(elements);
  let rootId = live.has(nodeId) ? nodeId : liveParent(nodeId, parentOf, live);
  if (!rootId) return null;
  const seen = new Set([rootId]);
  for (let up = liveParent(rootId, parentOf, live); up && !seen.has(up); up = liveParent(rootId, parentOf, live)) {
    seen.add(up);
    rootId = up;
  }
  const all: Record<string, string[]> = {};
  for (const id of live.keys()) {
    const parent = liveParent(id, parentOf, live);
    if (parent) (all[parent] ??= []).push(id);
  }
  const ids = new Set<string>();
  const children: Record<string, string[]> = {};
  const visit = (id: string) => {
    if (ids.has(id)) return;
    ids.add(id);
    if (all[id]) children[id] = all[id];
    all[id]?.forEach(visit);
  };
  visit(rootId);
  return { rootId, children, ids };
}

/** Whether a node lays out its spawn tree downward from itself, as a Manager does (./treeLayout.ts). */
export type IsDownRoot = (nodeId: string) => boolean;

/**
 * The scene with a spawn tree laid out: the root stays, its descendants take
 * their places, moved down or right as one block when they would cover a node
 * or a frame outside the tree (but those of `yielding`: in a group, what makes
 * room for its frame, ./groupRoom.ts); a pinned node stays too and lays out its own
 * subtree. A group frame holding the root grows to hold its descendants in it
 * (on any side, ./frameFit.ts), and a node it lays out that stood in no frame
 * joins that group: beside its spawner, over the frame, it would else stand
 * there as no member. The wires of the tree and of whatever moved are laid out
 * again with the scene's wires (./wires.ts `wireForms`). A node's quick notes stand
 * beside it: the layout makes room for them, and they follow (src/nodes/note).
 *
 * A tree is a flowchart read left to right (`flowLayout`), unless `isDownRoot`
 * names one of its nodes (a Manager): from there down it is laid out downward
 * (`downLayout`), that node staying where it is like a pinned one. Each wire
 * from a parent to a child laid out under it takes the vertical tree's route
 * (`down`, and `riser` past the first row: ./wires.ts `elbowForm`), rewritten
 * whenever its route or its flags differ from the layout's, nodes moved or not;
 * any other wire between a node and its parent loses those flags. So a second
 * layout changes nothing. Null when nothing changes.
 *
 * `yielding` names nodes the tree does not go around: they make room for it
 * afterwards (a Fleet's mission and the Fleet's own sub-agents, ./missionLayout.ts).
 */
export function layoutSpawnTree(
  elements: readonly ExcalidrawElement[],
  parentOf: ParentOf,
  nodeId: string,
  isDownRoot?: IsDownRoot,
  yielding?: ReadonlySet<string>,
): ExcalidrawElement[] | null {
  const tree = spawnTreeOf(elements, parentOf, nodeId);
  if (!tree || !tree.children[tree.rootId]) return null;
  const live = liveNodes(elements);
  const node = (id: string) => live.get(id)!;
  const rectOf = (e: Rect): Rect => ({ x: e.x, y: e.y, width: e.width, height: e.height });

  const parentIn = new Map<string, string>();
  for (const [id, kids] of Object.entries(tree.children)) for (const kid of kids) parentIn.set(kid, id);
  const downRoots = new Set(isDownRoot ? [...tree.ids].filter(isDownRoot) : []);
  /** Laid out downward: a down root, and every node under one. */
  const isDown = (id: string): boolean => {
    const seen = new Set<string>();
    for (let up: string | undefined = id; up !== undefined && !seen.has(up); up = parentIn.get(up)) {
      if (downRoots.has(up)) return true;
      seen.add(up);
    }
    return false;
  };

  // A pinned node, or a down root inside the tree, starts a layout of its own; its siblings close up without it.
  // A sub-agent the user took out of its spawner's group (`isKeptOut`, in no frame) stays where it stands too, while its
  // spawner is in a group: laid out beside it, it would stand under the group's frame again. Once the spawner is in none
  // (the group ungrouped, the spawner taken out too), the mark means nothing here: the flowchart lays it out again.
  const keptOut = (id: string) => {
    const parent = liveParent(id, parentOf, live);
    return node(id).frameId === null && node(id).customData?.keptOut === true && parent !== null && live.get(parent)?.frameId != null;
  };
  const subRoots = [tree.rootId, ...[...tree.ids].filter((id) => id !== tree.rootId && (isPinned(node(id)) || downRoots.has(id) || keptOut(id)))];
  const isSubRoot = new Set(subRoots);
  const unpinned = Object.fromEntries(Object.entries(tree.children).map(([id, kids]) => [id, kids.filter((kid) => !isSubRoot.has(kid))]));
  // Each node with its notes: the box the layout places, and where the node sits in it. In a group too: its notes
  // stand in the frame beside it, and the frame grows around its members and their notes (./frameFit.ts).
  const notes = notesByHost(elements);
  const prints = new Map([...tree.ids].map((id) => [id, footprint(node(id), notes.get(id) ?? [])]));
  const printOf = (id: string) => prints.get(id)!;
  const sizes: Record<string, Size> = Object.fromEntries([...tree.ids].map((id) => [id, { width: printOf(id).rect.width, height: printOf(id).rect.height }]));
  const insets: Record<string, number> = Object.fromEntries([...tree.ids].map((id) => [id, printOf(id).offset.x]));

  const root = node(tree.rootId);
  // A group's frame, or a plain one: Excalidraw clips its members to it either way.
  const rootFrame = root.frameId ? elements.find((e) => e.id === root.frameId && !e.isDeleted && e.type === "frame") : undefined;
  // What the tree must not cover: nodes outside it (its own notes are in it), frames other than its group's and the
  // nest around its group (src/canvas/nests.ts), which fits it as it grows; and the agents' drawings, one box each,
  // which stand beside their agent in its group (./agentWork.ts) where a sub-agent's flowchart would go.
  const ownNotes = new Set([...tree.ids].flatMap((id) => (notes.get(id) ?? []).map((n) => n.id)));
  const ownNest = nestLinkOf(rootFrame);
  const outside: Rect[] = elements
    .filter(
      (e) =>
        !e.isDeleted &&
        !tree.ids.has(e.id) &&
        !ownNotes.has(e.id) &&
        e.id !== rootFrame?.id &&
        e.id !== ownNest &&
        !yielding?.has(e.id) &&
        (nodeKindOf(e) !== null || e.type === "frame"),
    )
    .map(rectOf);
  outside.push(...[...agentDrawings(elements).values()].map(boxOfElements));
  // Neither may one block cover the root, a pinned node or a block placed before it.
  const placed: Rect[] = subRoots.map((id) => printOf(id).rect);

  const targets = new Map<string, Point>();
  /** The node whose layout placed each node: the root, a pinned node or a down root. */
  const laidFrom = new Map<string, string>();
  /** The row each node laid out downward sits in under its parent. */
  const rows = new Map<string, number>();
  for (const subRoot of subRoots) {
    let positions: Map<string, Point>;
    if (isDown(subRoot)) {
      const down = downLayout({ rootId: subRoot, root: printOf(subRoot).rect, children: unpinned, sizes, insets });
      positions = down.positions;
      for (const [id, row] of down.rows) rows.set(id, row);
    } else positions = flowLayout({ rootId: subRoot, root: printOf(subRoot).rect, children: unpinned, sizes });
    positions.delete(subRoot);
    if (positions.size === 0) continue;
    const rects = [...positions].map(([id, p]) => ({ x: p.x, y: p.y, width: sizes[id].width, height: sizes[id].height }));
    const block = bounds(rects);
    const spot = clearRegion(block, [...outside, ...placed]);
    const dx = spot.x - block.x;
    const dy = spot.y - block.y;
    // The node at its place in its box.
    for (const [id, p] of positions) {
      targets.set(id, { x: p.x + dx + printOf(id).offset.x, y: p.y + dy + printOf(id).offset.y });
      laidFrom.set(id, subRoot);
    }
    placed.push({ ...block, x: spot.x, y: spot.y });
  }

  // What the flowchart lays out from an agent in a group joins that group: laid out beside its spawner, over its frame,
  // it would else stand there as no member (a sub-agent the selection's "Group" left out, or dragged out).
  const group = rootFrame && groupInfoOf(rootFrame) !== null && heldOf(rootFrame).length === 0 ? rootFrame : undefined;
  // Only what a member of the group lays out: a sub-agent the user dragged out lays its own out where it stands.
  const joining = new Set(
    group ? [...targets.keys()].filter((id) => node(id).frameId === null && nodeKindOf(node(id)) === "terminal" && node(laidFrom.get(id) ?? id).frameId === group.id) : [],
  );
  const moved = new Map<string, ExcalidrawElement>();
  for (const [id, p] of targets) {
    const e = node(id);
    const join = joining.has(id) ? { frameId: group!.id } : {};
    if (Math.abs(e.x - p.x) > 0.5 || Math.abs(e.y - p.y) > 0.5 || joining.has(id)) moved.set(id, changed(e, { x: p.x, y: p.y, ...join }));
  }
  // The group grows around its members of the tree, where they now stand, the grid's padding inside it (./frameFit.ts):
  // right and down, where the layout puts them, and what it then covers makes room right or down (`spawnLayoutOf`). A
  // member across its top or left edge is the drag watch's to fit: what is above or left of the frame moves up or left.
  if (rootFrame) {
    const members = [...tree.ids].map((id) => moved.get(id) ?? node(id)).filter((m) => m.frameId === rootFrame.id);
    const held = frameHolding(rootFrame, withTheirNotes(members, notes), true);
    const width = Math.max(rootFrame.width, held.x + held.width - rootFrame.x);
    const height = Math.max(rootFrame.height, held.y + held.height - rootFrame.y);
    if (width > rootFrame.width || height > rootFrame.height) moved.set(rootFrame.id, changed(rootFrame, { width, height }));
  }

  /** How a wire from `start` to `end` is routed when it joins a node of the tree to its parent; null for any other arrow. */
  const treeRouteOf = (start: string, end: string): TreeRoute | null => {
    if (parentIn.get(end) === start) return rows.has(end) && !isSubRoot.has(end) ? { down: true, riser: rows.get(end)! > 0 } : {};
    return parentIn.get(start) === end ? {} : null;
  };
  const current = (e: ExcalidrawElement) => moved.get(e.id) ?? e;
  const byId = new Map(elements.map((e) => [e.id, current(e)]));
  let reflagged = false;
  const flagged = elements.map((e) => {
    if (moved.has(e.id)) return moved.get(e.id)!;
    if (e.isDeleted || e.type !== "arrow" || !(e as ExcalidrawArrowElement).elbowed) return e;
    const arrow = e as ExcalidrawArrowElement;
    const { startBinding, endBinding } = arrow;
    if (!startBinding || !endBinding) return e;
    const from = byId.get(startBinding.elementId);
    const to = byId.get(endBinding.elementId);
    if (!from || !to || from.isDeleted || to.isDeleted) return e;
    // A drawn elbow arrow follows its ends; a wire is laid out with the others below.
    if (!isWire(e)) return moved.has(from.id) || moved.has(to.id) ? rerouted(arrow, from, to, {}) : e;
    const route = treeRouteOf(from.id, to.id);
    if (!route) return e;
    const before = wireFlagsOf(e);
    const flags: WireFlags = { ...before, down: route.down, riser: route.riser };
    if (sameFlags(flags, before)) return e;
    reflagged = true;
    return changed(e, { customData: withWireFlags(e, flags) });
  });
  // The wires of the tree and of what moved, as the scene's wire layout draws them (./wires.ts `wireForms`).
  const touched = new Set([...tree.ids, ...moved.keys()]);
  const routed = withWireForms(flagged, (wire) => touched.has(wire.startBinding?.elementId ?? "") || touched.has(wire.endBinding?.elementId ?? ""));
  if (moved.size === 0 && !reflagged && routed === flagged) return null;
  // A sub-agent that joined the group goes right under its frame: Excalidraw keeps a frame above its children.
  const ordered = joining.size > 0 ? underFrame(routed, joining, group!.id) : routed;
  // The quick notes join their nodes where they now stand.
  return [...settleNotes(ordered)];
}

/** `elements` with `ids` moved right under the frame `frameId` in the order. */
export function underFrame(elements: readonly ExcalidrawElement[], ids: ReadonlySet<string>, frameId: string): ExcalidrawElement[] {
  const going = elements.filter((e) => ids.has(e.id));
  return elements.filter((e) => !ids.has(e.id)).flatMap((e) => (e.id === frameId ? [...going, e] : [e]));
}

/** A drawn elbow arrow routed again between its two ends as they now stand: same id, color, stroke and marks. */
export function rerouted(arrow: ExcalidrawArrowElement, from: ExcalidrawElement, to: ExcalidrawElement, flags: WireFlags): ExcalidrawElement {
  const route = elbowForm(from, to, flags);
  return changed(arrow, {
    x: route.x,
    y: route.y,
    width: route.width,
    height: route.height,
    points: route.points,
    lastCommittedPoint: route.lastCommittedPoint,
    startBinding: route.startBinding,
    endBinding: route.endBinding,
    fixedSegments: route.fixedSegments,
    startIsSpecial: route.startIsSpecial,
    endIsSpecial: route.endIsSpecial,
  } as Partial<ExcalidrawArrowElement>);
}
