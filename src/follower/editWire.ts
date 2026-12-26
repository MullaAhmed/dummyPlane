/*
 * What a browser may change on a canvas and on its boards, and what the window answers (docs/design/web-whole-app.md,
 * "Edits"). An edit is one gesture, sent once it ends: a drag, a stroke, a card moved. It names what it changes and says
 * nothing of the rest, so that no edit can take away what its page did not know of. Of a node it gives the place alone:
 * none closes an agent (`./actWire`, `close`) and none deletes a node but a quick note, by its own name.
 *
 * The window alone writes. It takes an edit when nobody else changed the same thing since the version it was made from
 * (`seq`, the canvas document's number; `was`, the words it replaces), runs its layout rules and saves; else it refuses it
 * whole, and the page shows the window's. Rust reads each into a closed list first (app_bridge/edits.rs).
 */
import type { KanbanPriority } from "@/nodes/types";

/** Where an element stands. `frame`: the group it is in. */
export interface Spot {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  frame: string | null;
}

export type Point = readonly [number, number];

/** The end of an arrow on a shape. */
export interface Hold {
  elementId: string;
  focus: number;
  gap: number;
  /** Of an elbow arrow: where on the shape, as parts of its width and its height. */
  fixed?: Point;
}

/** What a browser draws. */
export const SHAPES = ["rectangle", "diamond", "ellipse", "arrow", "line", "freedraw", "text"] as const;
export type Shape = (typeof SHAPES)[number];

/** A drawing, whole: these fields and no other. A link, a picture or a node is no drawing of a browser's. */
export interface Drawing extends Spot {
  type: Shape;
  angle: number;
  strokeColor: string;
  backgroundColor: string;
  fillStyle: "hachure" | "cross-hatch" | "solid" | "zigzag";
  strokeWidth: number;
  strokeStyle: "solid" | "dashed" | "dotted";
  roughness: number;
  opacity: number;
  roundness: number | null;
  seed: number;
  groupIds: string[];
  /** What is bound to it: its text, the arrows that end on it. */
  bound: { id: string; type: "arrow" | "text" }[];
  /** Of an arrow, a line and a stroke. Those of a long one went before it, in `points`: `pieces` of them. */
  points?: Point[];
  pressures?: number[];
  pieces?: number;
  start?: Hold | null;
  end?: Hold | null;
  startHead?: string | null;
  endHead?: string | null;
  elbow?: boolean;
  /** As it is broken into lines, and as it was typed. */
  text?: string;
  original?: string;
  fontSize?: number;
  fontFamily?: number;
  textAlign?: string;
  verticalAlign?: string;
  lineHeight?: number;
  autoResize?: boolean;
  container?: string | null;
}

/** Of a canvas: which, and the version of its document the person saw. */
interface OnCanvas {
  canvasId: string;
  /** The run of the window that number is of. */
  run: string;
  seq: number;
}
interface OnBoard {
  nodeId: string;
}
interface OnCard extends OnBoard {
  cardId: string;
}

/** A card's own words. */
export interface CardWords {
  title: string;
  notes: string;
  priority: KanbanPriority;
  due: string | null;
}

export interface EditArgs {
  /** Moved or resized: nodes, groups with all they hold, drawings. */
  place: OnCanvas & { spots: Spot[] };
  /** Drawn, or changed otherwise than in its place. */
  draw: OnCanvas & { drawings: Drawing[] };
  /** A piece of a long drawing's points, sent under the id of the `draw` that follows; it has no answer of its own. */
  points: { drawing: string; piece: number; points: Point[]; pressures: number[] };
  /** Drawings alone: a node named here is refused, with all the rest. */
  erase: OnCanvas & { ids: string[] };
  group: OnCanvas & { ids: string[] };
  /** The frame goes, what it holds stays. */
  ungroup: OnCanvas & { groupId: string };
  nameGroup: OnCanvas & { groupId: string; name: string; was: string };

  /** A quick note beside an agent; the answer says its node. */
  note: { hostId: string; text: string };
  noteText: { nodeId: string; text: string; was: string };
  noteGone: { nodeId: string; was: string };

  /** `cardId`: of the page's making, so that the card it shows at once is the one that comes. */
  cardAdd: OnCard & { columnId: string; words: CardWords };
  cardEdit: OnCard & { set: Partial<CardWords>; was: Partial<CardWords> };
  /** `before`: the card it stands above from now on; null, the column's end. */
  cardMove: OnCard & { columnId: string; before: string | null };
  cardGone: OnCard & { was: Pick<CardWords, "title" | "notes"> };
  /** An issue made of it in the board's repository, which the window knows. */
  cardIssue: OnCard;
  columnAdd: OnBoard & { columnId: string; title: string };
  columnName: OnBoard & { columnId: string; title: string; was: string };
  columnMove: OnBoard & { columnId: string; before: string | null };
  /** `cardIds`: the cards the person saw go with it. */
  columnGone: OnBoard & { columnId: string; cardIds: string[] };

  /** Takes back something this browser deleted: the edit's id. */
  undo: { edit: string };
}
export type EditName = keyof EditArgs;
export type Edit = { [Name in EditName]: { edit: Name; args: EditArgs[Name] } }[EditName];

/** What the window says of an edit, to its page: the document that holds it was told before. */
export type Edited = { edited: string; run: string } & (
  | { state: "done"; made?: string }
  /** It was not taken, and why; the page shows the window's again. */
  | { state: "refused"; why: string }
  /** Taken, but what follows from it elsewhere (GitHub) failed. */
  | { state: "late"; why: string }
);

export const isEdited = (body: unknown): body is Edited => typeof body === "object" && body !== null && typeof (body as { edited?: unknown }).edited === "string";

/** How many points one piece holds: well under the 64 KB of a word. */
export const PIECE_POINTS = 1_000;
/** The most pieces of one drawing. */
export const PIECES_MOST = 50;
/** The most elements one edit names. */
export const ELEMENTS_MOST = 200;

/** The widest and highest a drawing is made: one far larger takes seconds and gigabytes to draw, on every screen that shows it. */
export const DRAWING_MOST = 100_000;
/** The thinnest line, which says how close the lines of a hatching are. The same two as in `edits.rs`. */
export const STROKE_LEAST = 0.5;
/** The least a node or a group is resized to: under it, nothing of it can be seen or taken hold of. A minimized agent is higher. */
export const NODE_LEAST = 40;

/** Whether a drawing is of a size that any screen draws at once. */
export const isDrawable = ({ width, height, strokeWidth, points = [] }: Pick<Drawing, "width" | "height" | "strokeWidth" | "points">): boolean =>
  Math.max(Math.abs(width), Math.abs(height)) <= DRAWING_MOST && !(strokeWidth < STROKE_LEAST) && points.every(([x, y]) => Math.abs(x) <= DRAWING_MOST && Math.abs(y) <= DRAWING_MOST);
