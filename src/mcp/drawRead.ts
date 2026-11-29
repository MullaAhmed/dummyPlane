import type { ExcalidrawArrowElement, ExcalidrawElement, ExcalidrawTextElement } from "@excalidraw/excalidraw/element/types";
import { boundsOf, overlap } from "@/agents/groupLayout";
import { boxOf, containerOf } from "@/agents/arrangeDrawings";
import { agentDrawings, drawingAbout, drawingIdOf, drawingMarkOf, isSketch } from "@/canvas/drawings";
import type { Rect } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { shortened } from "./compact";
import { DEFAULT_FONT_SIZE, INK, penName } from "./drawElements";

/**
 * What read_drawings answers (src/mcp/drawTools.ts): what is drawn on a canvas, as an agent can read it. Each agent
 * drawing is one drawing (`@/canvas/drawings`); the user's elements make drawings of what holds together: an
 * Excalidraw group, a label and its shape, an arrow and what it joins, strokes that touch or nearly. Each element is
 * a line of its type, its id, where it stands relative to its drawing's top-left, its size, its text (a shape's
 * label is the shape's), the ids an arrow joins, its colors when not the default ink. Pure.
 */

/** Strokes this close are one sketch: a box drawn by hand in four strokes, an arrow drawn up to a box. */
const NEAR = 24;
/** Beyond this many elements of the user's, the near ones are no longer gathered (each is compared with each). */
const MAX_GATHERED = 2_000;
/** A text cut short in a drawing's list: a plan's labels are shorter. */
const MAX_TEXT = 300;
/** An arrow's bends listed; past that, only their count. */
const MAX_BENDS = 6;

export interface DrawingRead {
  /** An agent drawing's id, else the id of the first element of the user's sketch: read_drawings drawing=<it> reads it alone. */
  drawing: string;
  /** "you" (the caller), another agent's name, or "user". */
  by: string;
  title?: string;
  /** Its box on the scene. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Its elements in scene order, those of the selection only when one is read. */
  elements: Record<string, unknown>[];
}

export interface ReadOptions {
  callerId: string;
  /** An agent's name, from its node id. */
  nameOf: (nodeId: string) => string;
  /** The selection: only drawings that hold one of these, and only these elements of them. */
  only?: ReadonlySet<string>;
}

class Sets {
  private parent = new Map<string, string>();
  find(id: string): string {
    let root = id;
    while (this.parent.has(root) && this.parent.get(root) !== root) root = this.parent.get(root)!;
    this.parent.set(id, root);
    return root;
  }
  join(a: string, b: string) {
    const [ra, rb] = [this.find(a), this.find(b)];
    if (ra !== rb) this.parent.set(rb, ra);
  }
}

/** The drawings of `elements`: every live drawn element (wires and nodes left out) in one, labels with their shape. */
export function drawingsOf(elements: readonly ExcalidrawElement[]): { id: string; agent: boolean; members: ExcalidrawElement[] }[] {
  const live = elements.filter(isSketch);
  const byId = new Map(live.map((e) => [e.id, e]));
  // A label goes with its shape, wherever that is: it is read as the shape's.
  const holder = (e: ExcalidrawElement): ExcalidrawElement => {
    const container = byId.get(containerOf(e) ?? "");
    return container ?? e;
  };
  const agents = agentDrawings(live);
  const agentOf = (e: ExcalidrawElement) => drawingIdOf(holder(e));
  const sets = new Sets();
  const users = live.filter((e) => agentOf(e) === null);
  for (const e of users) {
    const h = holder(e);
    if (h !== e) sets.join(h.id, e.id);
    for (const g of e.groupIds) sets.join(`group:${g}`, e.id);
    if (e.type === "arrow") {
      const { startBinding, endBinding } = e as ExcalidrawArrowElement;
      for (const binding of [startBinding, endBinding]) {
        const end = binding ? byId.get(binding.elementId) : undefined;
        if (end && agentOf(end) === null) sets.join(end.id, e.id);
      }
    }
  }
  if (users.length <= MAX_GATHERED) {
    const boxes = users.map((e) => {
      const box = boxOf(e);
      return { id: e.id, box: { x: box.x - NEAR / 2, y: box.y - NEAR / 2, width: box.width + NEAR, height: box.height + NEAR } };
    });
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (overlap(boxes[i].box, boxes[j].box) > 0 || touches(boxes[i].box, boxes[j].box)) sets.join(boxes[i].id, boxes[j].id);
  }
  const userSketches = new Map<string, ExcalidrawElement[]>();
  for (const e of users) {
    const root = sets.find(e.id);
    userSketches.set(root, [...(userSketches.get(root) ?? []), e]);
  }
  const drawings = [
    ...[...agents.entries()].map(([id, members]) => ({ id, agent: true, members: [...members, ...live.filter((e) => agentOf(e) === id && !members.includes(e))] })),
    ...[...userSketches.values()].map((members) => ({ id: members[0].id, agent: false, members })),
  ];
  const order = new Map(elements.map((e, i) => [e.id, i]));
  for (const drawing of drawings) drawing.members.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  return drawings;
}

const touches = (a: Rect, b: Rect) => a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;

const round = (n: number) => Math.round(n);

/** A color worth saying: none for the default ink, Excalidraw's black or no fill; a pen color by its name. */
function colorWord(color: string, none: readonly string[]): string | undefined {
  const lower = color.toLowerCase();
  if (none.includes(lower)) return undefined;
  return penName(color) ?? color;
}
const DEFAULT_STROKES = [INK.toLowerCase(), "#1e1e1e", "#000000", "#000", "black"];
const NO_FILL = ["transparent", ""];

/** A text as typed (Excalidraw keeps it apart from the text as wrapped). */
const typed = (text: ExcalidrawTextElement) => shortened(text.originalText || text.text, MAX_TEXT, "");

/**
 * `elements`' drawings to read: all of them, or those that hold one of `only` (the selection), in reading order
 * (top to bottom, then left to right). Ids in a drawing are the agent's own for what it named in its call, else
 * e1, e2…; an arrow joined to another drawing names it `<drawing>/<id>`, to a node `node <its name>`.
 */
export function readDrawings(elements: readonly ExcalidrawElement[], options: ReadOptions): DrawingRead[] {
  const drawings = drawingsOf(elements);
  const byId = new Map(elements.map((e) => [e.id, e]));
  // Every element's id in the answer, and its drawing's.
  const refOf = new Map<string, { drawing: string; ref: string }>();
  for (const drawing of drawings) {
    const used = new Set<string>();
    const named = drawing.members.map((e) => drawingMarkOf(e)?.ref).filter((ref): ref is string => Boolean(ref));
    let next = 1;
    for (const e of drawing.members) {
      // A label is its shape's; the title is the drawing's.
      if ((containerOf(e) && byId.has(containerOf(e)!)) || (drawing.agent && drawingMarkOf(e)?.role === "title")) continue;
      const own = drawing.agent ? drawingMarkOf(e)?.ref : undefined;
      let ref = own && !used.has(own) ? own : "";
      // e1, e2…: never one the agent gave another element of the drawing.
      if (!ref)
        do ref = `e${next++}`;
        while (used.has(ref) || named.includes(ref));
      used.add(ref);
      refOf.set(e.id, { drawing: drawing.id, ref });
    }
  }
  const endName = (drawing: string, id: string | undefined): string | undefined => {
    if (!id) return undefined;
    const found = refOf.get(id);
    if (found) return found.drawing === drawing ? found.ref : `${found.drawing}/${found.ref}`;
    const target = byId.get(id);
    return target && nodeKindOf(target) ? `node ${options.nameOf(id) || id}` : undefined;
  };

  const read: DrawingRead[] = [];
  for (const drawing of drawings) {
    if (options.only && !drawing.members.some((e) => options.only!.has(e.id) || options.only!.has(containerOf(e) ?? ""))) continue;
    const about = drawing.agent ? drawingAbout(drawing.members) : null;
    const titleOf = drawing.members.find((e) => drawingMarkOf(e)?.role === "title" && drawingIdOf(e) === drawing.id) as ExcalidrawTextElement | undefined;
    const shown = drawing.members.filter((e) => e !== titleOf);
    const box = boundsOf((shown.length ? shown : drawing.members).map(boxOf));
    const title = titleOf ? titleOf.originalText || titleOf.text : about?.title;
    const labelOf = (e: ExcalidrawElement) => {
      const label = drawing.members.find((m) => containerOf(m) === e.id && m.type === "text") as ExcalidrawTextElement | undefined;
      return label ? typed(label) : undefined;
    };
    const listed = shown.filter((e) => refOf.has(e.id) && (!options.only || options.only.has(e.id) || drawing.members.some((m) => containerOf(m) === e.id && options.only!.has(m.id))));
    read.push({
      drawing: drawing.id,
      by: about ? (about.drawnBy === options.callerId ? "you" : options.nameOf(about.drawnBy) || "another agent") : "user",
      ...(title ? { title: shortened(title, MAX_TEXT, "") } : {}),
      x: round(box.x),
      y: round(box.y),
      width: round(box.width),
      height: round(box.height),
      elements: listed.map((e) => elementRead(e, refOf.get(e.id)!.ref, box, labelOf(e), (id) => endName(drawing.id, id))),
    });
  }
  return read.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** One element's line: relative to `origin`, its drawing's top-left. */
function elementRead(e: ExcalidrawElement, id: string, origin: Rect, label: string | undefined, end: (id: string | undefined) => string | undefined): Record<string, unknown> {
  const at = (x: number, y: number) => [round(x - origin.x), round(y - origin.y)];
  const out: Record<string, unknown> = { id, type: e.type };
  const color = colorWord(e.strokeColor, DEFAULT_STROKES);
  const fill = colorWord(e.backgroundColor, NO_FILL);
  if (e.type === "arrow" || e.type === "line") {
    const linear = e as ExcalidrawArrowElement;
    const points = linear.points.map(([px, py]) => at(e.x + px, e.y + py));
    out.from = points[0];
    out.to = points[points.length - 1];
    const bends = points.slice(1, -1);
    if (bends.length > 0 && bends.length <= MAX_BENDS) out.via = bends;
    else if (bends.length > MAX_BENDS) out.bends = bends.length;
    const start = end(linear.startBinding?.elementId);
    const finish = end(linear.endBinding?.elementId);
    if (start) out.start = start;
    if (finish) out.end = finish;
    if (e.type === "arrow" && (linear.startArrowhead || !linear.endArrowhead)) out.heads = linear.startArrowhead ? (linear.endArrowhead ? "both" : "start") : "none";
  } else if (e.type === "text") {
    const text = e as ExcalidrawTextElement;
    [out.x, out.y] = at(e.x, e.y);
    out.text = typed(text);
    if (text.fontSize !== DEFAULT_FONT_SIZE) out.size = text.fontSize;
  } else {
    [out.x, out.y] = at(e.x, e.y);
    out.width = round(e.width);
    out.height = round(e.height);
  }
  if (label) out.label = label;
  if (color) out.color = color;
  if (fill && e.type !== "text" && e.type !== "arrow" && e.type !== "line") out.fill = fill;
  if (e.strokeStyle && e.strokeStyle !== "solid") out.stroke = e.strokeStyle;
  if (e.angle) out.angle = round((e.angle * 180) / Math.PI);
  return out;
}
