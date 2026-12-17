import { newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { withWorkResized } from "@/agents/families";
import { isByHand } from "@/agents/familyLayout";
import { boundsOf, frameAround, freeSpotClear, overlap } from "@/agents/groupLayout";
import { makingRoomFor, withRoomForGroups } from "@/agents/groupRoom";
import { drawnObstacles } from "@/agents/placeBeside";
import { rerouteWires } from "@/agents/wires";
import { groupInfoOf, type Rect } from "@/canvas/groups";
import { nestLinkOf } from "@/canvas/nests";
import { NODE_SIZE, nodeKindOf } from "@/canvas/nodeElement";
import type { OutputPayload } from "@/nodes/types";
import { OUTPUT_FLOOR } from "./fitHeight";

/**
 * The size an agent asks for its output (show_output's `width` and `height`; the user, 2026-12-17: "the agent should be
 * able to set the output node size"). Each is optional, in the canvas's pixels, kept between limits. With no height the
 * node goes on following its content (`./fitHeight.ts`); with one it keeps it, and its body scrolls past it; 0 gives
 * the height back to the content. A side a person dragged is theirs: what an agent asks for it changes nothing, and
 * the answer says so, since an agent that repeats its arguments at each update would undo the drag every time.
 */

/**
 * Measured on seventeen real outputs: at 360 four of them had a table's last column cut, at 400 only one of five columns; at 900
 * every table stands as columns on one line or two, and past 1,200 a node is a wall on the canvas.
 */
export const OUTPUT_WIDTH = { min: 400, max: 1200 } as const;
/** From the height a short answer gets to two terminals' height. */
export const OUTPUT_HEIGHT = { min: OUTPUT_FLOOR, max: 1200 } as const;

/** What a call asks: a side left out is left as it is; a height of 0 follows the content. */
export interface SizeAsked {
  width?: number;
  height?: number;
}

const within = (value: number, { min, max }: { min: number; max: number }) => Math.min(Math.max(Math.round(value), min), max);

/** `raw`, a number of pixels or its digits; undefined when left out, null when it is neither. */
function pixels(raw: unknown): number | undefined | null {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const value = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+(\.\d+)?$/.test(raw.trim()) ? Number(raw) : NaN;
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** The size the arguments ask for, within the limits; or the argument that is no size. */
export function sizeAsked(args: { width?: unknown; height?: unknown }): SizeAsked | { wrong: "width" | "height" } {
  const width = pixels(args.width);
  const height = pixels(args.height);
  if (width === null) return { wrong: "width" };
  if (height === null) return { wrong: "height" };
  return {
    ...(width === undefined ? {} : { width: within(width, OUTPUT_WIDTH) }),
    ...(height === undefined ? {} : { height: height === 0 ? 0 : within(height, OUTPUT_HEIGHT) }),
  };
}

type SizeMarks = Pick<OutputPayload, "autoWidth" | "autoHeight" | "heightFixed">;

export interface SizePlan {
  /** The size the element takes. */
  width: number;
  height: number;
  /** What the payload remembers of it. */
  marks: SizeMarks;
  /** The sides asked for that a person sized: they stay. */
  kept: ("width" | "height")[];
}

/**
 * Which sides of an output that stands at `box` a person sized: what differs from what the app last set. An output from
 * before `autoWidth` was made at the width every output was; one from before `autoHeight`, at their height.
 */
export function sizedByHand(box: { width: number; height: number }, marks: SizeMarks): { width: boolean; height: boolean } {
  return { width: box.width !== (marks.autoWidth ?? NODE_SIZE.output.width), height: box.height !== (marks.autoHeight ?? NODE_SIZE.output.height) };
}

/** What `asked` makes of an output that stands at `box` with `marks`: a side the person sized is kept. */
export function planSize(box: { width: number; height: number }, marks: SizeMarks, asked: SizeAsked): SizePlan {
  const byHand = sizedByHand(box, marks);
  const { autoWidth, autoHeight, heightFixed } = marks;
  const plan: SizePlan = { width: box.width, height: box.height, marks: { autoWidth, autoHeight, heightFixed }, kept: [] };
  if (asked.width !== undefined) {
    if (byHand.width) plan.kept.push("width");
    else plan.width = plan.marks.autoWidth = asked.width;
  }
  if (asked.height !== undefined) {
    if (byHand.height) plan.kept.push("height");
    else {
      plan.marks.heightFixed = asked.height !== 0;
      plan.height = plan.marks.autoHeight = asked.height || box.height;
    }
  }
  return plan;
}

const boxOf = ({ x, y, width, height }: Rect): Rect => ({ x, y, width, height });

/**
 * `elements` with the output `id` at `size`. Its top left corner stays, so what the user was reading does not jump, unless
 * it would grow over a node, a drawing or a frame: it then goes to the nearest spot clear of them, and of `avoid` (an
 * occupied lane), as a new one does (`@/agents/placeBeside`). In a group, only the group's own nodes are in its way: the
 * frame grows to hold it and what the frame then covers moves aside (`@/agents/groupRoom`). In a family's group the whole
 * is laid out around it (`@/agents/families`), unless the user put it where it is. Its wires are drawn again.
 * `elements` itself when the output has that size already.
 */
export function withOutputSize(elements: readonly ExcalidrawElement[], id: string, size: { width: number; height: number }, avoid: readonly Rect[] = []): readonly ExcalidrawElement[] {
  const output = elements.find((e) => e.id === id && !e.isDeleted);
  if (!output || (output.width === size.width && output.height === size.height)) return elements;
  const frame = output.frameId ? elements.find((e) => e.id === output.frameId && !e.isDeleted && groupInfoOf(e) !== null) : undefined;
  const resized = elements.map((e) => (e === output ? newElementWith(e, { width: size.width, height: size.height }) : e));
  const settled = isByHand(output) ? null : withWorkResized(resized, id);
  if (settled) return settled;
  const aside = frame ? makingRoomFor(elements, frame.id) : new Set<string>();
  const ownNest = nestLinkOf(frame);
  const was = boxOf(output);
  const wanted = { ...was, ...size };
  const obstacles = [
    ...elements
      .filter((e) => !e.isDeleted && e.id !== id && e.id !== output.frameId && e.id !== ownNest && !aside.has(e.id) && (nodeKindOf(e) !== null || e.type === "frame"))
      .map(boxOf),
    ...drawnObstacles(elements, wanted),
  ];
  // What it already stood on (the user put it there) is no reason to move it.
  const meets = obstacles.some((box) => overlap(wanted, box) > 0 && overlap(was, box) === 0);
  const spot = meets ? freeSpotClear(wanted, obstacles, avoid) : wanted;
  const grown = frame ? boundsOf([frame, frameAround([{ ...wanted, x: spot.x, y: spot.y }])]) : null;
  const next = elements.map((e) =>
    e.id === id ? newElementWith(e, { x: spot.x, y: spot.y, width: size.width, height: size.height }) : frame && e.id === frame.id ? newElementWith(e, grown!) : e,
  );
  const routed = rerouteWires(next, new Set(frame ? [id, frame.id] : [id]));
  return frame ? withRoomForGroups(elements, routed) : routed;
}
