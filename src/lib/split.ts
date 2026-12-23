import { createStore, useStore } from "zustand";

/*
 * The sizes a person gave the Chat view's columns (the chat list, what stands beside the conversation, the terminals
 * under it), by name. One size per column, not per chat: it holds when another chat opens and at the next start
 * (the webview's own storage). A column with no size here keeps its own default.
 */

export const SPLIT_STORAGE_KEY = "dp.split";

export interface SplitBounds {
  min: number;
  max: number;
}

/** A step of an arrow key, and the larger one with Shift. */
const STEP = 16;
const BIG_STEP = 64;

/** The size inside its bounds, whole pixels. A room smaller than the least gives the least. */
export function clampSplit(size: number, { min, max }: SplitBounds): number {
  if (!Number.isFinite(size)) return min;
  return Math.round(Math.max(min, Math.min(Math.max(min, max), size)));
}

/**
 * The size a key asks for, or null for a key that does not resize. `grow` is the side the handle stands on: 1 on a
 * column's far edge (the arrow toward the far side widens it), -1 on its near edge (a dock's top: up makes it taller).
 */
export function sizeForKey(key: string, size: number, bounds: SplitBounds, axis: "x" | "y", grow: 1 | -1, big: boolean): number | null {
  if (key === "Home") return clampSplit(bounds.min, bounds);
  if (key === "End") return clampSplit(bounds.max, bounds);
  const toward = axis === "x" ? { ArrowRight: 1, ArrowLeft: -1 } : { ArrowDown: 1, ArrowUp: -1 };
  const by = (toward as Record<string, number | undefined>)[key];
  return by === undefined ? null : clampSplit(size + by * grow * (big ? BIG_STEP : STEP), bounds);
}

/** What the storage holds, damaged or not: only whole positive numbers are kept. */
export function readSplits(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SPLIT_STORAGE_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]) && entry[1] > 0));
  } catch {
    return {};
  }
}

interface SplitState {
  sizes: Record<string, number>;
  /** The column being dragged: what stands over a page that would take the pointer from the handle covers it. */
  dragging: string | null;
}

export const splitStore = createStore<SplitState>()(() => ({ sizes: readSplits(), dragging: null }));

/** The size of a column, or null while it keeps its own. */
export const useSplitSize = (key: string): number | null => useStore(splitStore, (s) => s.sizes[key] ?? null);

/** Whether a column is being dragged now. */
export const useSplitDragging = (): boolean => useStore(splitStore, (s) => s.dragging !== null);

/** Gives a column a size (null: its own again), in the page at once; `keep` false leaves the storage as it was, for the frames of a drag. */
export function setSplit(key: string, size: number | null, keep = true) {
  const { [key]: _gone, ...rest } = splitStore.getState().sizes;
  const sizes = size === null ? rest : { ...rest, [key]: size };
  splitStore.setState({ sizes });
  if (!keep) return;
  try {
    localStorage.setItem(SPLIT_STORAGE_KEY, JSON.stringify(sizes));
  } catch {
    // No storage: the size holds for this session.
  }
}
