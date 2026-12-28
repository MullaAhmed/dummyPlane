import { useEffect, type RefObject } from "react";
import { createStore } from "zustand/vanilla";

/*
 * Who takes a file dropped on the page. What takes one (a chat's message field) says so here, and `@/canvas/fileDrop`
 * finds it from where the file is dropped: anywhere on its chat, not on the field alone.
 */

/** Set on what takes files. */
export const TAKES_FILES = "data-takes-files";

export interface FileTaker {
  take: (files: readonly File[]) => void;
  /** Why it takes none now; null when it does. */
  refuses: string | null;
}

const takers = new WeakMap<Element, FileTaker>();

/** What the element at `ref` takes, as last drawn. It carries `TAKES_FILES`. */
export function useFileTaker(ref: RefObject<HTMLElement | null>, taker: FileTaker) {
  // At each drawing: the element may come after what draws it (a field folded, then shown).
  useEffect(() => {
    if (ref.current) takers.set(ref.current, taker);
  });
}

/** What takes the files dropped on `scope`, a node or the chat view; null when nothing in it does. */
export function fileTakerIn(scope: Element): FileTaker | null {
  const element = scope.querySelector(`[${TAKES_FILES}]`);
  return (element && takers.get(element)) ?? null;
}

/** What files are being dragged over now, and why it takes none of them. `DropVeil` draws it. */
export interface FileDrag {
  scope: Element | null;
  refuses: string | null;
}
export const NO_FILE_DRAG: FileDrag = { scope: null, refuses: null };
export const fileDragStore = createStore<FileDrag>(() => NO_FILE_DRAG);
