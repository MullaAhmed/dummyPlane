import { createStore } from "zustand";

/** How far the engine is while this PC gets it, which it does once for each version: `share` is 0 to 1, null when unknown. */
export interface Getting {
  step: "download" | "check";
  share: number | null;
}

/** Null when the engine is here, or nobody asked for it. */
export const engineGetting = createStore<{ now: Getting | null }>()(() => ({ now: null }));
