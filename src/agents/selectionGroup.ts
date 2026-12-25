import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { LABEL_ROOM, zoneOffsets } from "@/canvas/canvasFocus";
import { canvasStore, type CanvasView } from "@/canvas/canvasStore";
import { createGroupFrame, groupInfoOf, type Rect } from "@/canvas/groups";
import { nestFrameAround, nestsOf } from "@/canvas/nests";
import { NODE_SIZE, nodeKindOf } from "@/canvas/nodeElement";
import { cameraMotion, type CameraInput } from "@/canvas/viewActions";
import { nodesStore, terminalOf } from "@/store/nodes";
import { uiStore } from "@/store/ui";
import { workspacesStore } from "@/store/workspaces";
import { boxOf, containerOf } from "./arrangeDrawings";
import { anchorsOf, isGroupItem, strandedItems, withoutKeptOut } from "./attachments";
import { boundsOf, frameAround, overlap } from "./groupLayout";
import { nameAfterAgents, pantheonForNewGroup } from "./naming";
import { PANTHEONS } from "./names";
import { withNewNest } from "./nests";
import { placeBeside } from "./placeBeside";
import { screenRectOf } from "./placement";
import { spawnTreeOf } from "./spawnLayout";
import { isWire } from "./wires";

/** Why a selection cannot be grouped: see `groupingOf`. */
export type GroupingBlock = "groupSelected" | "alreadyGrouped" | "inTheWay" | "looseWithGroups" | "alreadyNested";

export interface Grouping {
  /** The terminals a group would wrap, in scene order. */
  terminals: ExcalidrawElement[];
  /**
   * What becomes a child of its frame, in scene order: the terminals, the items selected with them (see `groupingOf`),
   * each drawing whole, and the drawings standing wholly in their box.
   */
  members: ExcalidrawElement[];
  blocked: GroupingBlock | null;
  /** Two groups or more selected: the group frames a nest would hold (src/agents/nests.ts), in scene order; else absent. */
  nest?: string[];
}

/**
 * Whether a grouping makes a group: two members at least, one of them a node (a terminal, an output, a board, a
 * file…). Drawings alone are Excalidraw's to group (Ctrl+G, their own group of shapes), not a group of agents.
 */
export function canGroup(grouping: Grouping): boolean {
  if (grouping.nest) return grouping.nest.length >= 2;
  return grouping.members.length >= 2 && grouping.members.some((e) => nodeKindOf(e) !== null);
}

/**
 * An element that joins a group when selected for it: a terminal, or an item, which then moves, folds and arranges
 * with it: another node (an output, a board, a file, a git node, a sub-agent's card) or a drawing (a text, a shape,
 * an arrow, a line, a freehand stroke, an image, an embed). Not a Fleet, linked to its groups by a wire; nor a quick
 * note, which its watch keeps beside its host in no frame (src/nodes/note); nor a wire, routed between its nodes; nor
 * a frame (Excalidraw frames never nest).
 */
function joins(element: ExcalidrawElement): boolean {
  if (element.type === "frame" || element.type === "magicframe" || isWire(element)) return false;
  const kind = nodeKindOf(element);
  return kind !== "fleet" && kind !== "note";
}

/** A drawing, as opposed to a node: what a group takes in when it stands wholly in the group's box. */
const isDrawing = (element: ExcalidrawElement) => joins(element) && nodeKindOf(element) === null;

/**
 * `ids` with what goes with each drawing among them, so none is cut in two: the rest of its outermost Excalidraw group
 * (an agent's drawing is one, ./canvas/drawings.ts), a shape's or an arrow's label, a label's shape. Nodes are taken
 * as picked: an Excalidraw group never pulls an agent in.
 */
export function wholeDrawings(live: readonly ExcalidrawElement[], ids: ReadonlySet<string>): Set<string> {
  const byId = new Map(live.map((e) => [e.id, e]));
  const whole = new Set(ids);
  // A label picked alone takes its shape, then the shape its Excalidraw group, then each shape its label.
  for (const id of ids) {
    const element = byId.get(id);
    const container = element ? containerOf(element) : null;
    if (container && byId.has(container)) whole.add(container);
  }
  const groups = new Set(
    live.filter((e) => whole.has(e.id) && isDrawing(e) && (e.groupIds ?? []).length > 0).map((e) => e.groupIds[e.groupIds.length - 1]),
  );
  for (const e of live) if (isDrawing(e) && (e.groupIds ?? []).some((g) => groups.has(g))) whole.add(e.id);
  for (const e of live) {
    const container = containerOf(e);
    if (container && whole.has(container)) whole.add(e.id);
  }
  return new Set([...whole].filter((id) => byId.has(id) && joins(byId.get(id)!)));
}

/**
 * The room a terminal takes once open: a minimized one is a card now, but
 * expands to its old height, and Excalidraw clips a child to its frame.
 * Any other element: its own box.
 */
export function fullRect(terminal: ExcalidrawElement): Rect {
  const payload = terminalOf(nodesStore.getState().nodes[terminal.id]);
  if (!payload?.minimized) return { x: terminal.x, y: terminal.y, width: terminal.width, height: terminal.height };
  const width = Math.max(terminal.width, payload.expandedWidth ?? NODE_SIZE.terminal.width);
  const height = Math.max(terminal.height, payload.expandedHeight ?? NODE_SIZE.terminal.height);
  return { x: terminal.x, y: terminal.y, width, height };
}

/** Who spawned a terminal, as its node keeps it. */
function spawnerOf(nodeId: string): string | null {
  const record = nodesStore.getState().nodes[nodeId];
  return record?.kind === "terminal" ? (record.payload.spawnedBy ?? null) : null;
}

/**
 * The live terminals in no frame of the spawn families of the terminals of `selected`: "Group" takes them in with
 * them, as a link takes a family whole (./linkGroup.ts `splitFamily`). Left out, a sub-agent stood outside its family's
 * group, or under its frame as no member, and the group's Arrange did nothing (./arrange.ts `layable`).
 */
function looseFamilyOf(live: readonly ExcalidrawElement[], selected: readonly ExcalidrawElement[]): string[] {
  const family = new Set<string>();
  for (const terminal of selected) {
    if (nodeKindOf(terminal) !== "terminal" || family.has(terminal.id)) continue;
    for (const id of spawnTreeOf(live, spawnerOf, terminal.id)?.ids ?? []) family.add(id);
  }
  return live.filter((e) => family.has(e.id) && e.frameId === null && nodeKindOf(e) === "terminal").map((e) => e.id);
}

/**
 * What "Group" does with a selection: its terminals and its items join the
 * group, children of its frame, moving, folding and arranging with it (`joins`):
 * a text, a shape, an arrow, a freehand stroke, an image, an output, a board, a
 * file. A drawing joins whole (`wholeDrawings`: its Excalidraw group, an agent's
 * drawing, its labels). A Fleet or a quick note in the selection stays where it
 * is, outside the frame (a Fleet is linked to a group by a wire; a quick note's
 * watch keeps it beside its host). Excalidraw frames never nest, and a frame
 * holds only what is its child, so the selection is refused, with its reason,
 * rather than bent into a group that lies:
 * - it holds a frame, or a member already in one, a group's or a frame drawn by
 *   hand (pulling it out would leave that frame empty or overlapped by the new one);
 * - a node or frame that is not one of the members stands inside their box
 *   (Shift+click on either side of a terminal: the frame would show it in the
 *   group, and a drag of the group would leave it behind). What the members
 *   carry is not in the way: a quick note of one of them, which its own watch
 *   keeps beside its host (src/nodes/note), so it goes where the group goes, and
 *   Arrange puts it right of its host, between two terminals; and an output one
 *   of them showed (src/nodes/output) or a board it opened (open_board), which
 *   belongs in its agent's group and becomes a member of it. A drawing is never
 *   in the way: one standing wholly in the box joins the group, as Excalidraw
 *   takes into a frame what is dropped in it; one across its edge stays out. See
 *   `groupBox`.
 * It groups when `canGroup`: drawings alone are Excalidraw's (Ctrl+G).
 * The box is checked for a single terminal too: linking two agents may make a
 * group around one of them (./linkGroup.ts).
 */
export function groupingOf(elements: readonly ExcalidrawElement[], ids: readonly string[]): Grouping {
  const chosen = new Set(ids);
  const live = elements.filter((e) => !e.isDeleted);
  const selected = live.filter((e) => chosen.has(e.id));
  const terminals = selected.filter((e) => nodeKindOf(e) === "terminal");
  const nesting = nestingOf(live, selected);
  if (nesting) return { terminals, members: [], ...nesting };
  // A group holds a family (./spawnGroup.ts): a selected agent's sub-agents and spawner in no frame come with it.
  const picked = wholeDrawings(live, new Set([...selected.filter(joins).map((e) => e.id), ...looseFamilyOf(live, selected)]));
  const chosenMembers = live.filter((e) => picked.has(e.id));
  if (selected.some((e) => e.type === "frame")) return { terminals, members: chosenMembers, blocked: "groupSelected" };
  if (chosenMembers.some((e) => e.frameId)) return { terminals, members: chosenMembers, blocked: "alreadyGrouped" };
  if (chosenMembers.length === 0) return { terminals, members: chosenMembers, blocked: null };
  const { box, carried, enclosed } = groupBox(live, chosenMembers);
  const members = live.filter((e) => picked.has(e.id) || enclosed.has(e.id));
  const inside = new Set(members.map((m) => m.id));
  const inTheWay = live.some((e) => !inside.has(e.id) && !carried.has(e.id) && (e.type === "frame" || nodeKindOf(e) !== null) && overlap(e, box) > 0);
  return { terminals, members, blocked: inTheWay ? "inTheWay" : null };
}

/**
 * A selection that touches two groups or more (a group's frame, or any of its members, counts as the group): "Group"
 * makes a nest around them (src/agents/nests.ts), each keeping its frame, its name and its members. Refused, with its
 * reason, rather than bent:
 * - something selected stands in no group (a loose terminal, a text): group the loose ones first, then the groups
 *   (`looseWithGroups`); a wire or a member's quick note is no such thing;
 * - one of the groups is a nest, or stands in one: one level only (`alreadyNested`);
 * - a node or a frame that is none of theirs stands in the nest's box (`inTheWay`).
 * Null when the selection touches fewer than two groups: an ordinary grouping.
 */
function nestingOf(live: readonly ExcalidrawElement[], selected: readonly ExcalidrawElement[]): { nest: string[]; blocked: GroupingBlock | null } | null {
  const byId = new Map(live.map((e) => [e.id, e]));
  const groupOf = (e: ExcalidrawElement): string | null => {
    if (groupInfoOf(e)) return e.id;
    const frame = e.frameId ? byId.get(e.frameId) : undefined;
    return frame && groupInfoOf(frame) ? frame.id : null;
  };
  const touched = [...new Set(selected.map(groupOf).filter((id): id is string => id !== null))];
  if (touched.length < 2) return null;
  const nest = live.filter((e) => touched.includes(e.id)).map((e) => e.id);
  const anchorOf = anchorsOf(live);
  const carried = (e: ExcalidrawElement) => {
    const anchor = anchorOf(e)?.anchor;
    const host = anchor ? byId.get(anchor) : undefined;
    return host !== undefined && host.frameId !== null && touched.includes(host.frameId);
  };
  if (selected.some((e) => groupOf(e) === null && !isWire(e) && !carried(e))) return { nest, blocked: "looseWithGroups" };
  // In a nest: both agreeing, the nest live (a link kept to a nest deleted, for an undo, is none).
  const nests = nestsOf(live);
  const nested = new Set([...nests.values()].flatMap((children) => children.map((c) => c.id)));
  if (touched.some((id) => nests.has(id) || nested.has(id))) return { nest, blocked: "alreadyNested" };
  const box = nestFrameAround(live.filter((e) => touched.includes(e.id)));
  const theirs = (e: ExcalidrawElement) => touched.includes(e.id) || (e.frameId !== null && touched.includes(e.frameId)) || carried(e);
  const inTheWay = live.some((e) => !theirs(e) && (e.type === "frame" || nodeKindOf(e) !== null) && overlap(e, box) > 0);
  return { nest, blocked: inTheWay ? "inTheWay" : null };
}

/**
 * What a group of `members` holds on the canvas: their box (a terminal's as it
 * stands open, `fullRect`; a drawing's, its points included), grown around what
 * they carry that stands in it (a stack of notes may run past the terminals'
 * bottom, an output too), and `carried`, every quick note kept beside one of
 * them and every output or board one of them made (`isGroupItem`). The frame
 * goes around this box, so this box is the one nothing else may stand in.
 * `outputs` are the carried outputs and boards it holds: they become members
 * of the group, and so, placed beside their agent, do the ones outside the box
 * (`withNewGroup`), but for the ones the user took out of their agent's frame. A
 * carried note stays in no frame (its watch keeps it beside its host).
 * `enclosed`: the drawings in no frame that
 * stand wholly in the box, each whole, which join the group too.
 */
function groupBox(
  live: readonly ExcalidrawElement[],
  members: readonly ExcalidrawElement[],
): { box: Rect; carried: Set<string>; outputs: Set<string>; enclosed: Set<string> } {
  const memberIds = new Set(members.map((t) => t.id));
  const anchorOf = anchorsOf(live);
  const items = live.filter((e) => {
    const attachment = anchorOf(e);
    if (memberIds.has(e.id) || !attachment || !memberIds.has(attachment.anchor)) return false;
    return attachment.beside === true || isGroupItem(e);
  });
  const held: Rect[] = members.map((m) => (nodeKindOf(m) === "terminal" ? fullRect(m) : boxOf(m)));
  const outputs = new Set<string>();
  let box = boundsOf(held);
  // An item taken in grows the box, which may reach the next one (a stack of notes).
  let waiting = items;
  for (;;) {
    const reached = waiting.filter((n) => overlap(n, box) > 0);
    if (reached.length === 0) break;
    held.push(...reached);
    for (const item of reached) if (isGroupItem(item)) outputs.add(item.id);
    box = boundsOf(held);
    waiting = waiting.filter((n) => !reached.includes(n));
  }
  const carried = new Set(items.map((n) => n.id));
  // A drawing wholly in the box would show in the group and stay behind on its drag: it joins, whole, or not at all.
  const loose = live.filter((e) => isDrawing(e) && !e.frameId && !memberIds.has(e.id) && !carried.has(e.id));
  const within = (e: ExcalidrawElement) => {
    const b = boxOf(e);
    return b.x >= box.x && b.y >= box.y && b.x + b.width <= box.x + box.width && b.y + b.height <= box.y + box.height;
  };
  const fits = new Set(loose.filter(within).map((e) => e.id));
  const enclosed = new Set<string>();
  for (const id of fits) {
    if (enclosed.has(id)) continue;
    const whole = [...wholeDrawings(live, new Set([id]))].filter((other) => !memberIds.has(other));
    if (whole.every((other) => fits.has(other))) for (const other of whole) enclosed.add(other);
  }
  return { box, carried, outputs, enclosed };
}

/** Why a selection's Ungroup is greyed: see `ungroupingOf`. */
export type UngroupingBlock = "manyGroups" | "outsideGroup";

/**
 * What "Ungroup" does with a selection: a dummyPlane group's frame goes (`group`), or
 * Excalidraw's groups of drawings come apart (`shapes`, their ids). Null when it has
 * nothing to ungroup: the key and the ring's place are then Excalidraw's and Group's.
 */
export type Ungrouping =
  | { kind: "group"; groupId: string | null; blocked: UngroupingBlock | null }
  | { kind: "shapes"; groupIds: string[]; blocked: null };

/**
 * What "Ungroup" does with the selection `ids` (Ctrl+Shift+G, the selection ring, the palette):
 * - A dummyPlane group, when the selection holds its frame or one of its members (a terminal,
 *   a Fleet): the whole group, as its menu's Ungroup does, a single member selected included
 *   (as Excalidraw ungroups a group from any of its elements). Greyed when the selection spans
 *   several groups (`manyGroups`) or holds something outside the frame (`outsideGroup`). What
 *   else sits in the frame (a drawing, a quick note) is not a member: selected with members it
 *   is not outside either; alone, it ungroups as a drawing. Nor is a member's quick note outside,
 *   though it is in no frame: a box around the group takes it with the rest.
 * - Else Excalidraw's groups of drawings, with no terminal in the selection: the outermost
 *   group of each selected element, as Excalidraw's own Ungroup takes them (`editingGroupId`,
 *   the group entered by a double-click, and those around it are kept), a group of one
 *   element left aside.
 */
export function ungroupingOf(elements: readonly ExcalidrawElement[], ids: readonly string[], editingGroupId: string | null = null): Ungrouping | null {
  const chosen = new Set(ids);
  const live = elements.filter((e) => !e.isDeleted);
  const selected = live.filter((e) => chosen.has(e.id));
  if (selected.length === 0) return null;
  const groupFrames = new Set(live.filter((e) => groupInfoOf(e) !== null).map((e) => e.id));
  // Its members are its terminals and a Fleet dragged in. A quick note, an output or a board in its frame is not one:
  // alone, it never ungroups the group (it has no ring of its own, and opens the selection's).
  const member = (e: ExcalidrawElement) => nodeKindOf(e) === "terminal" || nodeKindOf(e) === "fleet";
  const homes = new Set(
    selected.flatMap((e) => {
      if (groupFrames.has(e.id)) return [e.id];
      return e.frameId && groupFrames.has(e.frameId) && member(e) ? [e.frameId] : [];
    }),
  );
  if (homes.size > 1) return { kind: "group", groupId: null, blocked: "manyGroups" };
  if (homes.size === 1) {
    const [groupId] = homes;
    // A member's quick note is in no frame (src/nodes/note), yet stands beside it and goes with it: not outside.
    const anchorOf = anchorsOf(live);
    const byId = new Map(live.map((e) => [e.id, e]));
    const carried = (e: ExcalidrawElement) => {
      const attachment = anchorOf(e);
      return attachment?.beside === true && byId.get(attachment.anchor)?.frameId === groupId;
    };
    const outside = selected.some((e) => e.id !== groupId && e.frameId !== groupId && !carried(e));
    return outside ? { kind: "group", groupId, blocked: "outsideGroup" } : { kind: "group", groupId, blocked: null };
  }
  if (selected.some((e) => nodeKindOf(e) === "terminal")) return null;
  const outermost = new Set(
    selected.flatMap((e) => {
      const own = e.groupIds ?? [];
      const at = editingGroupId ? own.indexOf(editingGroupId) : -1;
      const groupIds = at > -1 ? own.slice(0, at) : own;
      return groupIds.length > 0 ? [groupIds[groupIds.length - 1]] : [];
    }),
  );
  const groupIds = [...outermost].filter((id) => live.filter((e) => e.groupIds?.includes(id)).length >= 2);
  return groupIds.length > 0 ? { kind: "shapes", groupIds, blocked: null } : null;
}

/** The label sits `LABEL_ROOM` above its frame (GroupLabels), in the work area: under the glass bars, clear of the rails and of an occupied lane. */
function labelShows(frame: Rect, view: CanvasView): boolean {
  const { x, y } = screenRectOf(frame, view);
  const top = y - LABEL_ROOM;
  const area = zoneOffsets();
  return x >= area.left && x < view.width - area.right && top >= area.top && top + LABEL_ROOM <= view.height - area.bottom;
}

/**
 * `elements` with `members` (a grouping `groupingOf` lets through: terminals,
 * and the items selected with them) wrapped in a new general group of
 * `pantheon`, named after it, and that group's frame. The frame fits the
 * members and what they carry between them: the outputs they showed and the
 * boards they opened join the group with them (the ones the frame does not
 * reach are placed beside their agent, the frame grown to hold them, unless the
 * user took them out of their agent's frame), and so do the drawings
 * standing wholly in their box; a quick note stays in no frame, as beside any
 * grouped terminal (a frame would clip it, and the note watch takes it out
 * again). The frame comes last: Excalidraw keeps a frame above its children.
 * Nothing moves, but for an output or a board the frame does not reach: it is put
 * beside its agent (./placeBeside.ts), which grows the frame and makes room for it, clear of `avoid` (an occupied lane).
 */
export function withNewGroup(
  elements: readonly ExcalidrawElement[],
  members: readonly ExcalidrawElement[],
  pantheon: string,
  avoid: readonly Rect[] = [],
  /** The agents it is named after: its members, and one about to join it (`withLinkGroup`). */
  named: readonly string[] = members.map((m) => m.id),
): { elements: ExcalidrawElement[]; frame: ExcalidrawElement } {
  const live = elements.filter((e) => !e.isDeleted);
  const { box, outputs, enclosed } = groupBox(live, members);
  const frame = newGroupFrame(live, box, pantheon, named);
  const children = new Set([...members.map((t) => t.id), ...outputs, ...enclosed]);
  // One the frame covers, or the user picked, is in the group for good: no longer one the user took out.
  const grouped = [...elements.map((e) => (children.has(e.id) ? withoutKeptOut(newElementWith(e, { frameId: frame.id })) : e)), frame];
  // What the members showed or opened and the frame does not reach, outside every frame (shown before they were grouped):
  // beside its agent in the group as it would have been after, the frame grown to hold it; never the ones the user took out.
  // Not a locked one: the user pinned it where it stands, and it would have to move.
  const stranded = strandedItems(live, new Set(members.map((m) => m.id))).filter((e) => !children.has(e.id) && !e.locked);
  if (stranded.length === 0) return { elements: grouped, frame };
  const anchorOf = anchorsOf(live);
  let next: readonly ExcalidrawElement[] = grouped;
  for (const item of stranded) {
    next = placeBeside(
      next.filter((e) => e.id !== item.id),
      item,
      anchorOf(item)!.anchor,
      avoid,
    );
  }
  return { elements: [...next], frame: next.find((e) => e.id === frame.id) ?? frame };
}

/**
 * The frame of a new general group of `pantheon` around `box`, not among `elements` yet. Named after the agents
 * `named` (`nameAfterAgents`), else by the set's name. Another group may have that name already: this one is numbered
 * ("Marvel 2"), as two groups are told apart by it.
 */
export function newGroupFrame(elements: readonly ExcalidrawElement[], box: Rect, pantheon: string, named: readonly string[] = []): ExcalidrawElement {
  const live = elements.filter((e) => !e.isDeleted);
  const name = freeGroupName(live, nameAfterAgents(named) ?? PANTHEONS.find((p) => p.id === pantheon)?.label ?? pantheon);
  return createGroupFrame(frameAround([box]), name, { role: "general", pantheon });
}

/** `label`, else `label 2`, `label 3`…: the first no group of `live` is named. */
function freeGroupName(live: readonly ExcalidrawElement[], label: string): string {
  const taken = new Set(live.flatMap((e) => (e.type === "frame" && groupInfoOf(e) ? [e.name ?? ""] : [])));
  if (!taken.has(label)) return label;
  for (let n = 2; ; n++) if (!taken.has(`${label} ${n}`)) return `${label} ${n}`;
}

/**
 * Wraps the selected terminals and items in a new group (`withNewGroup`) and starts naming
 * it: the frame and the members' `frameId` are one scene update, so one undo
 * takes the group back. The group is selected, so a drag moves it whole;
 * Excalidraw moves a frame's children with it. The view, when it must move to
 * show the label, moves as `input` asked (cameraMotion). Returns the frame's id,
 * or null when there is nothing to group.
 */
export function groupSelection(ids: readonly string[], input: CameraInput): string | null {
  const { api } = canvasStore.getState();
  const workspaceId = workspacesStore.getState().activeId;
  if (!api || !workspaceId) return null;
  const elements = api.getSceneElementsIncludingDeleted();
  const grouping = groupingOf(elements, ids);
  if (grouping.blocked || !canGroup(grouping)) return null;
  // Two groups or more: a nest around them (src/agents/nests.ts).
  const made = grouping.nest ? withNewNest(elements, grouping.nest, pantheonForNewGroup(workspaceId)) : null;
  const { elements: next, frame } =
    made ??
    withNewGroup(
      elements,
      grouping.members,
      pantheonForNewGroup(
        workspaceId,
        undefined,
        grouping.members.map((m) => m.id),
      ),
    );
  api.updateScene({
    elements: next,
    appState: { selectedElementIds: { [frame.id]: true }, selectedGroupIds: {}, activeEmbeddable: null },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  requestAnimationFrame(() => {
    // Its label's field takes the name, so the label must show: scrolled to, without `focusGroup`, whose
    // hand-back to the canvas would clear the selection and blur the field.
    if (!labelShows(frame, canvasStore.getState().view)) {
      const offsets = zoneOffsets();
      api.scrollToContent(frame, { fitToViewport: true, viewportZoomFactor: 0.9, ...cameraMotion(input), maxZoom: 1, canvasOffsets: { ...offsets, top: offsets.top + LABEL_ROOM } });
    }
    uiStore.getState().setRenamingGroup(frame.id);
  });
  return frame.id;
}
