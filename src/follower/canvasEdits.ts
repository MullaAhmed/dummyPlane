/**
 * What a person's gesture on the canvas changed, as the edits that say so (`./editWire`): the elements as this page was given
 * them on one side, as Excalidraw has them after on the other. A node is moved and resized and nothing else; a wire is the
 * window's to route; what a browser may not change is put back as it was.
 */
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { isWire } from "@/agents/wires";
import { PIECE_POINTS, PIECES_MOST, SHAPES, type Drawing, type EditArgs, type Hold, type Point, type Shape, type Spot } from "./editWire";

const isShape = (type: string): type is Shape => (SHAPES as readonly string[]).includes(type);
export const isDrawing = (e: ExcalidrawElement) => isShape(e.type) && !isWire(e);
const isPlaced = (e: ExcalidrawElement) => e.type === "embeddable" || e.type === "frame";

const near = (n: number) => Math.round(n * 100) / 100;

const holdOf = (binding: unknown): Hold | null => {
  const { elementId, focus, gap, fixedPoint } = (binding ?? {}) as { elementId?: string; focus?: number; gap?: number; fixedPoint?: Point | null };
  return elementId ? { elementId, focus: focus ?? 0, gap: Math.max(0, gap ?? 0), ...(fixedPoint ? { fixed: [fixedPoint[0], fixedPoint[1]] } : {}) } : null;
};

export const spotOf = (e: ExcalidrawElement): Spot => ({ id: e.id, x: e.x, y: e.y, width: Math.abs(e.width), height: Math.abs(e.height), frame: e.type === "frame" ? null : e.frameId });

/** A drawn element, whole, in the fields that a browser says. */
export function drawingOf(e: ExcalidrawElement): Drawing {
  const more = e as unknown as Record<string, never> & { points?: readonly Point[]; pressures?: readonly number[]; simulatePressure?: boolean };
  const lined = e.type === "arrow" || e.type === "line" || e.type === "freedraw";
  return {
    ...spotOf(e),
    type: e.type as Shape,
    angle: e.angle,
    strokeColor: e.strokeColor,
    backgroundColor: e.backgroundColor,
    fillStyle: e.fillStyle,
    strokeWidth: e.strokeWidth,
    strokeStyle: e.strokeStyle,
    roughness: e.roughness,
    opacity: e.opacity,
    roundness: e.roundness?.type ?? null,
    seed: Math.max(0, Math.floor(e.seed)),
    groupIds: [...e.groupIds],
    bound: (e.boundElements ?? []).map(({ id, type }) => ({ id, type })),
    ...(lined ? { points: (more.points ?? []).map(([x, y]) => [near(x), near(y)] as const) } : {}),
    // A mouse has no pressure: the strokes drawn with one say none.
    ...(e.type === "freedraw" && !more.simulatePressure ? { pressures: (more.pressures ?? []).map(near) } : {}),
    ...(e.type === "arrow" || e.type === "line" ? { start: holdOf(more.startBinding), end: holdOf(more.endBinding), startHead: more.startArrowhead ?? null, endHead: more.endArrowhead ?? null } : {}),
    ...(e.type === "arrow" ? { elbow: Boolean(more.elbowed) } : {}),
    ...(e.type === "text"
      ? { text: more.text, original: more.originalText ?? more.text, fontSize: more.fontSize, fontFamily: more.fontFamily, textAlign: more.textAlign, verticalAlign: more.verticalAlign, lineHeight: more.lineHeight, autoResize: more.autoResize ?? true, container: more.containerId ?? null }
      : {}),
  };
}

const text = (value: unknown) => JSON.stringify(value);
const lookOf = (e: ExcalidrawElement) => {
  const { x: _x, y: _y, frame: _f, ...look } = drawingOf(e);
  return text(look);
};
const placeOf = (e: ExcalidrawElement) => text(spotOf(e));

/** Whether a person's hand changed `now` since it was given as `was`. */
export const differs = (was: ExcalidrawElement, now: ExcalidrawElement) => was.isDeleted !== now.isDeleted || placeOf(was) !== placeOf(now) || (isDrawing(now) && lookOf(was) !== lookOf(now));

export interface Changes {
  spots: Spot[];
  drawings: Drawing[];
  erased: string[];
  /** The changed elements as they look here meanwhile, the wires that followed them too. */
  local: ExcalidrawElement[];
  /** Something was changed that a browser does not change: it is to be put back. */
  back: boolean;
}

export function changesOf(given: ReadonlyMap<string, ExcalidrawElement>, now: readonly ExcalidrawElement[]): Changes {
  const changes: Changes = { spots: [], drawings: [], erased: [], local: [], back: false };
  const there = new Set(now.map((e) => e.id));
  // Taken out of the scene altogether, not marked deleted: nothing a hand does.
  if ([...given.keys()].some((id) => !there.has(id))) changes.back = true;
  for (const e of now) {
    const was = given.get(e.id);
    if (was ? !differs(was, e) : e.isDeleted) continue;
    if (isWire(e)) {
      // It follows the node that moved until the window has routed it.
      if (e.isDeleted || !was) changes.back = true;
      else changes.local.push({ ...e });
      continue;
    }
    if (isDrawing(e)) {
      if (e.isDeleted) changes.erased.push(e.id);
      else if (was && lookOf(was) === lookOf(e)) changes.spots.push(spotOf(e));
      else if ((e.type === "arrow" || e.type === "line" || e.type === "freedraw") && ((e as unknown as { points: Point[] }).points?.length ?? 0) < 1) continue;
      else changes.drawings.push(drawingOf(e));
      if (!e.isDeleted) changes.local.push({ ...e });
      continue;
    }
    // A node or a group made or deleted here, a picture, a group renamed by Excalidraw: none of it is an edit.
    if (!was || e.isDeleted || !isPlaced(e)) {
      changes.back = true;
      continue;
    }
    changes.spots.push(spotOf(e));
    changes.local.push({ ...e });
  }
  return changes;
}

/** The most one edit's drawings weigh, as text: under the 64 KB of a word, with room for the rest of it. */
const WEIGHS_MOST = 48_000;

export interface DrawingsSent {
  drawings: Drawing[];
  parts: EditArgs["points"][];
}

/** `drawings` in as few edits as they fit in, a long one alone after its points; null when one is too long to send. */
export function sendable(drawings: readonly Drawing[]): DrawingsSent[] | null {
  const sent: DrawingsSent[] = [];
  let batch: Drawing[] = [];
  let weighs = 0;
  for (const one of drawings) {
    const { points = [], pressures = [], ...rest } = one;
    if (points.length > PIECE_POINTS) {
      const pieces = Math.ceil(points.length / PIECE_POINTS);
      if (pieces > PIECES_MOST) return null;
      const cut = <T,>(all: readonly T[], piece: number) => all.slice(piece * PIECE_POINTS, (piece + 1) * PIECE_POINTS);
      sent.push({ drawings: [{ ...rest, pieces }], parts: Array.from({ length: pieces }, (_, piece) => ({ drawing: one.id, piece, points: cut(points, piece), pressures: cut(pressures, piece) })) });
      continue;
    }
    const weight = new TextEncoder().encode(text(one)).length;
    if (weight > WEIGHS_MOST) return null;
    if (weighs + weight > WEIGHS_MOST) {
      sent.push({ drawings: batch, parts: [] });
      batch = [];
      weighs = 0;
    }
    batch.push(one);
    weighs += weight;
  }
  if (batch.length > 0) sent.push({ drawings: batch, parts: [] });
  return sent;
}
