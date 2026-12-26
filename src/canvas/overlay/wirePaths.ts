import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { isDeciderWire, isHiddenWire, isSpawnWire, isTalker, isTalkWire, isWire, wireReading } from "@/agents/wires";
import type { Point } from "@/agents/terminals";
import type { WireDirection, WirePulse } from "../wireActivity";
import { nodeKindOf } from "../nodeElement";
import { foldedAwayNodeIds, type SceneFrame } from "../groups";
import { foldedInOf, type Strip } from "../strips";

/** A wire of the scene on screen, read from the fleet's end to the other one. */
export interface WirePath {
  id: string;
  /** The fleet; for a wire between two agents, the one it starts at (for a spawn wire, the parent). */
  fleetId: string;
  /** A group's frame, a terminal, a Kanban board (a mission's). */
  targetId: string;
  /** Scene coordinates, the fleet's end first. */
  points: Point[];
  /** A talk wire (`isTalkWire`) or a Decider's (`isDeciderWire`): only a message between its two ends lights it. */
  talk?: true;
  /** Its stroke, when it is not solid: a talk wire's dashes, a Decider's dots. */
  stroke?: "dashed" | "dotted";
  /** In the scene without being drawn (`isHiddenWire`): what shows on it draws its line too. */
  hidden?: true;
  /** From an agent to the sub-agent it opened (`isSpawnWire`). */
  spawn?: true;
}

/**
 * The wires of the scene that join a fleet to something, or two of a
 * terminal, a Fleet and a Kanban board (a spawn wire, a link, a talk wire, a
 * mission's board to its Manager), with their route.
 */
export function wirePaths(elements: readonly ExcalidrawElement[]): WirePath[] {
  const fleets = new Set(elements.filter((e) => !e.isDeleted && nodeKindOf(e) === "fleet").map((e) => e.id));
  const byId = new Map(elements.map((e) => [e.id, e]));
  const away = foldedAwayNodeIds(elements);
  const paths: WirePath[] = [];
  for (const element of elements) {
    if (element.isDeleted || element.type !== "arrow" || !isWire(element)) continue;
    const arrow = element as ExcalidrawArrowElement;
    const start = arrow.startBinding?.elementId;
    const end = arrow.endBinding?.elementId;
    // An end in a folded group is not on the screen: nothing lights a line to it, picked or for a message.
    if (!start || !end || away.has(start) || away.has(end)) continue;
    // spawn_agent drew it from the parent, "+ Link" from the agent clicked first, a message from its sender: a pulse on
    // its end naming its start lights it. Not a wire between two things that do not talk (an output, a plain frame).
    const reaches = fleets.has(start) || fleets.has(end) || isSpawnWire(arrow) || isTalkWire(arrow) || (isTalker(byId.get(start)) && isTalker(byId.get(end)));
    if (!reaches) continue;
    // Between two agents folded in one strip: both its ends are the strip (../strips.ts), and it goes nowhere.
    const strip = foldedInOf(byId.get(start) ?? arrow);
    if (strip && strip.of === foldedInOf(byId.get(end) ?? arrow)?.of) continue;
    const points = arrow.points.map(([x, y]) => ({ x: arrow.x + x, y: arrow.y + y }));
    // A wire drawn by hand from the target to the fleet reads the other way.
    const { from, to, reversed } = wireReading(start, end, (id) => fleets.has(id));
    const stroke = isTalkWire(arrow) ? ("dashed" as const) : isDeciderWire(arrow) ? ("dotted" as const) : null;
    paths.push({
      id: arrow.id,
      fleetId: from,
      targetId: to,
      points: reversed ? points.reverse() : points,
      ...(stroke ? { talk: true as const, stroke } : {}),
      ...(isHiddenWire(arrow) ? { hidden: true as const } : {}),
      ...(isSpawnWire(arrow) ? { spawn: true as const } : {}),
    });
  }
  return paths;
}

export function sameWirePaths(a: readonly WirePath[], b: readonly WirePath[]): boolean {
  return (
    a.length === b.length &&
    a.every((p, i) => {
      const q = b[i];
      return (
        p.id === q.id &&
        p.fleetId === q.fleetId &&
        p.targetId === q.targetId &&
        p.talk === q.talk &&
        p.stroke === q.stroke &&
        p.hidden === q.hidden &&
        p.spawn === q.spawn &&
        p.points.length === q.points.length &&
        p.points.every((pt, j) => pt.x === q.points[j].x && pt.y === q.points[j].y)
      );
    })
  );
}

/** A wire showing a message, and which way it goes. */
export interface ActiveWire {
  wire: WirePath;
  direction: WireDirection;
  /** When the message passed: a newer one starts the animation again. */
  at: number;
}

/**
 * The wires that carry a recent message: a wire to a group carries its
 * members' messages, a wire to a terminal that terminal's. A pulse that names
 * its fleet lights only that fleet's wire (the wire's start); one that names
 * none lights every wire reaching the agent but a talk wire, which only a
 * message between its two ends lights, and one that is not drawn, which
 * another line stands for.
 */
export function activeWires(
  wires: readonly WirePath[],
  frames: readonly SceneFrame[],
  pulses: Readonly<Record<string, WirePulse>>,
): ActiveWire[] {
  const active: ActiveWire[] = [];
  for (const wire of wires) {
    const group = frames.find((f) => f.id === wire.targetId && f.group !== null);
    const agents = group ? group.memberIds : [wire.targetId];
    let latest: WirePulse | undefined;
    for (const id of agents) {
      const pulse = pulses[id];
      if (!pulse || (pulse.fleetId === undefined ? wire.talk || wire.hidden : pulse.fleetId !== wire.fleetId)) continue;
      if (!latest || pulse.at > latest.at) latest = pulse;
    }
    if (latest) active.push({ wire, direction: latest.direction, at: latest.at });
  }
  return active;
}

/**
 * The wires of `picked`, the node the user works in or selected: who opened it and whom it opened, whom it talked to,
 * what it is linked to; to the strip for one folded there. Not a link that is not drawn because its parent's says the
 * same: its line to its parent leads there.
 */
export function wiresOf(wires: readonly WirePath[], picked: string | null): WirePath[] {
  return picked === null ? [] : wires.filter((w) => (w.fleetId === picked || w.targetId === picked) && (!w.hidden || w.stroke === "dashed" || w.spawn));
}

/**
 * Whom among the agents folded in a strip the lines of `picked` run to: their names are lit in it. None for the parent the
 * strip is of, whose sub-agents they all are.
 */
export function namedInStrip(wires: readonly WirePath[], strip: Pick<Strip, "rootId" | "ids">, picked: string | null): Set<string> {
  if (picked === null || picked === strip.rootId) return new Set();
  const ends = wiresOf(wires, picked).map((w) => (w.fleetId === picked ? w.targetId : w.fleetId));
  return new Set(ends.filter((id) => strip.ids.includes(id)));
}

/** The radius Excalidraw rounds an elbow arrow's corners with (`generateElbowArrowShape(points, 16)`, 0.18.1). */
export const ELBOW_CORNER = 16;

/**
 * The SVG path of a route, in the direction the message travels. Its corners
 * are rounded as Excalidraw rounds the wire's, at most half of each side, so
 * the light runs on the line.
 */
export function pathData(points: readonly Point[], direction: WireDirection): string {
  const ordered = direction === "toAgent" ? points : [...points].reverse();
  if (ordered.length === 0) return "";
  const d = [`M${xy(ordered[0])}`];
  for (let i = 1; i < ordered.length - 1; i++) {
    const [prev, corner, next] = [ordered[i - 1], ordered[i], ordered[i + 1]];
    const radius = Math.min(ELBOW_CORNER, distance(corner, prev) / 2, distance(corner, next) / 2);
    d.push(`L${xy(toward(corner, prev, radius))}`, `Q${xy(corner)} ${xy(toward(corner, next, radius))}`);
  }
  if (ordered.length > 1) d.push(`L${xy(ordered[ordered.length - 1])}`);
  return d.join(" ");
}

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

/** The point `length` away from `from` on the way to `to`. */
function toward(from: Point, to: Point, length: number): Point {
  const span = distance(from, to);
  if (span === 0) return from;
  return { x: from.x + ((to.x - from.x) / span) * length, y: from.y + ((to.y - from.y) / span) * length };
}

const round = (n: number) => Math.round(n * 10) / 10;
const xy = (p: Point) => `${round(p.x)} ${round(p.y)}`;
