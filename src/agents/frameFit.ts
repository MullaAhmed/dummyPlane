import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { groupInfoOf, type Rect } from "@/canvas/groups";
import { heldOf } from "@/canvas/nests";
import { nodeKindOf } from "@/canvas/nodeElement";
import { notesByHost, notesStandingWith } from "@/nodes/note/link";
import { PADDING, PADDING_BOTTOM, PADDING_TOP } from "./groupLayout";

/**
 * A group's frame holds its members. Its label stands on its top edge, above it (@/canvas/overlay/GroupLabels), over
 * the nodes: a member that crosses the top line has its header under the label; and Excalidraw clips a frame's children
 * to it (frameRendering.clip). Before, a frame only ever grew right and down (a new cell, the spawn layout), and
 * nothing grew it when a member was dragged across an edge, or stood above or left of it.
 *
 * A member's quick notes stand in its group too, beside it (src/nodes/note: in no frame, so Excalidraw neither clips
 * nor drags them; they follow their host): the frame holds them with it, where their links put them, but for one the
 * user left apart from its host (`notesStandingWith`). Before, a note never went inside a frame, and one beside an
 * agent in a group stood outside it, above its top edge when the grid left no room beside the agent.
 */

/** Rounding, not a member out of its frame. */
const EDGE = 0.5;

/**
 * The frame `frame` takes to hold `members` (their boxes): grown on each side one of them crosses, to the grid's
 * padding past it (PADDING beside, PADDING_TOP above, for the label, PADDING_BOTTOM under, for a terminal's steps).
 * With `padded`, a member that stands inside the edge but closer than that padding grows it too: the spawn layout
 * keeps its tree that far inside, as the grid does. Never smaller; `frame` itself when it holds them.
 */
export function frameHolding(frame: Rect, members: readonly Rect[], padded = false): Rect {
  if (members.length === 0) return frame;
  const left = Math.min(...members.map((m) => m.x));
  const top = Math.min(...members.map((m) => m.y));
  const right = Math.max(...members.map((m) => m.x + m.width));
  const bottom = Math.max(...members.map((m) => m.y + m.height));
  const inset = padded ? { left: PADDING, top: PADDING_TOP, right: PADDING, bottom: PADDING_BOTTOM } : { left: 0, top: 0, right: 0, bottom: 0 };
  const x1 = left < frame.x + inset.left - EDGE ? left - PADDING : frame.x;
  const y1 = top < frame.y + inset.top - EDGE ? top - PADDING_TOP : frame.y;
  const x2 = right > frame.x + frame.width - inset.right + EDGE ? right + PADDING : frame.x + frame.width;
  const y2 = bottom > frame.y + frame.height - inset.bottom + EDGE ? bottom + PADDING_BOTTOM : frame.y + frame.height;
  if (x1 === frame.x && y1 === frame.y && x2 === frame.x + frame.width && y2 === frame.y + frame.height) return frame;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/** The group frames a fit takes care of: not a folded one (its terminals are hidden), nor a group of groups (it follows its groups, ./nests.ts). */
function fitted(frame: ExcalidrawElement): boolean {
  const info = groupInfoOf(frame);
  return !frame.isDeleted && info !== null && !info.folded && heldOf(frame).length === 0;
}

/** The members a group's frame holds: the nodes whose frame it is (its wires and drawings aside). */
function membersOf(elements: readonly ExcalidrawElement[], frameId: string): ExcalidrawElement[] {
  return elements.filter((e) => !e.isDeleted && e.frameId === frameId && nodeKindOf(e) !== null);
}

/** `members` (their boxes) and the quick notes standing with them (`notesStandingWith`): what their group's frame holds. `byHost`, `notesByHost` of the scene. */
export function withTheirNotes(members: readonly (Rect & { id: string })[], byHost: ReadonlyMap<string, readonly ExcalidrawElement[]>): Rect[] {
  return [...members, ...members.flatMap((m) => notesStandingWith(m, byHost.get(m.id) ?? []))];
}

/**
 * What the group `frameId` holds, as boxes: its members and their quick notes (`withTheirNotes`). Where a new member
 * goes in its grid (a cell clear of these), and what its frame grows to hold.
 */
export function groupBoxesOf(elements: readonly ExcalidrawElement[], frameId: string, byHost: ReadonlyMap<string, readonly ExcalidrawElement[]> = notesByHost(elements)): Rect[] {
  return withTheirNotes(membersOf(elements, frameId), byHost);
}

/** Each group frame of `elements` that does not hold its members and their notes, and the frame it takes to (`frameHolding`). */
export function framesToHold(elements: readonly ExcalidrawElement[]): Map<string, Rect> {
  const grown = new Map<string, Rect>();
  const byHost = notesByHost(elements);
  for (const frame of elements) {
    if (!fitted(frame)) continue;
    const held = frameHolding(frame, groupBoxesOf(elements, frame.id, byHost));
    if (held !== frame) grown.set(frame.id, held);
  }
  return grown;
}

const random = () => Math.floor(Math.random() * 2 ** 31);

/** `elements` with the frames of `rects` at those rects, their versions bumped as Excalidraw's newElementWith does (tests cannot load Excalidraw). */
export function withFrameRects<T extends ExcalidrawElement>(elements: readonly T[], rects: ReadonlyMap<string, Rect>): T[] {
  return elements.map((e) => {
    const r = rects.get(e.id);
    return r ? ({ ...e, x: r.x, y: r.y, width: r.width, height: r.height, version: e.version + 1, versionNonce: random(), updated: Date.now() } as T) : e;
  });
}

/**
 * The frames of `rects` grown only on their top and left (their right and bottom edges where `elements` has them): the
 * first of the two steps a fit takes, as what stands above or left of a frame makes room upward or leftward.
 */
export function topLeftOnly(elements: readonly ExcalidrawElement[], rects: ReadonlyMap<string, Rect>): Map<string, Rect> {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const out = new Map<string, Rect>();
  for (const [id, r] of rects) {
    const frame = byId.get(id);
    if (!frame) continue;
    const right = frame.x + frame.width;
    const bottom = frame.y + frame.height;
    const x = Math.min(frame.x, r.x);
    const y = Math.min(frame.y, r.y);
    if (x !== frame.x || y !== frame.y) out.set(id, { x, y, width: right - x, height: bottom - y });
  }
  return out;
}
