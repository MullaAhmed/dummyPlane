import type {
  ExcalidrawArrowElement,
  ExcalidrawElbowArrowElement,
  ExcalidrawElement,
  FixedPoint,
  FixedPointBinding,
} from "@excalidraw/excalidraw/element/types";
import { currentPalette, PALETTES, type ThemeChoice } from "@/app/theme";
import { groupAt, groupInfoOf, type SceneFrame } from "@/canvas/groups";
import { findAnyNodeAt, findTerminalAt } from "@/canvas/hitTest";
import { nodeKindOf } from "@/canvas/nodeElement";
import { sceneColorFor } from "@/theme/sceneColors";
import { COLUMN_GAP, GROUP_GAP } from "./groupLayout";
import type { Point } from "./terminals";

/**
 * What a wire looks like at rest, by palette: its accent worked into its canvas until it stands back behind the nodes
 * and still reads (3:1 on the canvas or more: wires.test.ts). Whose line is whose is for the picked agent's, which are
 * drawn over these in the accent itself (`@/canvas/overlay/WireActivity`). A tone, not an opacity: the lines of a
 * family run over one another along its trunk, and would add up there to a line darker than any of them.
 */
const WIRE_AT_REST: Record<ThemeChoice, string> = {
  calm: "#6D8170",
  // Over a picture, whose own greys it must stand off: lighter than the canvas alone would ask.
  expressive: "#818284",
};

/**
 * The color a wire is stored in under `palette`: its tone at rest as the canvas must show it. A light palette shows a
 * stored color as is; Excalidraw's dark filter shows another, so the tone goes through `toSceneColor` there.
 */
export function wireColor(palette: ThemeChoice): string {
  return sceneColorFor(WIRE_AT_REST[palette], PALETTES[palette].scheme);
}

/**
 * The colors wires were stored in before: under the palettes' former accents (calm's pink, and the scene colors of
 * the removed Electric's and expressive's), then in each palette's own accent at full strength (calm's, Electric's, and
 * the one expressive and the removed Frosted Glass shared), and tones at rest as their canvas stored them: Electric's
 * (`#3d469b`), expressive's former one (`#979798`) and Frosted Glass's (`#7c7d7f`, expressive's today). Still
 * palette colors, not the user's picks: a wire in one takes today's.
 */
const FORMER_PALETTE_WIRE_COLORS = ["#f52b94", "#546100", "#f25500", "#173f32", "#010001", "#000000", "#3d469b", "#979798", "#7c7d7f"];

/** Whether `color` is the color some palette draws a wire in, now or before: one the user did not pick. */
export function isPaletteWireColor(color: string): boolean {
  const stored = color.toLowerCase();
  return FORMER_PALETTE_WIRE_COLORS.includes(stored) || (Object.keys(PALETTES) as ThemeChoice[]).some((palette) => wireColor(palette).toLowerCase() === stored);
}

/** The terracotta wires were drawn with before: a wire still in it takes the palette's color when it is elbowed. */
const FORMER_WIRE_COLOR = "#c2603f";

// Excalidraw 0.18.1's constants (tests cannot load Excalidraw):
/**
 * FIXED_BINDING_DISTANCE: an elbow arrow's end stands this far off the element
 * it joins. Excalidraw only keeps a fixed point at that distance as it is.
 */
const GAP = 5;
/** The middle of a side as normalizeFixedPoint stores it (0.5 becomes 0.5001): restore() leaves it as is. */
const MIDDLE = 0.5001;
/** BASE_PADDING: how far a route keeps off the elements it goes around. */
const DETOUR = 40;
/** DEDUP_TRESHOLD: a step shorter than this is no step. */
const STRAIGHT = 1;

const random = () => Math.floor(Math.random() * 2 ** 31);

/** What a fleet is wired to. */
export interface Links {
  groupIds: string[];
  nodeIds: string[];
}

export const NO_LINKS: Links = { groupIds: [], nodeIds: [] };

export function isWire(element: ExcalidrawElement): boolean {
  const data = element.customData?.dummyplane as { kind?: unknown } | undefined;
  return data?.kind === "wire";
}

/**
 * A wire from an agent, or a Fleet, to the sub-agent it opened with
 * spawn_agent, its start bound to the parent: never a fleet's link to its team
 * (`fleetTargets`), and the upkeep keeps the mark through an orphaning and its undo.
 */
export function isSpawnWire(element: ExcalidrawElement): boolean {
  const data = element.customData?.dummyplane as { kind?: unknown; spawn?: unknown } | undefined;
  return data?.kind === "wire" && data.spawn === true;
}

/**
 * A wire drawn because a message passed between its two ends, which no wire
 * joined (./talkWires.ts): dashed, so it reads apart from the others by its
 * stroke, not its colour alone. Never a fleet's link to its team
 * (`fleetTargets`); between two terminals it is an agent link like any wire.
 */
export function isTalkWire(element: ExcalidrawElement): boolean {
  const data = element.customData?.dummyplane as { kind?: unknown; talk?: unknown } | undefined;
  return data?.kind === "wire" && data.talk === true;
}

/**
 * A wire from a workspace's Decider to an autonomous agent it answers for (`@/autonomy/deciderWires`): dotted, drawn
 * from a fact the nodes keep (the agent's Autonomous switch, the Decider on the canvas) and taken away with it. It shows
 * who answers for whom and lights when a wait or an answer passes; it is no agent link: neither end may message or
 * read the other over it (`isAgentLink`), the Decider's own tools are its only reach.
 */
export function isDeciderWire(element: ExcalidrawElement): boolean {
  const data = element.customData?.dummyplane as { kind?: unknown; decider?: unknown } | undefined;
  return data?.kind === "wire" && data.decider === true;
}

/** What a wire's mark says besides that it is one: why it was drawn, and how it is routed. */
export interface WireFlags {
  /** From an agent, or a Fleet, to the sub-agent it opened (`isSpawnWire`). */
  spawn?: boolean;
  /** Drawn because a message passed (`isTalkWire`). */
  talk?: boolean;
  /** From a Decider to an autonomous agent it answers for (`isDeciderWire`). */
  decider?: boolean;
  /** A vertical tree's wire from a parent to a child it laid out under it: out of the parent's bottom, into the child's top (./treeLayout.ts). */
  down?: boolean;
  /** A `down` wire to a child in a later row: round the riser left of the parent's children. */
  riser?: boolean;
  /** In a family's group, a parent and a sub-agent its layout put in the column right of it: along the one trunk they all share (./familyLayout.ts). */
  trunk?: boolean;
  /** In a family's group, a parent and what it made, which its layout put under it: straight down from the parent. */
  under?: boolean;
}

const FLAG_NAMES = ["spawn", "talk", "decider", "down", "riser", "trunk", "under"] as const;

/** The flags `element`'s wire mark carries. */
export function wireFlagsOf(element: ExcalidrawElement): WireFlags {
  const data = element.customData?.dummyplane as Record<string, unknown> | undefined;
  const flags: WireFlags = {};
  for (const name of FLAG_NAMES) if (data?.[name] === true) flags[name] = true;
  return flags;
}

/** A wire's mark with `flags`, only those set: `{ kind: "wire" }` for a plain wire. */
export function wireMark(flags: WireFlags): Record<string, unknown> {
  const mark: Record<string, unknown> = { kind: "wire" };
  for (const name of FLAG_NAMES) if (flags[name]) mark[name] = true;
  return mark;
}

/** Whether two sets of flags say the same. */
export function sameFlags(a: WireFlags, b: WireFlags): boolean {
  return FLAG_NAMES.every((name) => Boolean(a[name]) === Boolean(b[name]));
}

/** `element`'s customData with its wire mark carrying `flags` instead, whatever else its mark and its data hold kept. */
export function withWireFlags(element: ExcalidrawElement, flags: WireFlags): Record<string, unknown> {
  const data = (element.customData?.dummyplane as Record<string, unknown> | undefined) ?? {};
  const rest = Object.fromEntries(Object.entries(data).filter(([key]) => !(FLAG_NAMES as readonly string[]).includes(key)));
  return { ...element.customData, dummyplane: { ...rest, ...wireMark(flags) } };
}

/** What a wire that is not drawn keeps to be drawn again as it was (`customData.hiddenWire`). */
interface HiddenWire {
  opacity: number;
  locked: boolean;
}

const hiddenWireOf = (element: ExcalidrawElement): HiddenWire | null => {
  const kept = element.customData?.hiddenWire as Partial<HiddenWire> | undefined;
  return kept && typeof kept.opacity === "number" && typeof kept.locked === "boolean" ? { opacity: kept.opacity, locked: kept.locked } : null;
};

/**
 * Whether a wire is in the scene without being drawn (./wireRest.ts says which): another line says the same already. It
 * still links what it joins, so whoever reads links from the scene (the boards, the messages, the family) never asks
 * this. Clear and locked: the pointer, the selection and the eraser do not meet it.
 */
export function isHiddenWire(element: ExcalidrawElement): boolean {
  return hiddenWireOf(element) !== null;
}

/** `elements` with exactly the wires `ids` not drawn, every other one drawn as it was. The scene itself when that is so. */
export function withWiresHidden<T extends ExcalidrawElement>(elements: readonly T[], ids: ReadonlySet<string>): readonly T[] {
  let any = false;
  const next = elements.map((e) => {
    const kept = hiddenWireOf(e);
    const hide = !e.isDeleted && ids.has(e.id);
    // A deleted one keeps what it is: an undo that brings it back is followed by this again.
    if (e.isDeleted || hide === (kept !== null)) return e;
    any = true;
    const { hiddenWire: _kept, ...customData } = e.customData ?? {};
    const fields = hide
      ? { opacity: 0, locked: true, customData: { ...e.customData, hiddenWire: { opacity: e.opacity, locked: e.locked } } }
      : { opacity: kept!.opacity, locked: kept!.locked, customData };
    return { ...e, ...fields, version: e.version + 1, versionNonce: random(), updated: Date.now() } as T;
  });
  return any ? next : elements;
}

/** What a fleet can be wired to: a group's frame or a terminal (not a plain frame). */
function isWireTarget(element: ExcalidrawElement | undefined): element is ExcalidrawElement {
  return element !== undefined && !element.isDeleted && (groupInfoOf(element) !== null || nodeKindOf(element) === "terminal");
}

/** The element at the other end of an arrow bound to `fleetId`, either way round. */
function otherEnd(arrow: ExcalidrawElement, fleetId: string): string | null {
  if (arrow.type !== "arrow") return null;
  const start = arrow.startBinding?.elementId;
  const end = arrow.endBinding?.elementId;
  if (start === fleetId) return end ?? null;
  if (end === fleetId) return start ?? null;
  return null;
}

/**
 * The groups and terminals wired to a fleet, from the arrows of the
 * scene: deleting an arrow or its target cuts the link. Not its
 * spawn wires: a sub-agent it opened with spawn_agent is not on its team; nor
 * its talk wires: a message that passed puts nobody on it.
 */
export function fleetTargets(elements: readonly ExcalidrawElement[], fleetId: string): Links {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const links: Links = { groupIds: [], nodeIds: [] };
  for (const element of elements) {
    if (element.isDeleted || isSpawnWire(element) || isTalkWire(element)) continue;
    const otherId = otherEnd(element, fleetId);
    const other = otherId ? byId.get(otherId) : undefined;
    if (!isWireTarget(other)) continue;
    if (groupInfoOf(other)) {
      if (!links.groupIds.includes(other.id)) links.groupIds.push(other.id);
    } else if (!links.nodeIds.includes(other.id)) {
      links.nodeIds.push(other.id);
    }
  }
  return links;
}

/** The links of every fleet of the scene. */
export function fleetLinks(elements: readonly ExcalidrawElement[]): Record<string, Links> {
  return Object.fromEntries(
    elements
      .filter((e) => !e.isDeleted && nodeKindOf(e) === "fleet")
      .map((o) => [o.id, fleetTargets(elements, o.id)]),
  );
}

export function sameLinks(a: Record<string, Links>, b: Record<string, Links>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  const same = (x: readonly string[], y: readonly string[]) => x.length === y.length && x.every((id, i) => id === y[i]);
  return keys.every((k) => b[k] !== undefined && same(a[k].groupIds, b[k].groupIds) && same(a[k].nodeIds, b[k].nodeIds));
}

type Side = "left" | "right" | "top" | "bottom";
type Box = Pick<ExcalidrawElement, "x" | "y" | "width" | "height">;

/**
 * The sides a wire leaves `from` by and reaches `to` by: facing each other,
 * side by side first, else one above the other. Boxes that overlap (an
 * fleet dropped on a group's frame) are both reached on the side of
 * `to` nearer the middle of `from`.
 */
function wireSides(from: Box, to: Box): [Side, Side] {
  const room = 2 * GAP;
  if (to.x >= from.x + from.width + room) return ["right", "left"];
  if (to.x + to.width <= from.x - room) return ["left", "right"];
  if (to.y >= from.y + from.height + room) return ["bottom", "top"];
  if (to.y + to.height <= from.y - room) return ["top", "bottom"];
  const middle = from.x + from.width / 2;
  const side = middle - to.x <= to.x + to.width - middle ? "left" : "right";
  return [side, side];
}

/** Whether a vertical tree's wire still leaves the bottom of `from` for the top of `to`: flagged so, and `to` below `from`. */
const runsDown = (from: Box, to: Box, tree: TreeRoute): boolean => tree.down === true && to.y >= from.y + from.height + 2 * GAP;

/** The sides a wire joins: a tree's run down, else the ones that face each other. */
const sidesOf = (from: Box, to: Box, down: boolean): [Side, Side] => (down ? ["bottom", "top"] : wireSides(from, to));

/** Excalidraw's fixed point `ratio` along a side (its middle by default), GAP out: ratios of the box's width and height. */
function fixedPointOf(box: Box, side: Side, ratio = MIDDLE): FixedPoint {
  const out = (size: number) => GAP / (size || 1);
  switch (side) {
    case "left":
      return [-out(box.width), ratio];
    case "right":
      return [1 + out(box.width), ratio];
    case "top":
      return [ratio, -out(box.height)];
    case "bottom":
      return [ratio, 1 + out(box.height)];
  }
}

/** Where a fixed point is on the scene, as Excalidraw places it (nodes and frames are not rotated). */
function scenePoint(box: Box, [ratioX, ratioY]: FixedPoint): Point {
  return { x: box.x + box.width * ratioX, y: box.y + box.height * ratioY };
}

/**
 * An orthogonal route from `start` to `end`, relative to `start`: out of the
 * start side, across half way, into the end side; straight when the ends are
 * level, around DETOUR past the farther one when both are on the same side.
 */
function route(start: Point, [startSide, endSide]: [Side, Side], end: Point): [number, number][] {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (startSide === "top" || startSide === "bottom") {
    if (Math.abs(dx) < STRAIGHT) return [[0, 0], [0, dy]];
    return [[0, 0], [0, dy / 2], [dx, dy / 2], [dx, dy]];
  }
  if (startSide === endSide) {
    const across = startSide === "right" ? Math.max(0, dx) + DETOUR : Math.min(0, dx) - DETOUR;
    return [[0, 0], [across, 0], [across, dy], [dx, dy]];
  }
  if (Math.abs(dy) < STRAIGHT) return [[0, 0], [dx, 0]];
  return [[0, 0], [dx / 2, 0], [dx / 2, dy], [dx, dy]];
}

/** How a vertical tree's wire is routed: its `down` and `riser` flags. */
export type TreeRoute = Pick<WireFlags, "down" | "riser">;

/**
 * A vertical tree's route from `from` (the parent) to `to` (a child laid out
 * under it, ./treeLayout.ts), relative to `start`, out of the parent's bottom
 * and into the child's top, through the channels the layout leaves free. A child
 * of the first row: down to the middle of the gap under the parent, across,
 * down. A child of a later row (`riser`): down to the middle of the gap under
 * the parent, across to the riser COLUMN_GAP / 2 left of the parent (the
 * children's rows start at its left edge), down to the middle of the gap above
 * the child's row, across, down: the rows above are crossed in the channels
 * between them, never through a node. Read from the two boxes and the flags
 * alone, so every reroute draws the same route. Null when the boxes do not fit
 * the flags (the child is no longer below its parent): the wire takes the
 * plain route.
 */
function treeRoute(from: Box, to: Box, flags: TreeRoute, start: Point, end: Point): [number, number][] | null {
  if (!flags.down || to.y < from.y + from.height + 2 * GAP) return null;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const under = from.y + from.height + GROUP_GAP / 2 - start.y;
  const above = to.y - GROUP_GAP / 2 - start.y;
  const riser = from.x - COLUMN_GAP / 2 - start.x;
  // A riser needs the channel above the child's row below the one under the parent; else the first row's route.
  if (flags.riser && above - under >= STRAIGHT && under > 0 && dy - above >= STRAIGHT) {
    return [[0, 0], [0, under], [riser, under], [riser, above], [dx, above], [dx, dy]];
  }
  return route(start, ["bottom", "top"], end);
}

/** A route that is drawn as it says, whatever else is wired beside it: the fixed points it is bound by, its corners on the scene. */
interface OwnRoute {
  startPoint: FixedPoint;
  endPoint: FixedPoint;
  corners: Point[];
}

/** `route`, drawn from `a` to `b`, the other way round. */
const turned = (route: OwnRoute | null): OwnRoute | null => route && { startPoint: route.endPoint, endPoint: route.startPoint, corners: [...route.corners].reverse() };

/**
 * A parent's line to one of the sub-agents in the column right of it: out of the middle of its right side to the trunk,
 * half the gap left of the column, along it, and into the middle of the sub-agent's left side. Read from the two boxes
 * alone, so the lines to a whole column lie on one another until each leaves for its own: one trunk with a branch each.
 * Null when the two no longer stand so (one was dragged): the wire is routed as any other.
 */
function trunkRoute(from: Box, to: Box): OwnRoute | null {
  if (from.x > to.x) return turned(trunkRoute(to, from));
  const channel = to.x - GROUP_GAP / 2;
  if (channel - (from.x + from.width) < CLEARANCE) return null;
  const startPoint = fixedPointOf(from, "right");
  const endPoint = fixedPointOf(to, "left");
  return { startPoint, endPoint, corners: cornersThrough(scenePoint(from, startPoint), ["right", "left"], scenePoint(to, endPoint), channel) };
}

/**
 * A parent's line to what it made, standing under it: straight down from the middle of the parent, or as near to it as
 * the two share. One further down the stack is reached behind what stands above it. Null when they share no width.
 */
function underRoute(from: Box, to: Box): OwnRoute | null {
  if (from.y > to.y) return turned(underRoute(to, from));
  const left = Math.max(from.x, to.x) + CLEARANCE;
  const right = Math.min(from.x + from.width, to.x + to.width) - CLEARANCE;
  if (left > right || to.y < from.y + from.height + 2 * GAP) return null;
  const x = Math.min(right, Math.max(left, from.x + from.width * MIDDLE));
  const startPoint = fixedPointOf(from, "bottom", (x - from.x) / from.width);
  const endPoint = fixedPointOf(to, "top", (x - to.x) / to.width);
  return { startPoint, endPoint, corners: [scenePoint(from, startPoint), scenePoint(to, endPoint)] };
}

/** Whether `to` stands under `from`, where a line straight down reaches it. */
export const standsUnder = (from: Box, to: Box): boolean => from.y <= to.y && underRoute(from, to) !== null;

export type ElbowForm = Pick<
  ExcalidrawElbowArrowElement,
  | "x"
  | "y"
  | "width"
  | "height"
  | "angle"
  | "points"
  | "lastCommittedPoint"
  | "elbowed"
  | "roundness"
  | "roughness"
  | "startBinding"
  | "endBinding"
  | "fixedSegments"
  | "startIsSpecial"
  | "endIsSpecial"
>;

/**
 * An elbow arrow from `from` to `to` as they stand: bound by fixed points at
 * the middle of the sides that face each other, routed through them. Excalidraw
 * routes it again from those fixed points whenever the user moves one of the
 * two (not when the app does). Arrange gives it to a drawn elbow arrow whose
 * ends it moved apart (./arrangeDrawings.ts). A vertical tree's wire (`route`
 * down) leaves the bottom of `from` and enters the top of `to` whichever sides
 * face each other (`treeRoute`), as long as `to` is below `from`.
 */
export function elbowForm(from: ExcalidrawElement, to: ExcalidrawElement, tree: TreeRoute = {}): ElbowForm {
  const down = runsDown(from, to, tree);
  const sides = sidesOf(from, to, down);
  const startPoint = fixedPointOf(from, sides[0]);
  const endPoint = fixedPointOf(to, sides[1]);
  const start = scenePoint(from, startPoint);
  const end = scenePoint(to, endPoint);
  const points = (down ? treeRoute(from, to, tree, start, end) : null) ?? route(start, sides, end);
  return formOf(from.id, to.id, startPoint, endPoint, start, points);
}

/** An elbow arrow's form from its route (`points`, relative to `start`) and the fixed points it is bound by. */
function formOf(fromId: string, toId: string, startPoint: FixedPoint, endPoint: FixedPoint, start: Point, points: [number, number][]): ElbowForm {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  // Focus and gap as Excalidraw's bindLinearElement writes them for an elbow arrow: the fixed point says it all.
  const binding = (elementId: string, fixedPoint: FixedPoint): FixedPointBinding => ({ elementId, focus: 0, gap: 0, fixedPoint });
  return {
    x: start.x,
    y: start.y,
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
    angle: 0 as ExcalidrawElbowArrowElement["angle"],
    points: points as unknown as ExcalidrawElbowArrowElement["points"],
    lastCommittedPoint: null,
    elbowed: true,
    // Excalidraw draws an elbow arrow's corners round whatever this says, and sets it to null.
    roundness: null,
    roughness: 0,
    startBinding: binding(fromId, startPoint),
    endBinding: binding(toId, endPoint),
    fixedSegments: null,
    startIsSpecial: false,
    endIsSpecial: false,
  };
}

/*
 * The wires of a scene laid out together (`wireForms`), so that who is wired to whom reads at a glance:
 * - each side of a node spreads the wires it holds (`slotsOf`), SLOT apart about its middle, in the order of their far
 *   ends along that side, so two wires never leave by one point and never cross at their node; a side with one wire
 *   keeps its middle, as before;
 * - a route goes round the nodes between its ends (`bestChannel`): its middle run takes the channel nearest the
 *   middle that crosses none, and when the facing sides cannot get by (a node right between two terminals of one
 *   column), the wire leaves and comes in by the same side, round the column's edge (`bestSides`);
 * - two runs that would lie on one another in one channel are drawn LANE apart, in the order that crosses neither, closer
 *   where the channel is too narrow for them all (`lanesSpread`);
 * - a vertical tree's wires (`down`) keep their trunk out of the middle of the parent's bottom, round the layout's channels;
 * - a family's (`trunk`, `under`) are the opposite of a fan: one line out of the parent that each sub-agent's leaves;
 * - one that is not drawn (`isHiddenWire`) is routed alone, through the middle of its sides, and takes no place from the others.
 * Read from the nodes alone, so laying the wires out again changes nothing. Excalidraw routes a wire again from its fixed
 * points while the user drags one of its ends: once they let go, the upkeep lays it out again (./wireUpkeep.ts).
 */

/** Air between two wires on one side of a node. */
const SLOT = 24;
/** The part of a side its wires spread over, about its middle: clear of a terminal's header and of its corners. */
const SLOT_SPAN = 0.6;
/** Air a route keeps off a node it goes round. */
const CLEARANCE = 12;
/** Air between two runs that share a channel. */
const LANE = 10;

/** Whether a wire leaves (or comes in by) this side across the x axis. */
const acrossX = (side: Side) => side === "left" || side === "right";

/** Whether the straight run from `a` to `b` goes through `box`: one that only runs along its edge does not. */
function runCrosses(a: Point, b: Point, box: Box): boolean {
  return Math.min(a.x, b.x) < box.x + box.width && Math.max(a.x, b.x) > box.x && Math.min(a.y, b.y) < box.y + box.height && Math.max(a.y, b.y) > box.y;
}

/** How many of `obstacles` the route through `corners` goes through. */
function crossings(corners: readonly Point[], obstacles: readonly Box[]): number {
  return obstacles.filter((box) => corners.some((corner, i) => i > 0 && runCrosses(corners[i - 1], corner, box))).length;
}

/**
 * A route's corners (scene points), from `start` leaving by `sides[0]` to `end` coming in by `sides[1]`, its middle run
 * in `channel` (an x when it leaves across x, else a y); straight when its ends are level.
 */
function cornersThrough(start: Point, [startSide, endSide]: [Side, Side], end: Point, channel: number): Point[] {
  // Level ends (within STRAIGHT): one straight run, as `route` draws it.
  if (acrossX(startSide)) {
    if (startSide !== endSide && Math.abs(end.y - start.y) < STRAIGHT) return [start, { x: end.x, y: start.y }];
    return [start, { x: channel, y: start.y }, { x: channel, y: end.y }, end];
  }
  if (startSide !== endSide && Math.abs(end.x - start.x) < STRAIGHT) return [start, { x: start.x, y: end.y }];
  return [start, { x: start.x, y: channel }, { x: end.x, y: channel }, end];
}

/** The channel `route` takes: half way across, or DETOUR past the farther end when both are on one side. */
function middleChannel(start: Point, [startSide, endSide]: [Side, Side], end: Point): number {
  const [a, b] = acrossX(startSide) ? [start.x, end.x] : [start.y, end.y];
  if (startSide !== endSide) return (a + b) / 2;
  return startSide === "right" || startSide === "bottom" ? Math.max(a, b) + DETOUR : Math.min(a, b) - DETOUR;
}

/**
 * The channel nearest the middle one whose route crosses the fewest of `obstacles`: the middle, or CLEARANCE off the
 * edge of a node in the way, between the two ends (past the farther one when both are on one side).
 */
function bestChannel(start: Point, sides: [Side, Side], end: Point, obstacles: readonly Box[]): { channel: number; crossed: number } {
  const middle = middleChannel(start, sides, end);
  const x = acrossX(sides[0]);
  const [a, b] = x ? [start.x, end.x] : [start.y, end.y];
  const same = sides[0] === sides[1];
  const far = sides[0] === "right" || sides[0] === "bottom";
  const allowed = (c: number) => (same ? (far ? c >= Math.max(a, b) + CLEARANCE : c <= Math.min(a, b) - CLEARANCE) : c > Math.min(a, b) && c < Math.max(a, b));
  const edges = obstacles.flatMap((o) => (x ? [o.x - CLEARANCE, o.x + o.width + CLEARANCE] : [o.y - CLEARANCE, o.y + o.height + CLEARANCE]));
  const candidates = [middle, ...(same ? [far ? Math.max(a, b) + CLEARANCE : Math.min(a, b) - CLEARANCE] : []), ...edges.filter(allowed)];
  let best = { channel: middle, crossed: crossings(cornersThrough(start, sides, end, middle), obstacles) };
  for (const channel of candidates) {
    const crossed = crossings(cornersThrough(start, sides, end, channel), obstacles);
    const nearer = Math.abs(channel - middle) < Math.abs(best.channel - middle) || (Math.abs(channel - middle) === Math.abs(best.channel - middle) && channel < best.channel);
    if (crossed < best.crossed || (crossed === best.crossed && nearer)) best = { channel, crossed };
  }
  return best;
}

/**
 * The sides a wire joins, clear of `obstacles` when it can be: the sides that face each other (`wireSides`), unless the
 * two nodes stand one above the other (or side by side), every route between them crosses a node, and one round the edge
 * of their column (their right or left sides; of their row, the top or bottom) crosses fewer.
 */
function bestSides(from: Box, to: Box, obstacles: readonly Box[]): [Side, Side] {
  const facing = wireSides(from, to);
  const crossedBy = (sides: [Side, Side]) => {
    const start = scenePoint(from, fixedPointOf(from, sides[0]));
    const end = scenePoint(to, fixedPointOf(to, sides[1]));
    return bestChannel(start, sides, end, obstacles).crossed;
  };
  let best = { sides: facing, crossed: crossedBy(facing) };
  if (best.crossed === 0 || facing[0] === facing[1]) return facing;
  // Only for two nodes one above the other (or side by side): round the edge of their column (or row). Further apart, a
  // route round the outside of both would circle whole groups: the facing sides take their best channel.
  const stacked = acrossX(facing[0]) ? Math.min(from.y + from.height, to.y + to.height) > Math.max(from.y, to.y) : Math.min(from.x + from.width, to.x + to.width) > Math.max(from.x, to.x);
  if (!stacked) return facing;
  const others: [Side, Side][] = acrossX(facing[0])
    ? [
        ["top", "top"],
        ["bottom", "bottom"],
      ]
    : [
        ["right", "right"],
        ["left", "left"],
      ];
  for (const sides of others) {
    const crossed = crossedBy(sides);
    if (crossed < best.crossed) best = { sides, crossed };
  }
  return best.sides;
}

/** A wire of the scene being laid out: its ends, its flags, the sides it joins and where on them. */
interface Planned {
  wire: ExcalidrawArrowElement;
  from: ExcalidrawElement;
  to: ExcalidrawElement;
  flags: WireFlags;
  down: boolean;
  sides: [Side, Side];
  ratios: [number, number];
}

/**
 * Where each wire meets each side it is on: `SLOT` apart about the side's middle (closer on a short side, within
 * SLOT_SPAN of it), in the order of the far ends along the side, so the wires fan out without crossing; one alone keeps
 * the middle. A vertical tree's trunk keeps the middle of its parent's bottom and of its child's top.
 */
function slotsOf(planned: Planned[]) {
  const sides = new Map<string, { plan: Planned; end: 0 | 1 }[]>();
  for (const plan of planned) {
    if (plan.down) continue;
    plan.sides.forEach((side, end) => {
      const node = end === 0 ? plan.from : plan.to;
      const key = `${node.id} ${side}`;
      sides.set(key, [...(sides.get(key) ?? []), { plan, end: end as 0 | 1 }]);
    });
  }
  for (const holders of sides.values()) {
    if (holders.length < 2) continue;
    const { plan, end } = holders[0];
    const node = end === 0 ? plan.from : plan.to;
    const along = acrossX(plan.sides[end]) ? (b: Box) => b.y + b.height / 2 : (b: Box) => b.x + b.width / 2;
    const across = acrossX(plan.sides[end]) ? (b: Box) => b.x + b.width / 2 : (b: Box) => b.y + b.height / 2;
    const farOf = (h: { plan: Planned; end: 0 | 1 }) => (h.end === 0 ? h.plan.to : h.plan.from);
    holders.sort((a, b) => along(farOf(a)) - along(farOf(b)) || across(farOf(a)) - across(farOf(b)) || (a.plan.wire.id < b.plan.wire.id ? -1 : 1));
    const length = acrossX(plan.sides[end]) ? node.height : node.width;
    const step = Math.min(SLOT, (SLOT_SPAN * length) / (holders.length - 1)) / (length || 1);
    holders.forEach((h, i) => {
      const ratio = 0.5 + (i - (holders.length - 1) / 2) * step;
      h.plan.ratios[h.end] = Math.abs(ratio - 0.5) < 1e-9 ? MIDDLE : ratio;
    });
  }
}

/** A route's middle run: the wire, its channel and the span it runs over, as `lanesSpread` reads them. */
interface Run {
  id: string;
  corners: Point[];
  /** Its channel runs along y (an x) when the wire leaves across x. */
  vertical: boolean;
  channel: number;
  /** Where it comes into the channel and where it leaves it, along the channel. */
  enter: number;
  leave: number;
  /** Which way it goes across the channel: +1 to higher x (or y). */
  way: 1 | -1;
  /** Both its ends on one side: out to the channel and back. */
  around: boolean;
  /** The frame both its ends stand in, which it stays inside of; null when there is none. */
  home: string | null;
}

/**
 * The free room across the channel the runs of `cluster` share, about `middle`: up to the nodes on each side of it, and
 * to the edges of the frame when all of them stand in one. Null when there is none to speak of.
 */
function laneRoom(cluster: readonly Run[], middle: number, boxes: readonly ExcalidrawElement[]): [number, number] | null {
  const { vertical, home } = cluster[0];
  const along = cluster.flatMap((r) => [r.enter, r.leave]);
  const [from, to] = [Math.min(...along), Math.max(...along)];
  let [low, high] = [-Infinity, Infinity];
  for (const box of boxes) {
    const [near, far] = vertical ? [box.x, box.x + box.width] : [box.y, box.y + box.height];
    if (box.type === "frame") {
      if (box.id !== home || cluster.some((r) => r.home !== home)) continue;
      [low, high] = [Math.max(low, near), Math.min(high, far)];
      continue;
    }
    const [start, end] = vertical ? [box.y, box.y + box.height] : [box.x, box.x + box.width];
    if (start >= to || end <= from) continue;
    if (far <= middle) low = Math.max(low, far);
    else if (near >= middle) high = Math.min(high, near);
  }
  return high - low > 2 * GAP ? [low + GAP, high - GAP] : null;
}

/**
 * The runs that would lie on one another in one channel drawn LANE apart, about where they were: ordered so that none
 * crosses another (across the channel's way, the run that turns up first and the one that turns down last stand
 * nearest its start; out and back by one side, the shorter span inside). Where the channel has no room for that (the gap
 * between two columns of a grid), they stand closer, so that none runs under the node beside it nor out of its frame:
 * `boxes`, the scene's nodes and frames.
 */
function lanesSpread(runs: Run[], boxes: readonly ExcalidrawElement[]) {
  const span = (r: Run) => [Math.min(r.enter, r.leave), Math.max(r.enter, r.leave)];
  const shares = (a: Run, b: Run) => {
    const [a1, a2] = span(a);
    const [b1, b2] = span(b);
    return a.vertical === b.vertical && Math.abs(a.channel - b.channel) < LANE && Math.min(a2, b2) - Math.max(a1, b1) > STRAIGHT;
  };
  const seen = new Set<Run>();
  for (const run of runs) {
    if (seen.has(run)) continue;
    const cluster = [run];
    seen.add(run);
    for (let i = 0; i < cluster.length; i++) {
      for (const other of runs) {
        if (!seen.has(other) && shares(cluster[i], other)) {
          seen.add(other);
          cluster.push(other);
        }
      }
    }
    // One alone keeps its channel, but for one that goes round its two nodes: the frame may end before it turns.
    if (cluster.length < 2 && !(run.around && run.home)) continue;
    // Its order across the channel, from the side the wires come from.
    const key = (r: Run): [number, number] => {
      if (r.around) return [0, Math.abs(r.leave - r.enter)];
      if (r.leave < r.enter) return [0, r.enter];
      if (r.leave > r.enter) return [2, -r.enter];
      return [1, r.enter];
    };
    const sorted = [...cluster].sort((a, b) => {
      const [ka, va] = key(a);
      const [kb, vb] = key(b);
      return ka - kb || va - vb || (a.id < b.id ? -1 : 1);
    });
    const way = cluster[0].way;
    const wanted = cluster.reduce((sum, r) => sum + r.channel, 0) / cluster.length;
    const [low, high] = laneRoom(cluster, wanted, boxes) ?? [-Infinity, Infinity];
    const lane = Math.min(LANE, (high - low) / Math.max(sorted.length - 1, 1));
    const half = (lane * (sorted.length - 1)) / 2;
    const middle = Math.min(Math.max(wanted, low + half), high - half);
    sorted.forEach((r, i) => {
      const offset = (i - (sorted.length - 1) / 2) * lane * (r.around ? (way === 1 ? 1 : -1) : way);
      r.channel = middle + offset;
      if (r.vertical) {
        r.corners[1] = { ...r.corners[1], x: r.channel };
        r.corners[2] = { ...r.corners[2], x: r.channel };
      } else {
        r.corners[1] = { ...r.corners[1], y: r.channel };
        r.corners[2] = { ...r.corners[2], y: r.channel };
      }
    });
  }
}

/** Corners as an elbow arrow's points, relative to the first, without a step shorter than STRAIGHT nor a corner on a straight line. */
function pointsFrom(corners: readonly Point[]): [number, number][] {
  const kept: Point[] = [];
  for (const corner of corners) {
    const last = kept[kept.length - 1];
    if (last && Math.abs(last.x - corner.x) < STRAIGHT && Math.abs(last.y - corner.y) < STRAIGHT) continue;
    const before = kept[kept.length - 2];
    if (before && last && ((Math.abs(before.x - last.x) < STRAIGHT && Math.abs(last.x - corner.x) < STRAIGHT) || (Math.abs(before.y - last.y) < STRAIGHT && Math.abs(last.y - corner.y) < STRAIGHT))) kept.pop();
    kept.push(corner);
  }
  const [first] = kept;
  return kept.map((p) => [p.x - first.x, p.y - first.y]);
}

/** A wire's route with no other beside it: the middles of the sides it takes, round what stands between. */
function aloneRoute(from: Box, to: Box, obstacles: readonly Box[]): OwnRoute {
  const sides = bestSides(from, to, obstacles);
  const startPoint = fixedPointOf(from, sides[0]);
  const endPoint = fixedPointOf(to, sides[1]);
  const [start, end] = [scenePoint(from, startPoint), scenePoint(to, endPoint)];
  const best = bestChannel(start, sides, end, obstacles);
  let { channel } = best;
  // Round one side of both: close to them, so that it stays in the frame that holds them (its padding is less than DETOUR).
  if (sides[0] === sides[1]) {
    const [a, b] = acrossX(sides[0]) ? [start.x, end.x] : [start.y, end.y];
    const near = sides[0] === "right" || sides[0] === "bottom" ? Math.max(a, b) + CLEARANCE : Math.min(a, b) - CLEARANCE;
    if (crossings(cornersThrough(start, sides, end, near), obstacles) <= best.crossed) channel = near;
  }
  return { startPoint, endPoint, corners: cornersThrough(start, sides, end, channel) };
}

/** The wires of `elements` with both ends live, their ends and flags. */
function wiresWithEnds(elements: readonly ExcalidrawElement[]) {
  const byId = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  return elements.flatMap((element) => {
    if (element.isDeleted || element.type !== "arrow" || !isWire(element)) return [];
    const wire = element as ExcalidrawArrowElement;
    const from = wire.startBinding && byId.get(wire.startBinding.elementId);
    const to = wire.endBinding && byId.get(wire.endBinding.elementId);
    return from && to && from.id !== to.id ? [{ wire, from, to }] : [];
  });
}

/**
 * The form every wire of `elements` with both ends live takes, by its id: laid out together (see above), from the nodes
 * alone. The scene's other nodes are what a route goes round; the frames are not (a wire crosses into its group).
 */
export function wireForms(elements: readonly ExcalidrawElement[]): Map<string, ElbowForm> {
  const nodes = elements.filter((e) => !e.isDeleted && nodeKindOf(e) !== null);
  const obstaclesOf = (a: string, b: string) => nodes.filter((n) => n.id !== a && n.id !== b);
  const forms = new Map<string, ElbowForm>();
  const planned: Planned[] = wiresWithEnds(elements).flatMap(({ wire, from, to }) => {
    const flags = wireFlagsOf(wire);
    // A talk between two of one group goes as a hidden wire would, close round them, so that it stays inside its frame.
    const inGroup = flags.talk === true && from.frameId !== null && from.frameId === to.frameId;
    const own = flags.trunk ? trunkRoute(from, to) : flags.under ? underRoute(from, to) : isHiddenWire(wire) || inGroup ? aloneRoute(from, to, obstaclesOf(from.id, to.id)) : null;
    if (own) {
      forms.set(wire.id, formOf(from.id, to.id, own.startPoint, own.endPoint, own.corners[0], pointsFrom(own.corners)));
      return [];
    }
    const down = runsDown(from, to, flags);
    const sides = down ? sidesOf(from, to, true) : bestSides(from, to, obstaclesOf(from.id, to.id));
    return [{ wire, from, to, flags, down, sides, ratios: [MIDDLE, MIDDLE] as [number, number] }];
  });
  slotsOf(planned);
  const runs: Run[] = [];
  const ends = new Map<string, { plan: Planned; startPoint: FixedPoint; endPoint: FixedPoint; corners: Point[] }>();
  for (const plan of planned) {
    const { from, to, sides, ratios } = plan;
    const startPoint = fixedPointOf(from, sides[0], ratios[0]);
    const endPoint = fixedPointOf(to, sides[1], ratios[1]);
    const start = scenePoint(from, startPoint);
    const end = scenePoint(to, endPoint);
    const tree = plan.down ? treeRoute(from, to, plan.flags, start, end) : null;
    const corners = tree
      ? tree.map(([x, y]) => ({ x: start.x + x, y: start.y + y }))
      : cornersThrough(start, sides, end, bestChannel(start, sides, end, obstaclesOf(from.id, to.id)).channel);
    ends.set(plan.wire.id, { plan, startPoint, endPoint, corners });
    if (tree || corners.length !== 4) continue;
    const vertical = acrossX(sides[0]);
    runs.push({
      id: plan.wire.id,
      corners,
      vertical,
      channel: vertical ? corners[1].x : corners[1].y,
      enter: vertical ? start.y : start.x,
      leave: vertical ? end.y : end.x,
      way: (vertical ? corners[1].x >= start.x : corners[1].y >= start.y) ? 1 : -1,
      around: sides[0] === sides[1],
      home: from.frameId !== null && from.frameId === to.frameId ? from.frameId : null,
    });
  }
  lanesSpread(runs, [...nodes, ...elements.filter((e) => !e.isDeleted && e.type === "frame")]);
  for (const [id, { plan, startPoint, endPoint, corners }] of ends) forms.set(id, formOf(plan.from.id, plan.to.id, startPoint, endPoint, corners[0], pointsFrom(corners)));
  return forms;
}

const near = (a: number, b: number, tolerance = 0.5) => Math.abs(a - b) <= tolerance;

/** Whether an arrow's binding is `b`'s: the same element, the same fixed point on it. */
function sameBinding(a: ExcalidrawArrowElement["startBinding"], b: FixedPointBinding | null): boolean {
  const point = (a as FixedPointBinding | null)?.fixedPoint;
  return b !== null && a?.elementId === b.elementId && point != null && near(point[0], b.fixedPoint[0], 1e-4) && near(point[1], b.fixedPoint[1], 1e-4);
}

/** Whether `wire` is drawn as `form` says: where it starts, its points, its fixed points. */
export function hasForm(wire: ExcalidrawArrowElement, form: ElbowForm): boolean {
  return (
    wire.elbowed === true &&
    near(wire.x, form.x) &&
    near(wire.y, form.y) &&
    wire.points.length === form.points.length &&
    wire.points.every(([x, y], i) => near(x, form.points[i][0]) && near(y, form.points[i][1])) &&
    sameBinding(wire.startBinding, form.startBinding) &&
    sameBinding(wire.endBinding, form.endBinding)
  );
}

/**
 * `elements` with the wires `pick` names drawn as the scene's layout says (`wireForms`), when they are not: same id,
 * mark, color and stroke. The scene itself when none changes.
 */
export function withWireForms<T extends ExcalidrawElement>(elements: readonly T[], pick: (wire: ExcalidrawArrowElement) => boolean = () => true): readonly T[] {
  const forms = wireForms(elements);
  let changed = false;
  const next = elements.map((element) => {
    const form = forms.get(element.id);
    if (!form) return element;
    const wire = element as unknown as ExcalidrawArrowElement;
    if (!pick(wire) || hasForm(wire, form)) return element;
    changed = true;
    return { ...element, ...form, version: element.version + 1, versionNonce: random(), updated: Date.now() } as T;
  });
  return changed ? next : elements;
}

/**
 * The live wires that are a frame's children: Excalidraw's resize of a frame takes into it every arrow wholly inside,
 * and a frame clips its children (frameRendering.clip), so a wire from a member to a node outside its group would stop at
 * the frame's edge. A wire belongs to no frame: the upkeep takes it out (./wireUpkeep.ts).
 */
export function framedWires(elements: readonly ExcalidrawElement[]): string[] {
  return elements.filter((e) => !e.isDeleted && e.type === "arrow" && isWire(e) && e.frameId !== null).map((e) => e.id);
}

/**
 * Whether the user shaped `wire` by hand: dragged one of its segments (Excalidraw keeps them in `fixedSegments`; the
 * layout's forms have none). It keeps that shape until the app moves one of its ends (`rerouteWires`); the upkeep leaves it.
 */
export function shapedByHand(wire: ExcalidrawElement): boolean {
  return ((wire as ExcalidrawElbowArrowElement).fixedSegments?.length ?? 0) > 0;
}

/**
 * The ids of the wires that are not drawn as the scene's layout says (`wireForms`): a node moved, a wire added or gone
 * beside them. Not one the user shaped by hand (`shapedByHand`).
 */
export function unformedWires(elements: readonly ExcalidrawElement[]): string[] {
  const forms = wireForms(elements);
  return elements.flatMap((element) => {
    const form = forms.get(element.id);
    return form && !shapedByHand(element) && !hasForm(element as ExcalidrawArrowElement, form) ? [element.id] : [];
  });
}


/**
 * A complete elbow arrow from the side of `fleet` facing `target` to the
 * side of `target` facing it, without heads, in the color of `palette`. Every base field is set
 * here, as for the nodes (Excalidraw's skeletons cannot bind to existing
 * elements). With `spawn` (true, or flags with it), `fleet` is an agent and
 * `target` the sub-agent it spawned (`isSpawnWire`); a talk wire is dashed;
 * `down` and `riser` route it as a vertical tree's (`elbowForm`).
 */
export function createWire(
  fleet: ExcalidrawElement,
  target: ExcalidrawElement,
  palette: ThemeChoice = currentPalette(),
  spawn: boolean | WireFlags = false,
): ExcalidrawElbowArrowElement {
  const flags: WireFlags = typeof spawn === "boolean" ? (spawn ? { spawn: true } : {}) : spawn;
  return {
    id: crypto.randomUUID(),
    type: "arrow",
    strokeColor: wireColor(palette),
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    // Told apart by its stroke, in the wire's colour.
    strokeStyle: flags.talk ? "dashed" : flags.decider ? "dotted" : "solid",
    opacity: 100,
    seed: random(),
    version: 1,
    versionNonce: random(),
    index: null,
    isDeleted: false,
    groupIds: [],
    frameId: null,
    boundElements: null,
    updated: Date.now(),
    link: null,
    locked: false,
    startArrowhead: null,
    endArrowhead: null,
    customData: { dummyplane: wireMark(flags) },
    ...elbowForm(fleet, target, flags),
  };
}

/**
 * The wires of a scene as elbow arrows: those saved before wires were elbowed,
 * and the hand-drawn ones marked since, get a route between their ends as they
 * are now, with the same id and the same ends. Excalidraw's restore() unbinds an
 * elbow arrow whose binding has no fixed point; these have one. A wire whose end
 * is gone is left to `orphanWires`. The scene itself when nothing changes.
 */
export function elbowWires(elements: readonly ExcalidrawElement[], palette: ThemeChoice = currentPalette()): readonly ExcalidrawElement[] {
  const unelbowed = (e: ExcalidrawElement) => e.type === "arrow" && isWire(e) && !(e as ExcalidrawArrowElement).elbowed;
  if (!elements.some(unelbowed)) return elements;
  const forms = wireForms(elements);
  const byId = new Map(elements.map((e) => [e.id, e]));
  // A deleted wire (an undo may bring it back) is elbowed between its ends alone: it takes no slot.
  const alone = (wire: ExcalidrawArrowElement) => {
    const from = wire.startBinding && byId.get(wire.startBinding.elementId);
    const to = wire.endBinding && byId.get(wire.endBinding.elementId);
    return from && to ? elbowForm(from, to, wireFlagsOf(wire)) : undefined;
  };
  let changed = false;
  const next = elements.map((element) => {
    const form = unelbowed(element) ? (forms.get(element.id) ?? alone(element as ExcalidrawArrowElement)) : undefined;
    if (!form) return element;
    changed = true;
    const wire = element as ExcalidrawArrowElement;
    const strokeColor = wire.strokeColor.toLowerCase() === FORMER_WIRE_COLOR ? wireColor(palette) : wire.strokeColor;
    const elbow: ExcalidrawElbowArrowElement = { ...wire, ...form, strokeColor, version: wire.version + 1, versionNonce: random(), updated: Date.now() };
    return elbow;
  });
  return changed ? next : elements;
}

/**
 * The wires of the scene drawn as its layout says (`wireForms`) between their ends as they stand, once `nodeIds` moved
 * or changed size: Excalidraw only reroutes an elbow when the user moves or resizes an end, not when the app does. Not
 * only theirs: a moved node moves the slots of the wires beside its own, the lanes of a channel they share, and stands
 * in, or leaves, other routes. A wire keeps its mark (a vertical tree's routed by its flags, as its layout routed it),
 * its color and its stroke. The scene itself when no wire moves.
 */
export function rerouteWires(elements: readonly ExcalidrawElement[], nodeIds: ReadonlySet<string>): readonly ExcalidrawElement[] {
  if (nodeIds.size === 0) return elements;
  // A wire the user shaped by hand keeps its shape, unless one of its ends moved.
  const ends = (wire: ExcalidrawArrowElement) => nodeIds.has(wire.startBinding?.elementId ?? "") || nodeIds.has(wire.endBinding?.elementId ?? "");
  return withWireForms(elements, (wire) => !shapedByHand(wire) || ends(wire));
}

/**
 * The wires not drawn as the scene's layout says (`wireForms`): a node dragged past its neighbour leaves its wire
 * coming in by a side that is now behind it, since Excalidraw routes a moved end from the sides it was bound by, and
 * by its own route, through what stands between; a wire added beside them moved their slots.
 */
export function misfacedWires(elements: readonly ExcalidrawElement[]): string[] {
  return unformedWires(elements);
}

/**
 * The wires of `misfacedWires` drawn again as the scene's layout says, as a new wire is: their mark, color and stroke
 * kept; not one the user shaped by hand (`shapedByHand`). The scene itself when every wire is.
 */
export function faceWires(elements: readonly ExcalidrawElement[]): readonly ExcalidrawElement[] {
  return withWireForms(elements, (wire) => !shapedByHand(wire));
}

/** `elements` with a new wire from `from` to `to`, recorded on both ends. */
function addWire(elements: readonly ExcalidrawElement[], from: ExcalidrawElement, to: ExcalidrawElement, palette: ThemeChoice, flags: boolean | WireFlags): ExcalidrawElement[] {
  const wire = createWire(from, to, palette, flags);
  const bind = (e: ExcalidrawElement): ExcalidrawElement => ({
    ...e,
    boundElements: [...(e.boundElements ?? []), { id: wire.id, type: "arrow" }],
    version: e.version + 1,
    versionNonce: Math.floor(Math.random() * 2 ** 31),
    updated: Date.now(),
  });
  const next = [...elements.map((e) => (e.id === from.id || e.id === to.id ? bind(e) : e)), wire];
  // Laid out with the other wires: it takes its slot on each end, and they make room for it.
  return [...withWireForms(next, (wire) => !shapedByHand(wire))];
}

/**
 * `elements` with a new wire, recorded on both ends, unless one already joins
 * them; `spawn` as for `createWire`. A talk wire already joining
 * them becomes the link asked for (solid, no longer a talk wire), not a second
 * arrow over it.
 */
export function withWire(
  elements: readonly ExcalidrawElement[],
  fleetId: string,
  targetId: string,
  palette: ThemeChoice = currentPalette(),
  spawn = false,
): ExcalidrawElement[] {
  const fleet = elements.find((e) => e.id === fleetId && !e.isDeleted);
  const target = elements.find((e) => e.id === targetId && !e.isDeleted);
  if (!fleet || !target) return [...elements];
  const links = fleetTargets(elements, fleetId);
  if (links.groupIds.includes(targetId) || links.nodeIds.includes(targetId)) return [...elements];
  // `fleetTargets` leaves spawn wires out: one is not drawn twice.
  if (spawn && elements.some((e) => !e.isDeleted && isSpawnWire(e) && otherEnd(e, fleetId) === targetId)) return [...elements];
  const talking = spawn ? undefined : elements.find((e) => !e.isDeleted && isTalkWire(e) && otherEnd(e, fleetId) === targetId);
  if (talking) {
    const link = { ...talking, strokeStyle: "solid", customData: withWireFlags(talking, { ...wireFlagsOf(talking), talk: false }), version: talking.version + 1, versionNonce: random(), updated: Date.now() } as ExcalidrawElement;
    return elements.map((e) => (e === talking ? link : e));
  }
  return addWire(elements, fleet, target, palette, spawn);
}

/** A live wire's two bound ends, start then end; null for any other element, or a wire with a loose end. */
function boundEnds(element: ExcalidrawElement): [string, string] | null {
  if (element.isDeleted || element.type !== "arrow" || !isWire(element)) return null;
  const { startBinding, endBinding } = element as ExcalidrawArrowElement;
  return startBinding && endBinding ? [startBinding.elementId, endBinding.elementId] : null;
}

/** The group `nodeId` is a member of, read from its frame (a stored scene has no canvas frames); null for none. */
function groupFrameOf(nodeId: string, byId: ReadonlyMap<string, ExcalidrawElement>): string | null {
  const node = byId.get(nodeId);
  const frame = node?.frameId ? byId.get(node.frameId) : undefined;
  return frame && !frame.isDeleted && groupInfoOf(frame) ? frame.id : null;
}

/**
 * The live wire that joins `aId` and `bId`, either way round, whatever its
 * kind; else a Fleet's wire to the group the other one is a member of (it joins
 * the Fleet with each of them). Null when none does.
 */
export function joiningWire(elements: readonly ExcalidrawElement[], aId: string, bId: string): ExcalidrawArrowElement | null {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const wires = elements.flatMap((e) => {
    const ends = boundEnds(e);
    return ends ? [{ wire: e as ExcalidrawArrowElement, ends }] : [];
  });
  const joins = (x: string | null, y: string | null) => wires.find(({ ends: [s, e] }) => (s === x && e === y) || (s === y && e === x))?.wire;
  const direct = joins(aId, bId);
  if (direct) return direct;
  const isFleet = (id: string) => {
    const e = byId.get(id);
    return e !== undefined && !e.isDeleted && nodeKindOf(e) === "fleet";
  };
  if (isFleet(aId)) return joins(aId, groupFrameOf(bId, byId)) ?? null;
  if (isFleet(bId)) return joins(bId, groupFrameOf(aId, byId)) ?? null;
  return null;
}

/** What talks over a wire: a terminal, a Fleet or a Kanban board, alive. */
export function isTalker(element: ExcalidrawElement | undefined): element is ExcalidrawElement {
  if (element === undefined || element.isDeleted) return false;
  const kind = nodeKindOf(element);
  return kind === "terminal" || kind === "fleet" || kind === "kanban";
}

/**
 * `elements` with a plain wire from `fromId` to `toId` (no flags), recorded on
 * both ends, unless a live wire already joins them (`joiningWire`), one of them
 * is not a live node a wire joins, or they are one. For a mission's own wires:
 * its Fleet to its board, its board to its Manager.
 */
export function withWireBetween(elements: readonly ExcalidrawElement[], fromId: string, toId: string, palette: ThemeChoice = currentPalette()): ExcalidrawElement[] {
  return withJoin(elements, fromId, toId, palette, {});
}

/**
 * `elements` with a talk wire from `fromId` to `toId` (dashed), unless a live
 * wire already joins them (`joiningWire`), one of them is not a terminal, a
 * Fleet or a Kanban board alive, or they are one. The scene itself when none is drawn.
 */
export function withTalkWire(elements: readonly ExcalidrawElement[], fromId: string, toId: string, palette: ThemeChoice = currentPalette()): readonly ExcalidrawElement[] {
  const from = elements.find((e) => e.id === fromId);
  const to = elements.find((e) => e.id === toId);
  if (!isTalker(from) || !isTalker(to)) return elements;
  const next = withJoin(elements, fromId, toId, palette, { talk: true });
  return next.length === elements.length ? elements : next;
}

function withJoin(elements: readonly ExcalidrawElement[], fromId: string, toId: string, palette: ThemeChoice, flags: WireFlags): ExcalidrawElement[] {
  const from = elements.find((e) => e.id === fromId);
  const to = elements.find((e) => e.id === toId);
  if (fromId === toId || !from || !to || !isWireEnd(from) || !isWireEnd(to) || joiningWire(elements, fromId, toId)) return [...elements];
  return addWire(elements, from, to, palette, flags);
}

/**
 * A wire read the way its light runs (`@/canvas/overlay/wirePaths`): from a
 * Fleet at either end, else from where it starts. `from` and `to` are its ends'
 * ids, `reversed` whether that is against the arrow.
 */
export function wireReading(start: string, end: string, isFleet: (id: string) => boolean): { from: string; to: string; reversed: boolean } {
  if (!isFleet(start) && isFleet(end)) return { from: end, to: start, reversed: true };
  return { from: start, to: end, reversed: false };
}

const isLiveTerminal = (element: ExcalidrawElement | undefined): element is ExcalidrawElement =>
  element !== undefined && !element.isDeleted && nodeKindOf(element) === "terminal";

/**
 * A wire whose two ends are live terminals: two agents linked to each other, by
 * an agent's "+ Link" or by spawn_agent (`isSpawnWire`). No mark tells it apart,
 * so the orphan upkeep and its undo keep it as they keep any wire; and it is
 * never a fleet's link: `fleetTargets` only follows arrows bound
 * to a fleet. Never a Decider's wire (`isDeciderWire`): it links nobody.
 */
export function isAgentLink(element: ExcalidrawElement, byId: ReadonlyMap<string, ExcalidrawElement>): boolean {
  if (element.isDeleted || element.type !== "arrow" || !isWire(element) || isDeciderWire(element)) return false;
  const { startBinding, endBinding } = element as ExcalidrawArrowElement;
  if (!startBinding || !endBinding) return false;
  return isLiveTerminal(byId.get(startBinding.elementId)) && isLiveTerminal(byId.get(endBinding.elementId));
}

/** One agent linked to another: the agent at the other end, and whether the wire starts at the first one. */
export interface AgentLink {
  peerId: string;
  wireId: string;
  outgoing: boolean;
}

/** The agents wired to `agentId`, either way round: links are symmetric, deleting the wire cuts it. */
export function agentLinksOf(elements: readonly ExcalidrawElement[], agentId: string): AgentLink[] {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const links: AgentLink[] = [];
  for (const element of elements) {
    if (!isAgentLink(element, byId)) continue;
    const { startBinding, endBinding } = element as ExcalidrawArrowElement;
    const start = startBinding!.elementId;
    const end = endBinding!.elementId;
    if (start === end || (start !== agentId && end !== agentId)) continue;
    const peerId = start === agentId ? end : start;
    if (!links.some((l) => l.peerId === peerId)) links.push({ peerId, wireId: element.id, outgoing: start === agentId });
  }
  return links;
}

/**
 * `elements` with a wire from agent `fromId` to agent `toId`, unless they are
 * the same, one is not a live terminal, or a wire already joins them either way
 * round. Only wires count: an arrow drawn by hand between them links nothing.
 */
export function withAgentLink(elements: readonly ExcalidrawElement[], fromId: string, toId: string, palette: ThemeChoice = currentPalette()): ExcalidrawElement[] {
  const from = elements.find((e) => e.id === fromId);
  const to = elements.find((e) => e.id === toId);
  if (fromId === toId || !isLiveTerminal(from) || !isLiveTerminal(to)) return [...elements];
  if (agentLinksOf(elements, fromId).some((l) => l.peerId === toId)) return [...elements];
  return addWire(elements, from, to, palette, false);
}

const isLiveBoard = (element: ExcalidrawElement | undefined): element is ExcalidrawElement =>
  element !== undefined && !element.isDeleted && nodeKindOf(element) === "kanban";

const isLiveFleet = (element: ExcalidrawElement | undefined): element is ExcalidrawElement =>
  element !== undefined && !element.isDeleted && nodeKindOf(element) === "fleet";

/**
 * The Kanban boards wired to `nodeId`, an agent (a terminal) or a Fleet, either way round: the link the user draws
 * with "+ Link" gives the agent that board's cards (`@/mcp/boardTools`), and deleting the wire or the board cuts
 * it. A talk wire (drawn because a message passed) and a spawn wire link nobody: only a wire the user drew counts.
 * A mission's own wires (its Fleet to its board, its board to its Manager) are plain wires too: the tools that
 * write refuse a mission's board (`@/agents/boardLinks`).
 */
export function boardLinksOf(elements: readonly ExcalidrawElement[], nodeId: string): string[] {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const boards: string[] = [];
  for (const element of elements) {
    if (element.isDeleted || element.type !== "arrow" || !isWire(element) || isSpawnWire(element) || isTalkWire(element)) continue;
    const { startBinding, endBinding } = element as ExcalidrawArrowElement;
    if (!startBinding || !endBinding) continue;
    const start = byId.get(startBinding.elementId);
    const end = byId.get(endBinding.elementId);
    const [node, board] = isLiveBoard(end) ? [start, end] : [end, start];
    if (!isLiveBoard(board) || node?.id !== nodeId || (!isLiveTerminal(node) && !isLiveFleet(node))) continue;
    if (!boards.includes(board.id)) boards.push(board.id);
  }
  return boards;
}

/**
 * `elements` with a wire from agent (or Fleet) `agentId` to the Kanban board `boardId`, unless they are not what a
 * link joins or one already links them. A talk wire already joining them becomes the link (solid), as `withWire` does
 * for a Fleet's.
 */
export function withBoardLink(elements: readonly ExcalidrawElement[], agentId: string, boardId: string, palette: ThemeChoice = currentPalette()): ExcalidrawElement[] {
  const agent = elements.find((e) => e.id === agentId);
  const board = elements.find((e) => e.id === boardId);
  if (!isLiveBoard(board) || (!isLiveTerminal(agent) && !isLiveFleet(agent))) return [...elements];
  if (boardLinksOf(elements, agentId).includes(boardId)) return [...elements];
  return withWire(elements, agentId, boardId, palette);
}

/** What a click of "Link" designates on a Kanban board: the board under the pointer, unless another node hides it there. */
export function boardAt(elements: readonly ExcalidrawElement[], point: Point): string | null {
  const node = findAnyNodeAt(elements, point.x, point.y);
  return node && isLiveBoard(node) ? node.id : null;
}

/** Who spawned a terminal (its payload's `spawnedBy`); null or undefined for none. */
export type SpawnerOf = (nodeId: string) => string | null | undefined;

/** A spawn wire the scene lacks: from the agent to the sub-agent it spawned. */
export interface MissingSpawnWire {
  parentId: string;
  childId: string;
}

const pairOf = (a: string, b: string) => (a < b ? `${a} ${b}` : `${b} ${a}`);

/**
 * The spawn wires the scene lacks. A spawn wire shows a fact the nodes keep
 * (the child's `spawnedBy`), so each live terminal whose spawner is a live
 * terminal or Fleet of the same scene has one, unless a live arrow bound to both
 * already joins them, either way round: a "+ Link" is enough, and `withWire`
 * would not add a second. A closed spawner, or one in another workspace, gets
 * none: the child hangs from its nearest live ancestor without a wire.
 */
export function missingSpawnWires(elements: readonly ExcalidrawElement[], spawnerOf: SpawnerOf): MissingSpawnWire[] {
  const terminals = new Set(elements.filter(isLiveTerminal).map((e) => e.id));
  const spawners = new Set([...terminals, ...elements.filter((e) => !e.isDeleted && nodeKindOf(e) === "fleet").map((e) => e.id)]);
  const joined = new Set<string>();
  for (const element of elements) {
    if (element.isDeleted || element.type !== "arrow") continue;
    const { startBinding, endBinding } = element as ExcalidrawArrowElement;
    if (startBinding && endBinding) joined.add(pairOf(startBinding.elementId, endBinding.elementId));
  }
  const missing: MissingSpawnWire[] = [];
  for (const childId of terminals) {
    const parentId = spawnerOf(childId);
    if (!parentId || parentId === childId || !spawners.has(parentId) || joined.has(pairOf(parentId, childId))) continue;
    missing.push({ parentId, childId });
  }
  return missing;
}

/** `elements` with the spawn wires `missingSpawnWires` finds, and which were added; the scene itself when none is missing. */
export function withSpawnWires(
  elements: readonly ExcalidrawElement[],
  spawnerOf: SpawnerOf,
  palette: ThemeChoice = currentPalette(),
): { elements: readonly ExcalidrawElement[]; added: MissingSpawnWire[] } {
  let next = elements;
  const added: MissingSpawnWire[] = [];
  for (const wire of missingSpawnWires(elements, spawnerOf)) {
    const after = withWire(next, wire.parentId, wire.childId, palette, true);
    if (after.length === next.length) continue;
    next = after;
    added.push(wire);
  }
  return { elements: next, added };
}

/**
 * `elements` with a Decider's wires as the nodes say they stand (`isDeciderWire`): one from `deciderId` to each of
 * `agentIds` that no live wire joins it to yet, and every other live Decider's wire gone (an agent switched off, a
 * Decider closed or replaced), taken off its ends' lists. `deciderId` null: none stays. The scene itself when nothing
 * changes.
 */
export function withDeciderWires(
  elements: readonly ExcalidrawElement[],
  deciderId: string | null,
  agentIds: readonly string[],
  palette: ThemeChoice = currentPalette(),
): readonly ExcalidrawElement[] {
  const wanted = new Set(deciderId ? agentIds.filter((id) => id !== deciderId) : []);
  const stays = (wire: ExcalidrawElement) => {
    const ends = boundEnds(wire);
    return ends !== null && deciderId !== null && ends[0] === deciderId && wanted.has(ends[1]);
  };
  const stale = new Set(elements.filter((e) => !e.isDeleted && e.type === "arrow" && isDeciderWire(e) && !stays(e)).map((e) => e.id));
  const bump = { versionNonce: random(), updated: Date.now() };
  let next: readonly ExcalidrawElement[] =
    stale.size === 0
      ? elements
      : elements.map((e) => {
          if (stale.has(e.id)) return { ...e, isDeleted: true, version: e.version + 1, ...bump } as ExcalidrawElement;
          if (e.type === "arrow" || !e.boundElements?.some((b) => stale.has(b.id))) return e;
          return { ...e, boundElements: e.boundElements.filter((b) => !stale.has(b.id)), version: e.version + 1, ...bump } as ExcalidrawElement;
        });
  for (const agentId of wanted) {
    if (joiningWire(next, deciderId!, agentId)) continue;
    const after = withJoin(next, deciderId!, agentId, palette, { decider: true });
    if (after.length !== next.length) next = after;
  }
  return next;
}

/**
 * Live elements (not arrows: a wire binds to nodes and frames) that still list
 * a deleted wire as bound to them: the upkeep deletes a wire without touching
 * its ends (Excalidraw's own delete would take it off their lists).
 */
export function staleWireBindings(elements: readonly ExcalidrawElement[]): string[] {
  const gone = new Set(elements.filter((e) => e.isDeleted && e.type === "arrow" && isWire(e)).map((e) => e.id));
  if (gone.size === 0) return [];
  return elements.filter((e) => !e.isDeleted && e.type !== "arrow" && e.boundElements?.some((b) => gone.has(b.id))).map((e) => e.id);
}

/** Arrows drawn by hand between a fleet and a group or terminal: they get the wire mark. */
export function unmarkedWires(elements: readonly ExcalidrawElement[]): string[] {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const fleets = elements.filter((e) => !e.isDeleted && nodeKindOf(e) === "fleet").map((e) => e.id);
  return elements
    .filter((e) => !e.isDeleted && e.type === "arrow" && !isWire(e))
    .filter((arrow) =>
      fleets.some((id) => {
        const otherId = otherEnd(arrow, id);
        return isWireTarget(otherId ? byId.get(otherId) : undefined);
      }),
    )
    .map((arrow) => arrow.id);
}

/**
 * The live wires still in the color another palette draws them in, which the
 * palette has left behind: a new palette, a scene saved under another one, an
 * undo or redo bringing back an older color. A color the user picked is none of
 * the palettes' and stays.
 */
export function outdatedWires(elements: readonly ExcalidrawElement[], palette: ThemeChoice): string[] {
  const current = wireColor(palette).toLowerCase();
  return elements
    .filter((e) => !e.isDeleted && e.type === "arrow" && isWire(e))
    .filter((wire) => wire.strokeColor.toLowerCase() !== current && isPaletteWireColor(wire.strokeColor))
    .map((wire) => wire.id);
}

/** What a click of "Link" designates: a lone terminal, else the group under the pointer. */
export function linkTargetAt(elements: readonly ExcalidrawElement[], frames: readonly SceneFrame[], point: Point): string | null {
  const terminal = findTerminalAt(elements, point.x, point.y);
  if (terminal) {
    const group = frames.find((f) => f.group !== null && f.memberIds.includes(terminal.id));
    return group ? group.id : terminal.id;
  }
  return groupAt(frames, point)?.id ?? null;
}

/** What a click of an agent's "Link" designates: the fleet under the pointer, unless another node hides it there. */
export function fleetAt(elements: readonly ExcalidrawElement[], point: Point): string | null {
  const node = findAnyNodeAt(elements, point.x, point.y);
  return node && nodeKindOf(node) === "fleet" ? node.id : null;
}

/** The agents a fleet commands. */
export interface LinkedAgents {
  groups: SceneFrame[];
  /** Terminals wired directly, outside the wired groups. */
  directIds: string[];
  agentIds: string[];
}

export function linkedAgents(links: Links, frames: readonly SceneFrame[]): LinkedAgents {
  const groups = links.groupIds.flatMap((id) => frames.filter((f) => f.id === id && f.group !== null));
  const inGroups = groups.flatMap((g) => g.memberIds);
  const directIds = links.nodeIds.filter((id) => !inGroups.includes(id));
  return { groups, directIds, agentIds: [...new Set([...inGroups, ...directIds])] };
}

/** `linkedAgents` the other way round: the fleets that command `agentId`, directly or through its group. */
export function fleetsOf(agentId: string, links: Readonly<Record<string, Links>>, frames: readonly SceneFrame[]): string[] {
  return Object.entries(links)
    .filter(([, wired]) => linkedAgents(wired, frames).agentIds.includes(agentId))
    .map(([fleetId]) => fleetId);
}

/**
 * What a wire can still join: a fleet, a terminal, a group's frame, an agent's output (show_output), a Kanban board (a
 * mission's), a chat's browser, or a file or git node the user linked to an agent (`@/agents/itemLinks`), alive.
 */
export function isWireEnd(element: ExcalidrawElement | undefined): boolean {
  if (element === undefined) return false;
  const kind = nodeKindOf(element);
  return kind === "fleet" || kind === "output" || kind === "kanban" || kind === "file" || kind === "git" || kind === "browser" ? !element.isDeleted : isWireTarget(element);
}

/**
 * Wires with a missing end: ungrouping, closing a group or a terminal and
 * Suppr on a fleet leave the arrow behind, unbound or bound to
 * what is gone. They go in the same update.
 */
export function orphanWires(elements: readonly ExcalidrawElement[]): string[] {
  const byId = new Map(elements.map((e) => [e.id, e]));
  return elements
    .filter((e) => !e.isDeleted && e.type === "arrow" && isWire(e))
    .filter((arrow) => {
      const { startBinding, endBinding } = arrow as ExcalidrawArrowElement;
      return ![startBinding, endBinding].every((b) => b && isWireEnd(byId.get(b.elementId)));
    })
    .map((arrow) => arrow.id);
}

/** An orphan wire `rejoinableWires` mends: the two ends it joined, start then end; `talk` when it was a talk wire. */
export interface Rejoin {
  wireId: string;
  fromId: string;
  toId: string;
  talk?: true;
}

/**
 * Orphan wires (`orphanWires`) an end of which, or both, lost its binding while the node there still lists the wire: the
 * binding went, not the link, as a user who pulls a wire's end off a node takes it off that node's list too (17 Nov,
 * a Fleet's wires to its boards lost their start this way, and its board tools found no board). A link, or a
 * Fleet's wire, joins those two ends again: a fresh wire in its place. A spawn wire comes back from the fact its
 * nodes keep (`withSpawnWires`), a Decider's wire likewise (`withDeciderWires`). A talk wire keeps no such fact and is a
 * link all the same (link_agent draws it dashed): it is joined again as one.
 */
export function rejoinableWires(elements: readonly ExcalidrawElement[]): Rejoin[] {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const rejoins: Rejoin[] = [];
  for (const wireId of orphanWires(elements)) {
    const wire = byId.get(wireId);
    if (!wire || isSpawnWire(wire) || isDeciderWire(wire)) continue;
    const talk = isTalkWire(wire) ? { talk: true as const } : {};
    const { startBinding, endBinding } = wire as ExcalidrawArrowElement;
    const held = (binding: { elementId: string } | null) => (binding && isWireEnd(byId.get(binding.elementId)) ? binding.elementId : null);
    const start = held(startBinding);
    const end = held(endBinding);
    // Only an end with no binding at all: one bound to a node that is gone (closed, deleted) leaves for good.
    if (!startBinding && !endBinding) {
      // Both nodes left and came back. The nearer one to where the wire starts is its start.
      const listing = elements.filter((e) => e.type !== "arrow" && isWireEnd(e) && e.boundElements?.some((b) => b.id === wireId));
      if (listing.length !== 2) continue;
      const away = (e: ExcalidrawElement) => Math.hypot(Math.max(e.x - wire.x, 0, wire.x - e.x - e.width), Math.max(e.y - wire.y, 0, wire.y - e.y - e.height));
      const [from, to] = away(listing[0]) <= away(listing[1]) ? listing : [listing[1], listing[0]];
      rejoins.push({ wireId, fromId: from.id, toId: to.id, ...talk });
      continue;
    }
    const loose = start === null && !startBinding && end !== null ? "start" : end === null && !endBinding && start !== null ? "end" : null;
    if (!loose) continue;
    const listing = elements.filter((e) => e.type !== "arrow" && e.id !== (start ?? end) && isWireEnd(e) && e.boundElements?.some((b) => b.id === wireId)).map((e) => e.id);
    if (listing.length !== 1) continue;
    rejoins.push(loose === "start" ? { wireId, fromId: listing[0], toId: end!, ...talk } : { wireId, fromId: start!, toId: listing[0], ...talk });
  }
  return rejoins;
}

/**
 * What a wire joins: an agent to the sub-agent it spawned, two ends a message passed between, a Decider to an agent it
 * answers for, a fleet to what it commands, or two agents linked by hand.
 */
export type WireKind = "spawn" | "talk" | "decider" | "fleet" | "link";

export function wireKindOf(wire: ExcalidrawElement, byId: ReadonlyMap<string, ExcalidrawElement>): WireKind {
  if (isSpawnWire(wire)) return "spawn";
  if (isTalkWire(wire)) return "talk";
  if (isDeciderWire(wire)) return "decider";
  const { startBinding, endBinding } = wire as ExcalidrawArrowElement;
  const atFleet = [startBinding, endBinding].some((b) => {
    const end = b ? byId.get(b.elementId) : undefined;
    return end !== undefined && nodeKindOf(end) === "fleet";
  });
  return atFleet ? "fleet" : "link";
}

/** What the canvas was doing when a wire went: the gesture that left it without an end. */
export interface CanvasMoment {
  selectedIds: readonly string[];
  dragging: boolean;
  tool: string;
}

/**
 * Why `orphanWires` takes a wire, for the log: its kind, then each end, and
 * what is wrong with the one that cannot hold it (unbound, missing from the
 * scene, deleted, or not something a wire joins); the live elements that still
 * list it as bound (an end Excalidraw unbound no longer does); and, given the
 * moment, the selection, a drag and the tool then. One line, as text: the log
 * file shows an object as "[object Object]".
 */
export function orphanReason(wire: ExcalidrawElement, byId: ReadonlyMap<string, ExcalidrawElement>, moment?: CanvasMoment): string {
  const { startBinding, endBinding } = wire as ExcalidrawArrowElement;
  const end = (side: "start" | "end", binding: { elementId: string } | null | undefined) => {
    if (!binding) return `${side} unbound`;
    const element = byId.get(binding.elementId);
    if (!element) return `${side} ${binding.elementId} missing`;
    if (element.isDeleted) return `${side} ${binding.elementId} deleted`;
    if (!isWireEnd(element)) return `${side} ${binding.elementId} not a valid end (${element.type}${nodeKindOf(element) ? ` ${nodeKindOf(element)}` : ""})`;
    return `${side} ${binding.elementId} ok`;
  };
  const listing = [...byId.values()].filter((e) => !e.isDeleted && e.boundElements?.some((b) => b.id === wire.id)).map((e) => e.id);
  const reason = `wire ${wire.id} (${wireKindOf(wire, byId)}) deleted as orphaned: ${end("start", startBinding)}; ${end("end", endBinding)}; listed by ${listing.length ? listing.join(", ") : "none"}`;
  if (!moment) return reason;
  const selected = new Set(moment.selectedIds);
  const frameSelected = moment.selectedIds.some((id) => byId.get(id)?.type === "frame");
  const yes = (on: boolean) => (on ? "yes" : "no");
  return `${reason}; selection ${selected.size} (wire ${yes(selected.has(wire.id))}, frame ${yes(frameSelected)}), dragging ${yes(moment.dragging)}, tool ${moment.tool}`;
}

/**
 * Wires `orphanWires` deleted whose two ends are back: an undo restored the
 * node (and, for Suppr, the binding) but not the wire, which was deleted
 * outside the history. Only those the upkeep marked: a wire the user deleted
 * stays deleted.
 */
export function revivableWires(elements: readonly ExcalidrawElement[]): string[] {
  const byId = new Map(elements.map((e) => [e.id, e]));
  // Two ends a live arrow joins already (a spawn wire re-created meanwhile, a wire drawn again): no second one.
  const joined = new Set<string>();
  for (const e of elements) {
    if (e.isDeleted || e.type !== "arrow") continue;
    const { startBinding, endBinding } = e as ExcalidrawArrowElement;
    if (startBinding && endBinding) joined.add(pairOf(startBinding.elementId, endBinding.elementId));
  }
  return elements
    .filter((e) => e.isDeleted && e.type === "arrow" && isWire(e) && (e.customData?.dummyplane as { orphaned?: unknown }).orphaned === true)
    .filter((arrow) => {
      const { startBinding, endBinding } = arrow as ExcalidrawArrowElement;
      return [startBinding, endBinding].every((b) => b && isWireEnd(byId.get(b.elementId))) && !joined.has(pairOf(startBinding!.elementId, endBinding!.elementId));
    })
    .map((arrow) => arrow.id);
}
