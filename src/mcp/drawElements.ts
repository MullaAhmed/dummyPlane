import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { boxOfElements, type DrawingMark } from "@/canvas/drawings";
import { messages } from "@/i18n";
import { PEN_COLORS } from "@/theme/penColors";
import { agentMessages } from "./messages";

/**
 * What draw makes of its `elements` (src/mcp/drawTools.ts): each checked whole before anything is drawn, then
 * Excalidraw skeletons for `convertToExcalidrawElements` with every size and point given (it sizes a zero-wide line
 * 100 wide, and binds an arrow without moving it), then the finished drawing: arrows laid out between the shapes as
 * Excalidraw drew them, the title above, every element marked and in the drawing's group (`@/canvas/drawings`), the
 * whole at its own origin, 0,0 its top-left. Pure: tests cannot load Excalidraw, whose converter the caller runs.
 */

const t = () => messages(agentMessages).drawings;

type Point = readonly [number, number];

const SHAPES = ["rectangle", "ellipse", "diamond"] as const;
type ShapeType = (typeof SHAPES)[number];
/** What an agent can draw, in the order the refusal lists them. */
export const DRAW_TYPES = [...SHAPES, "text", "arrow", "line"] as const;
type DrawType = (typeof DRAW_TYPES)[number];

/** Every key an element takes; `from` and `to` stand for `start` and `end`. */
const KEYS = ["type", "id", "x", "y", "width", "height", "label", "text", "start", "end", "from", "to", "points", "color", "fill", "dashed", "fontSize"];

/** More would not be a sketch: a diagram that big is a Mermaid one, or several drawings. */
export const MAX_ELEMENTS = 300;
/** How far from the drawing's origin an element may stand, and how big it may be: a plan, not a map. */
const MAX_COORD = 20_000;
const MAX_SIZE = 4_000;
/** The font size Excalidraw draws text in, and the range draw takes. */
export const DEFAULT_FONT_SIZE = 20;
const FONT_SIZES = [8, 96] as const;
/** The title's, above the drawing. */
export const TITLE_FONT_SIZE = 28;
/** Between the title and the drawing. */
export const TITLE_GAP = 16;
/** Excalidraw 0.18.1's FONT_FAMILY.Excalifont, its hand-drawn font (a constant: tests cannot load Excalidraw). */
export const EXCALIFONT = 5;

/** Excalidraw's ROUNDNESS: a rectangle's corners adapt to its size, a diamond's are in proportion, as Excalidraw draws them. */
const ROUNDNESS: Record<ShapeType, { type: number } | null> = { rectangle: { type: 3 }, ellipse: null, diamond: { type: 2 } };

/**
 * Default sizes: one width for every shape whose size is not given, wide enough for the longest label (within
 * MIN_WIDTH..MAX_WIDTH), so that a plan's boxes line up; an ellipse and a diamond larger, their label's room being
 * smaller. The text's width is reckoned from its characters (CHAR_WIDTH of the font size each): Excalidraw measures
 * it and grows a shape that is too small, so an estimate is enough.
 */
const MIN_WIDTH = 160;
const MAX_WIDTH = 320;
const MIN_HEIGHT = 80;
const PADDING_X = 48;
const PADDING_Y = 36;
const CHAR_WIDTH = 0.6;
const LINE_HEIGHT = 1.25;
const SCALE: Record<ShapeType, number> = { rectangle: 1, ellipse: 1.3, diamond: 1.5 };
/** Between elements laid out in a row when none of them says where it goes: wider when an arrow's label must fit between them. */
const ROW_GAP = 80;
/** Room around an arrow's label between two shapes, so that the arrow still shows either side of it. */
const LABEL_ROOM = 64;
/** Between an arrow's end and the edge of the shape it is bound to. */
export const ARROW_GAP = 8;

/** Ink: the pen's first color, as the user draws (the dark theme shows it light). */
export const INK = PEN_COLORS[0].scene;
/** Excalidraw's own black, which an element converted with no color takes (Mermaid's): drawn in ink instead. */
const EXCALIDRAW_BLACKS = ["#1e1e1e", "#000000", "#000"];

/** A pen color by its name, as the selection panel offers them: they read in every palette and both themes. */
export function penColor(name: string): string | null {
  const wanted = name.trim().toLowerCase();
  return PEN_COLORS.find((pen) => pen.label.toLowerCase() === wanted)?.scene ?? null;
}

/** A pen color's name, from its stored value; null for any other color. */
export function penName(scene: string): string | null {
  const wanted = scene.toLowerCase();
  return PEN_COLORS.find((pen) => pen.scene.toLowerCase() === wanted)?.label.toLowerCase() ?? null;
}

/** The pen colors' names, as draw takes them. */
export const PEN_NAMES = () => PEN_COLORS.map((pen) => pen.label.toLowerCase()).join(", ");

interface Common {
  /** Its skeleton's id, unique in the call. */
  key: string;
  /** The id the agent gave it. */
  ref: string | null;
  color: string;
  fontSize: number;
}
export interface ShapeSpec extends Common {
  type: ShapeType;
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  fill: string | null;
  dashed: boolean;
}
export interface TextSpec extends Common {
  type: "text";
  x: number;
  y: number;
  text: string;
}
export interface LinkSpec extends Common {
  type: "arrow" | "line";
  /** The keys of the shapes its ends are on. */
  start: string | null;
  end: string | null;
  /** Its points as given, in the drawing's coordinates; a bound end's is moved onto its shape's edge. */
  points: Point[];
  label: string;
  dashed: boolean;
}
export type ElementSpec = ShapeSpec | TextSpec | LinkSpec;

/** A raw element's fields, `from` and `to` read as `start` and `end`. */
type Raw = Record<string, unknown>;

const isLink = (spec: ElementSpec): spec is LinkSpec => spec.type === "arrow" || spec.type === "line";
const isShape = (spec: ElementSpec): spec is ShapeSpec => (SHAPES as readonly string[]).includes(spec.type);

/** A text's lines once wrapped at `chars` characters, the way a label wraps in its shape. */
function wrappedLines(text: string, chars: number): number {
  return text.split("\n").reduce((count, line) => count + Math.max(1, Math.ceil(line.length / Math.max(1, chars))), 0);
}

/** The longest line of `text`, in characters. */
const longest = (text: string) => Math.max(0, ...text.split("\n").map((line) => line.length));

/** A number argument, `fallback` when not given; a string with the refusal when it is not a number in range. */
function numberIn(raw: Raw, key: string, n: number, [min, max]: readonly [number, number], fallback: number | null): number | null | string {
  const value = raw[key];
  if (value === undefined || value === null) return fallback;
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof number !== "number" || !Number.isFinite(number) || number < min || number > max) return t().badNumber(n, key, min, max);
  return number;
}

/** A text argument: a string, or the `text` of an object (Excalidraw's skeleton writes a label so). */
function textOf(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null && typeof (value as Raw).text === "string") return (value as Raw).text as string;
  return null;
}

/** An end's id: a string, or the `id` of an object (Excalidraw's skeleton writes `start: { id }`). */
function endOf(value: unknown): string | null {
  if (typeof value === "string") return value.trim();
  if (typeof value === "object" && value !== null && typeof (value as Raw).id === "string") return ((value as Raw).id as string).trim();
  return null;
}

/** A list of [x, y]; null when it is not one. */
function pointsOf(value: unknown): Point[] | null {
  if (!Array.isArray(value)) return null;
  const points: Point[] = [];
  for (const point of value) {
    const pair = Array.isArray(point) ? point : typeof point === "object" && point !== null ? [(point as Raw).x, (point as Raw).y] : null;
    if (!pair || pair.length !== 2 || !pair.every((c) => typeof c === "number" && Number.isFinite(c) && Math.abs(c) <= MAX_COORD)) return null;
    points.push([pair[0] as number, pair[1] as number]);
  }
  return points;
}

/**
 * `raw`, the agent's `elements`, checked whole: each element's type, keys, numbers, colors and ids, and every
 * arrow's ends among the shapes of the call. The elements, or the refusal that says what to fix (by their number,
 * from 1). Shapes get their default sizes; an element that says neither x nor y goes right of the one before it.
 */
export function elementSpecs(raw: readonly unknown[]): ElementSpec[] | string {
  const d = t();
  if (raw.length === 0) return d.nothing;
  if (raw.length > MAX_ELEMENTS) return d.tooMany(raw.length, MAX_ELEMENTS);
  const refs = new Map<string, number>();
  const parsed: { raw: Raw; type: DrawType; ref: string | null }[] = [];
  for (const [i, item] of raw.entries()) {
    const n = i + 1;
    if (typeof item !== "object" || item === null || Array.isArray(item)) return d.notAnElement(n);
    const element = item as Raw;
    const type = typeof element.type === "string" ? element.type.trim().toLowerCase() : "";
    if (!(DRAW_TYPES as readonly string[]).includes(type)) return d.unknownType(n, String(element.type ?? ""), DRAW_TYPES.join(", "));
    const unknown = Object.keys(element).find((key) => !KEYS.includes(key));
    if (unknown) return d.unknownKey(n, unknown, KEYS.join(", "));
    if (element.id !== undefined && element.id !== null && (typeof element.id !== "string" || !element.id.trim() || element.id.length > 64)) return d.badId(n);
    const ref = typeof element.id === "string" ? element.id.trim() : null;
    if (ref !== null) {
      if (refs.has(ref)) return d.idTwice(ref, refs.get(ref)!, n);
      refs.set(ref, i);
    }
    parsed.push({ raw: element, type: type as DrawType, ref });
  }

  const specs: ElementSpec[] = [];
  for (const [i, { raw: element, type, ref }] of parsed.entries()) {
    const n = i + 1;
    const key = `k${i}`;
    const colorName = element.color;
    const color = colorName === undefined || colorName === null ? INK : typeof colorName === "string" ? penColor(colorName) : null;
    if (!color) return d.badColor(n, "color", String(colorName), PEN_NAMES());
    const fontSize = numberIn(element, "fontSize", n, FONT_SIZES, DEFAULT_FONT_SIZE);
    if (typeof fontSize === "string") return fontSize;
    const label = textOf(element.label) ?? (type === "text" ? null : textOf(element.text)) ?? "";
    const dashed = element.dashed === true || element.dashed === "true";

    if (type === "text") {
      const text = textOf(element.text) ?? textOf(element.label) ?? "";
      if (!text.trim()) return d.textMissing(n);
      const x = numberIn(element, "x", n, [-MAX_COORD, MAX_COORD], null);
      const y = numberIn(element, "y", n, [-MAX_COORD, MAX_COORD], null);
      if (typeof x === "string") return x;
      if (typeof y === "string") return y;
      specs.push({ type, key, ref, color, fontSize: fontSize ?? DEFAULT_FONT_SIZE, x: x ?? NaN, y: y ?? NaN, text });
      continue;
    }

    if (type === "arrow" || type === "line") {
      if (type === "line" && label.trim()) return d.lineLabel(n);
      const ends: (string | null)[] = [];
      for (const [which, alias] of [
        ["start", "from"],
        ["end", "to"],
      ] as const) {
        const value = element[which] ?? element[alias];
        if (value === undefined || value === null || value === "") {
          ends.push(null);
          continue;
        }
        const id = endOf(value);
        const at = id === null ? undefined : refs.get(id);
        if (at === undefined) return d.endUnknown(n, which, String(id ?? JSON.stringify(value)), [...refs.keys()].join(", "));
        if (parsed[at].type === "arrow" || parsed[at].type === "line") return d.endNotShape(n, which, id!);
        ends.push(`k${at}`);
      }
      const points = element.points === undefined || element.points === null ? [] : pointsOf(element.points);
      if (!points) return d.badPoints(n);
      // An arrow given as Excalidraw writes one: from x, y over width and height.
      if (points.length === 0 && element.x !== undefined && element.y !== undefined && (element.width !== undefined || element.height !== undefined)) {
        const x = numberIn(element, "x", n, [-MAX_COORD, MAX_COORD], 0);
        const y = numberIn(element, "y", n, [-MAX_COORD, MAX_COORD], 0);
        const width = numberIn(element, "width", n, [-MAX_SIZE, MAX_SIZE], 0);
        const height = numberIn(element, "height", n, [-MAX_SIZE, MAX_SIZE], 0);
        for (const value of [x, y, width, height]) if (typeof value === "string") return value;
        points.push([x as number, y as number], [(x as number) + (width as number), (y as number) + (height as number)]);
      }
      const bound = ends.filter(Boolean).length;
      if (points.length + bound < 2) return d.linkNeedsEnds(n);
      specs.push({ type, key, ref, color, fontSize: fontSize ?? DEFAULT_FONT_SIZE, start: ends[0], end: ends[1], points, label: label.trim(), dashed });
      continue;
    }

    const fillName = element.fill;
    const fill = fillName === undefined || fillName === null || fillName === "" || fillName === "none" ? null : typeof fillName === "string" ? penColor(fillName) : null;
    if (fillName !== undefined && fillName !== null && fillName !== "" && fillName !== "none" && !fill) return d.badColor(n, "fill", String(fillName), PEN_NAMES());
    const values: Record<string, number | null> = {};
    for (const [name, range] of [
      ["x", [-MAX_COORD, MAX_COORD]],
      ["y", [-MAX_COORD, MAX_COORD]],
      ["width", [1, MAX_SIZE]],
      ["height", [1, MAX_SIZE]],
    ] as const) {
      const value = numberIn(element, name, n, range, null);
      if (typeof value === "string") return value;
      values[name] = value;
    }
    specs.push({
      type,
      key,
      ref,
      color,
      fontSize: fontSize ?? DEFAULT_FONT_SIZE,
      x: values.x ?? NaN,
      y: values.y ?? NaN,
      width: values.width ?? NaN,
      height: values.height ?? NaN,
      label: label.trim(),
      fill,
      dashed,
    });
  }
  sizeShapes(specs);
  placeUnplaced(specs);
  return specs;
}

/** The shapes' default sizes (NaN until now): one width for all, from the longest label. */
function sizeShapes(specs: ElementSpec[]) {
  const unsized = specs.filter(isShape).filter((s) => Number.isNaN(s.width));
  const widest = Math.max(0, ...unsized.map((s) => Math.min(longest(s.label) * s.fontSize * CHAR_WIDTH, MAX_WIDTH - PADDING_X)));
  const base = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.ceil((widest + PADDING_X) / 10) * 10));
  for (const shape of specs.filter(isShape)) {
    const scale = SCALE[shape.type];
    if (Number.isNaN(shape.width)) shape.width = Math.round(base * scale);
    if (Number.isNaN(shape.height)) {
      const inner = shape.width / scale - PADDING_X;
      const lines = shape.label ? wrappedLines(shape.label, Math.floor(inner / (shape.fontSize * CHAR_WIDTH))) : 1;
      shape.height = Math.round(Math.max(MIN_HEIGHT, Math.ceil(lines * shape.fontSize * LINE_HEIGHT + PADDING_Y)) * scale);
    }
  }
}

/** A text's room, reckoned as Excalidraw will measure it about. */
function textSize(text: string, fontSize: number) {
  return { width: longest(text) * fontSize * CHAR_WIDTH, height: text.split("\n").length * fontSize * LINE_HEIGHT };
}

/** Shapes and texts that say neither x nor y, in a row after the one before; one that says only one, 0 for the other. */
function placeUnplaced(specs: ElementSpec[]) {
  const labels = specs.filter(isLink).map((link) => longest(link.label) * link.fontSize * CHAR_WIDTH);
  const gap = Math.max(ROW_GAP, Math.ceil(Math.max(0, ...labels) + LABEL_ROOM));
  let right: number | null = null;
  for (const spec of specs) {
    if (isLink(spec)) continue;
    const size = spec.type === "text" ? textSize(spec.text, spec.fontSize) : spec;
    if (Number.isNaN(spec.x) && Number.isNaN(spec.y)) {
      spec.x = right === null ? 0 : right + gap;
      spec.y = 0;
    }
    if (Number.isNaN(spec.x)) spec.x = 0;
    if (Number.isNaN(spec.y)) spec.y = 0;
    right = Math.max(right ?? -Infinity, spec.x + size.width);
  }
}

/** The box an arrow's end is bound to, as its shape. */
export interface Box {
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const centre = (box: Box): Point => [box.x + box.width / 2, box.y + box.height / 2];

/**
 * Where the line from `box`'s middle toward `toward` leaves its outline (a rectangle's, an ellipse's, a diamond's;
 * a text's box), `gap` further out: where Excalidraw draws a bound arrow's end, its focus through the middle.
 */
export function edgePoint(box: Box, toward: Point, gap = ARROW_GAP): Point {
  const [cx, cy] = centre(box);
  const dx = toward[0] - cx;
  const dy = toward[1] - cy;
  const length = Math.hypot(dx, dy);
  if (length === 0) return [cx, cy];
  const [ux, uy] = [dx / length, dy / length];
  const hw = Math.max(box.width / 2, 0.5);
  const hh = Math.max(box.height / 2, 0.5);
  const reach =
    box.type === "ellipse"
      ? 1 / Math.hypot(ux / hw, uy / hh)
      : box.type === "diamond"
        ? 1 / (Math.abs(ux) / hw + Math.abs(uy) / hh)
        : Math.min(ux === 0 ? Infinity : hw / Math.abs(ux), uy === 0 ? Infinity : hh / Math.abs(uy));
  return [cx + ux * (reach + gap), cy + uy * (reach + gap)];
}

/**
 * An arrow's or a line's points, in the drawing's coordinates: those given, a bound end's moved onto its shape's
 * edge, aimed at the next point (else at the other end). With no points, from edge to edge along the line between
 * the middles; a single point given between two shapes is a bend.
 */
export function linkPoints(link: Pick<LinkSpec, "start" | "end" | "points">, boxes: ReadonlyMap<string, Box>): Point[] {
  const from = link.start ? boxes.get(link.start) : undefined;
  const to = link.end ? boxes.get(link.end) : undefined;
  const given = link.points;
  // The points between the ends: all of them for a free arrow; past a bound end, the one it replaces dropped.
  let middle: Point[];
  if (from && to) middle = given.length >= 2 ? given.slice(1, -1) : given;
  else if (from) middle = given.length >= 2 ? given.slice(1) : given;
  else if (to) middle = given.length >= 2 ? given.slice(0, -1) : given;
  else middle = given;
  if (from && to && middle.length === 0 && boxesMeet(from, to)) return [centre(from), centre(to)];
  const first = from ? edgePoint(from, middle[0] ?? (to ? centre(to) : centre(from))) : null;
  const last = to ? edgePoint(to, middle[middle.length - 1] ?? (from ? centre(from) : centre(to))) : null;
  return [...(first ? [first] : []), ...middle, ...(last ? [last] : [])];
}

/** Two boxes that overlap: an arrow between them goes middle to middle, there is no room between their edges. */
function boxesMeet(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Where Excalidraw puts an arrow's label: on its middle point, or the middle of its middle segment. */
export function labelPoint(points: readonly Point[]): Point {
  if (points.length % 2 === 1) return points[(points.length - 1) / 2];
  const [a, b] = [points[points.length / 2 - 1], points[points.length / 2]];
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

/** A line's x, y, width, height and relative points, from its points in the drawing's coordinates. */
function linearGeometry(points: readonly Point[]) {
  const [x, y] = points[0];
  const relative = points.map(([px, py]) => [px - x, py - y] as [number, number]);
  const xs = relative.map(([px]) => px);
  const ys = relative.map(([, py]) => py);
  return { x, y, points: relative, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

/** Each spec's key and the agent's id, kept through the converter in its customData. */
const keyed = (spec: ElementSpec) => ({ customData: { dummyplane: { key: spec.key, ...(spec.ref ? { ref: spec.ref } : {}) } } });

/** The Excalidraw skeletons of `specs`, every size and point given; `title` first, as a text above the rest. */
export function skeletonsOf(specs: readonly ElementSpec[]): ExcalidrawElementSkeleton[] {
  const boxes = new Map<string, Box>();
  for (const spec of specs) {
    if (isShape(spec)) boxes.set(spec.key, spec);
    else if (spec.type === "text") boxes.set(spec.key, { type: "text", x: spec.x, y: spec.y, ...textSize(spec.text, spec.fontSize) });
  }
  // Excalidraw's converter moves a text an arrow is bound to next to the arrow's start: a text's binding is
  // `finishDrawing`'s alone. A shape it binds where it stands.
  const shapeKeys = new Set(specs.filter(isShape).map((spec) => spec.key));
  const bound = (end: string | null) => end !== null && shapeKeys.has(end);
  return specs.map((spec): ExcalidrawElementSkeleton => {
    const stroke = { strokeColor: spec.color, ...keyed(spec) };
    const label = (text: string) => (text ? { label: { text, fontSize: spec.fontSize, fontFamily: EXCALIFONT, strokeColor: spec.color } } : {});
    if (spec.type === "text") return { type: "text", id: spec.key, x: spec.x, y: spec.y, text: spec.text, fontSize: spec.fontSize, fontFamily: EXCALIFONT, ...stroke } as ExcalidrawElementSkeleton;
    if (isLink(spec)) {
      const geometry = linearGeometry(linkPoints(spec, boxes));
      const common = { id: spec.key, ...geometry, strokeStyle: spec.dashed ? "dashed" : "solid", roundness: null, ...stroke };
      if (spec.type === "line") return { type: "line", ...common } as unknown as ExcalidrawElementSkeleton;
      return {
        type: "arrow",
        ...common,
        endArrowhead: "arrow",
        startArrowhead: null,
        ...(bound(spec.start) ? { start: { id: spec.start } } : {}),
        ...(bound(spec.end) ? { end: { id: spec.end } } : {}),
        ...label(spec.label),
      } as unknown as ExcalidrawElementSkeleton;
    }
    return {
      type: spec.type,
      id: spec.key,
      x: spec.x,
      y: spec.y,
      width: spec.width,
      height: spec.height,
      backgroundColor: spec.fill ?? "transparent",
      fillStyle: spec.fill ? "hachure" : "solid",
      strokeStyle: spec.dashed ? "dashed" : "solid",
      roundness: ROUNDNESS[spec.type],
      ...stroke,
      ...label(spec.label),
    } as unknown as ExcalidrawElementSkeleton;
  });
}

/** Excalidraw 0.18.1's BOUND_TEXT_PADDING: a label keeps this far from its shape's sides. */
const BOUND_TEXT_PADDING = 5;

/**
 * `skeletons`, Mermaid's, with room in its circles: Mermaid draws one tight around its text, and Excalidraw writes an
 * ellipse's label in the rectangle inscribed in it (√½ of its width), so a short word broke across two lines ("Sh",
 * "ip"). Each labelled ellipse too narrow for its longest word grows around its middle, its shape kept, and the ends
 * of the arrows bound to it move out to its new edge. A double circle (two ellipses grouped) is left as drawn.
 */
export function roomInEllipses(skeletons: readonly ExcalidrawElementSkeleton[]): ExcalidrawElementSkeleton[] {
  type Raw = Record<string, unknown> & { type: string; id?: string; x: number; y: number; width?: number; height?: number };
  const all = skeletons as unknown as Raw[];
  const grown = new Map<string, Box>();
  const out = all.map((s) => {
    const label = s.label as { text?: string; fontSize?: number } | undefined;
    const doubled = ((s.groupIds as string[] | undefined) ?? []).some((g) => g.startsWith("doublecircle_"));
    if (s.type !== "ellipse" || !label?.text || doubled || !s.width || !s.height) return s;
    const word = Math.max(...label.text.split(/\s+/).map((w) => w.length));
    const needed = Math.ceil((word * (label.fontSize ?? DEFAULT_FONT_SIZE) * CHAR_WIDTH + 2 * BOUND_TEXT_PADDING) / Math.SQRT1_2);
    if (s.width >= needed) return s;
    const scale = needed / s.width;
    const [width, height] = [needed, Math.round(s.height * scale)];
    const box = { type: "ellipse", x: s.x - (width - s.width) / 2, y: s.y - (height - s.height) / 2, width, height };
    if (s.id) grown.set(s.id, box);
    return { ...s, x: box.x, y: box.y, width, height };
  });
  if (grown.size === 0) return out as unknown as ExcalidrawElementSkeleton[];
  return out.map((s) => {
    if (s.type !== "arrow" || !Array.isArray(s.points) || s.points.length < 2) return s;
    const from = grown.get((s.start as { id?: string } | undefined)?.id ?? "");
    const to = grown.get((s.end as { id?: string } | undefined)?.id ?? "");
    if (!from && !to) return s;
    const points = (s.points as Point[]).map(([px, py]) => [s.x + px, s.y + py] as Point);
    if (from) points[0] = edgePoint(from, points[1], 0);
    if (to) points[points.length - 1] = edgePoint(to, points[points.length - 2], 0);
    return { ...s, ...linearGeometry(points) };
  }) as unknown as ExcalidrawElementSkeleton[];
}

/** The title's skeleton: a text at the origin, moved above the drawing once it is converted (`finishDrawing`). */
export function titleSkeleton(title: string): ExcalidrawElementSkeleton {
  return { type: "text", id: "title", x: 0, y: 0, text: title, fontSize: TITLE_FONT_SIZE, fontFamily: EXCALIFONT, strokeColor: INK, customData: { dummyplane: { key: "title", role: "title" } } } as ExcalidrawElementSkeleton;
}

export interface FinishOptions {
  /** The drawing's id: its Excalidraw group's too. */
  drawing: string;
  drawnBy: string;
  title: string;
  /** The arrows and lines of `elements` (`elementSpecs`), laid out again between their shapes as converted. */
  links?: readonly LinkSpec[];
}

export interface Finished {
  /** The drawing at its own origin: 0,0 its top-left, its title above the rest. */
  elements: ExcalidrawElement[];
  /** What was left out, and why: a Mermaid namespace's frame. */
  dropped: string[];
}

/** A converted element, copied so that the finish can change it before it is written. */
type Mutable = ExcalidrawElement;

/** The key a skeleton left in an element's customData (`keyed`). */
const keyOf = (element: ExcalidrawElement) => (element.customData?.dummyplane as { key?: string } | undefined)?.key;

/**
 * `converted`, what `convertToExcalidrawElements` made of the skeletons, as a drawing: frames left out (a frame on
 * this canvas is a group of agents), each `links` arrow laid out between its shapes as Excalidraw drew them (a label
 * that did not fit grew its shape) with its ends bound through their middles and its label on its middle, the group
 * ids the converter gave (Mermaid's subgraphs, named alike in every diagram) renamed for this drawing and the
 * drawing's own group outermost, Excalidraw's black drawn in ink, every element marked, the whole moved to its origin,
 * the title above. `index: null`: Excalidraw orders the new elements after the scene's.
 */
export function finishDrawing(converted: readonly ExcalidrawElement[], options: FinishOptions): Finished {
  const dropped = converted.filter((e) => e.type === "frame" || e.type === "magicframe").map((frame) => t().droppedFrame((frame as { name?: string | null }).name ?? ""));
  const elements = converted.filter((e) => e.type !== "frame" && e.type !== "magicframe").map((e) => ({ ...e }) as Mutable);
  const byKey = new Map<string, Mutable>();
  for (const element of elements) {
    const key = keyOf(element);
    if (key) byKey.set(key, element);
  }

  for (const link of options.links ?? []) {
    const element = byKey.get(link.key);
    if (!element) continue;
    const boxes = new Map<string, Box>();
    for (const end of [link.start, link.end]) {
      const shape = end ? byKey.get(end) : undefined;
      if (end && shape) boxes.set(end, shape);
    }
    const points = linkPoints(link, boxes);
    Object.assign(element, linearGeometry(points));
    if (element.type === "arrow") {
      // Each end bound through its shape's middle, and listed by that shape (a text's included, which the converter
      // was not given): Excalidraw moves an arrow with what lists it.
      const binding = (end: string | null) => {
        const shape = end ? byKey.get(end) : undefined;
        if (!shape) return null;
        const listed = (shape.boundElements ?? []).filter((b) => b.id !== element.id);
        Object.assign(shape, { boundElements: [...listed, { id: element.id, type: "arrow" }] });
        return { elementId: shape.id, focus: 0, gap: ARROW_GAP };
      };
      Object.assign(element, { startBinding: binding(link.start), endBinding: binding(link.end) });
    }
    const label = elements.find((e) => (e as { containerId?: string | null }).containerId === element.id);
    if (label) {
      const [lx, ly] = labelPoint(points);
      Object.assign(label, { x: lx - label.width / 2, y: ly - label.height / 2 });
    }
  }

  const renamed = new Map<string, string>();
  const rename = (group: string) => {
    if (!renamed.has(group)) renamed.set(group, `${options.drawing}.${renamed.size + 1}`);
    return renamed.get(group)!;
  };
  const title = byKey.get("title");
  for (const element of elements) {
    const kept = (element.customData?.dummyplane as { ref?: string } | undefined)?.ref;
    const mark: DrawingMark = {
      kind: "drawing",
      drawing: options.drawing,
      drawnBy: options.drawnBy,
      ...(options.title ? { title: options.title } : {}),
      ...(kept ? { ref: kept } : {}),
      ...(element === title ? { role: "title" as const } : {}),
    };
    const { dummyplane: _key, ...rest } = (element.customData ?? {}) as Record<string, unknown>;
    Object.assign(element, {
      groupIds: [...element.groupIds.map(rename), options.drawing],
      customData: { ...rest, dummyplane: mark },
      frameId: null,
      index: null,
      strokeColor: !element.strokeColor || EXCALIDRAW_BLACKS.includes(element.strokeColor.toLowerCase()) ? INK : element.strokeColor,
    });
  }

  // Its origin: the top-left of what it shows, the title above it.
  const content = elements.filter((e) => e !== title);
  if (content.length === 0) return { elements: [], dropped };
  const box = boxOfElements(content);
  const below = title ? title.height + TITLE_GAP : 0;
  const moved = content.map((e) => ({ ...e, x: e.x - box.x, y: e.y - box.y + below }) as ExcalidrawElement);
  return { elements: title ? [{ ...title, x: 0, y: 0 } as ExcalidrawElement, ...moved] : moved, dropped };
}

/** `elements` moved by `dx`, `dy`: an arrow's points are its own, its bindings by id. */
export function movedBy(elements: readonly ExcalidrawElement[], dx: number, dy: number): ExcalidrawElement[] {
  return elements.map((e) => ({ ...e, x: e.x + dx, y: e.y + dy }) as ExcalidrawElement);
}
