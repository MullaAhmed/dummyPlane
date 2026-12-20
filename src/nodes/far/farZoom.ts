import { createStore } from "zustand";
import { canvasStore } from "@/canvas/canvasStore";

/** Below this zoom a terminal's words cannot be read: its node draws its card (./FarCard.tsx)... */
export const FAR_IN = 0.45;
/** ...until the zoom is back above this: a zoom that rests on the edge does not flicker. */
export const FAR_OUT = 0.48;

export interface Far {
  far: boolean;
  /**
   * The zoom the card is laid out by, in steps of 0.02 and never above the canvas's: it is drawn at the canvas's zoom over
   * this, so its words are never smaller than written, and a wheel turn restyles the cards once per step. 1 when not far.
   */
  step: number;
}

export function farAt(zoom: number, was: boolean): Far {
  const far = was ? zoom <= FAR_OUT : zoom < FAR_IN;
  return { far, step: far ? Math.max(1, Math.floor(zoom * 50 + 1e-6)) / 50 : 1 };
}

/** One reading of the canvas's zoom for every node: all turn to cards together. */
export const farStore = createStore<Far>()(() => farAt(canvasStore.getState().view.zoom, false));

canvasStore.subscribe((state, before) => {
  if (state.view.zoom === before.view.zoom) return;
  const held = farStore.getState();
  const next = farAt(state.view.zoom, held.far);
  if (next.far !== held.far || next.step !== held.step) farStore.setState(next);
});
