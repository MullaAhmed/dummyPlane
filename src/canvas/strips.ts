import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { Rect } from "./groups";
import { nodeKindOf } from "./nodeElement";

/**
 * The strip of a family's group (src/agents/familyLayout.ts): its finished sub-agents folded into one line at the bottom
 * of their column (under the group's grid in another layout: src/agents/arrange.ts), opened by a press into their small cards. No node of its own: each folded agent's element stands at
 * the strip's place and size, clear and locked, so its wires, and the lights on them, run to the strip; the strip itself
 * is drawn over them (./overlay/FinishedStrips.tsx).
 *
 * What the scene keeps: on each folded agent, and on a quick note standing beside one, the agent its family starts from
 * (`FoldedIn`); on that agent, the order they folded in and whether the strip is open (`StripMark`), and where the user
 * put the strip, if they did (`StripPlace`): that place outlives the strip, for the next one.
 */

/** `customData` key of what is folded in a strip. */
const FOLDED_IN = "foldedIn";
/** `customData` key of the parent whose strip it is. */
const STRIP = "strip";

export interface FoldedIn {
  /** The parent the strip is of. */
  of: string;
  /** Its own size, given back when it comes out: a note's, or the one an agent has as a terminal. */
  size?: { width: number; height: number };
}

export interface StripMark {
  ids: string[];
  open?: true;
}

/** A strip of the scene on screen. */
export interface Strip extends Rect {
  rootId: string;
  /** The agents folded in it, in the order of its names and cards. */
  ids: string[];
  open: boolean;
}

/** A strip's height folded: a minimized terminal's card's (src/nodes/terminal/minimize.ts). */
export const STRIP_HEIGHT = 68;
/** Open: the row that folds it, over the cards. */
export const STRIP_HEAD = 56;
/** Open: the air around the cards and between them. */
export const STRIP_PADDING = 16;
export const STRIP_GAP = 12;
/** The least a card is wide: a minimized terminal's. */
const CARD_WIDTH = 280;

/** How many cards a strip `width` wide shows side by side. */
export const stripColumns = (width: number): number => Math.max(1, Math.floor((width - 2 * STRIP_PADDING + STRIP_GAP) / (CARD_WIDTH + STRIP_GAP)));

/** The height of a strip `width` wide holding `count` agents. */
export function stripHeight(count: number, open: boolean, width: number): number {
  if (!open) return STRIP_HEIGHT;
  const rows = Math.ceil(count / stripColumns(width));
  return STRIP_HEAD + rows * STRIP_HEIGHT + (rows - 1) * STRIP_GAP + STRIP_PADDING;
}

export function foldedInOf(element: ExcalidrawElement): FoldedIn | null {
  const raw = element.customData?.[FOLDED_IN] as Partial<FoldedIn> | undefined;
  return raw && typeof raw.of === "string" ? (raw as FoldedIn) : null;
}

export const isFoldedIn = (element: ExcalidrawElement): boolean => foldedInOf(element) !== null;

/** `customData` of what is folded in a strip, or of what came out of one (`mark` null). */
export function withFoldedIn(customData: ExcalidrawElement["customData"], mark: FoldedIn | null): Record<string, unknown> {
  const { [FOLDED_IN]: _was, ...rest } = customData ?? {};
  return mark ? { ...rest, [FOLDED_IN]: mark } : rest;
}

export function stripMarkOf(element: ExcalidrawElement | undefined): StripMark | null {
  const raw = element?.customData?.[STRIP] as Partial<StripMark> | undefined;
  if (!raw || !Array.isArray(raw.ids)) return null;
  return {
    ids: raw.ids.filter((id): id is string => typeof id === "string"),
    ...(raw.open === true ? { open: true as const } : {}),
  };
}

/** `customData` of a parent with its strip's mark, or without one. */
export function withStripMark(customData: ExcalidrawElement["customData"], mark: StripMark | null): Record<string, unknown> {
  const { [STRIP]: _was, ...rest } = customData ?? {};
  return mark ? { ...rest, [STRIP]: mark } : rest;
}

/** `customData` key of a parent whose strip the user dragged: where it stands, from the parent's corner. */
const STRIP_PLACE = "stripPlace";

/** Where the user put a parent's strip, from its corner: the layouts keep it there, as a sub-agent dragged, until the group is arranged; null when they did not. */
export function stripPlaceOf(element: ExcalidrawElement | undefined): { x: number; y: number } | null {
  const raw = element?.customData?.[STRIP_PLACE] as { x?: unknown; y?: unknown } | undefined;
  return raw && typeof raw.x === "number" && typeof raw.y === "number" && Number.isFinite(raw.x) && Number.isFinite(raw.y) ? { x: raw.x, y: raw.y } : null;
}

/** `customData` of a parent with the place the user gave its strip, or without one. */
export function withStripPlace(customData: ExcalidrawElement["customData"], place: { x: number; y: number } | null): Record<string, unknown> {
  const { [STRIP_PLACE]: _was, ...rest } = customData ?? {};
  return place ? { ...rest, [STRIP_PLACE]: { x: place.x, y: place.y } } : rest;
}

/** The agents folded in the strip of `rootId`, live, in its order. */
export function foldedIn(elements: readonly ExcalidrawElement[], rootId: string): ExcalidrawElement[] {
  const folded = elements.filter((e) => !e.isDeleted && nodeKindOf(e) === "terminal" && foldedInOf(e)?.of === rootId);
  const order = new Map((stripMarkOf(elements.find((e) => e.id === rootId))?.ids ?? []).map((id, i) => [id, i]));
  return folded.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
}

/** The strips that stand in each frame, by the frame's id. */
export function stripsByFrame(elements: readonly ExcalidrawElement[]): Map<string, Strip[]> {
  const roots = new Map<string, string>();
  for (const e of elements) {
    const mark = e.isDeleted || !e.frameId || nodeKindOf(e) !== "terminal" ? null : foldedInOf(e);
    if (mark && !roots.has(mark.of)) roots.set(mark.of, e.frameId!);
  }
  const strips = new Map<string, Strip[]>();
  for (const [rootId, frameId] of roots) {
    const members = foldedIn(elements, rootId).filter((e) => e.frameId === frameId);
    const { x, y, width, height } = members[0];
    const open = stripMarkOf(elements.find((e) => e.id === rootId))?.open === true;
    strips.set(frameId, [...(strips.get(frameId) ?? []), { rootId, ids: members.map((e) => e.id), open, x, y, width, height }]);
  }
  return strips;
}
