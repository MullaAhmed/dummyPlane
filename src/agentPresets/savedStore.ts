import { useEffect, useState } from "react";
import { createStore, useStore } from "zustand";

/** How long the editor's footer says Saved before it goes back to its resting line. */
export const SAVED_MS = 3000;

/** When each preset was last saved by the editor (`savePreset`), by id: the footer says Saved for a few seconds after. */
export const savedStore = createStore<{ at: Readonly<Record<string, number>> }>(() => ({ at: {} }));

export const markSaved = (presetId: string, now = Date.now()): void => savedStore.setState(({ at }) => ({ at: { ...at, [presetId]: now } }));

/** The next edit: the footer goes back to its resting line at once. */
export function clearSaved(presetId: string): void {
  if (savedStore.getState().at[presetId] === undefined) return;
  savedStore.setState(({ at }) => {
    const { [presetId]: _gone, ...rest } = at;
    return { at: rest };
  });
}

/** True for `SAVED_MS` after a preset's save, until its next edit; an editor opened later reads no stale Saved. */
export function useJustSaved(presetId: string): boolean {
  const at = useStore(savedStore, (s) => s.at[presetId]);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const left = at === undefined ? 0 : SAVED_MS - (Date.now() - at);
    setShown(left > 0);
    if (left <= 0) return;
    const timer = setTimeout(() => setShown(false), left);
    return () => clearTimeout(timer);
  }, [at, presetId]);
  return shown;
}
