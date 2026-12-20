import { createStore } from "zustand";
import { canvasStore } from "@/canvas/canvasStore";
import { farAt, type Far } from "./farAt";

/** One reading of the canvas's zoom for every node: all turn to cards together. */
export const farStore = createStore<Far>()(() => farAt(canvasStore.getState().view.zoom, false));

canvasStore.subscribe((state, before) => {
  if (state.view.zoom === before.view.zoom) return;
  const held = farStore.getState();
  const next = farAt(state.view.zoom, held.far);
  if (next.far !== held.far || next.step !== held.step) farStore.setState(next);
});
