import { getCurrentWindow } from "@tauri-apps/api/window";
import { createStore } from "zustand";

/**
 * Whether anybody can see the window: false while it is minimized or the page is hidden. What only feeds the screen (a
 * branch's name, "3 min ago") rests meanwhile and is read again at once when the window is back. What works for the
 * agents, the missions or the alerts never asks this: it goes on.
 */
export const windowSeenStore = createStore<{ seen: boolean }>()(() => ({ seen: true }));

let installed = false;

/** For the app's life. The page itself is not told of a minimize: Windows reports it as a resize to nothing. */
export async function installWindowSeen(): Promise<void> {
  if (installed) return;
  installed = true;
  let minimized = false;
  const tell = () => windowSeenStore.setState({ seen: !minimized && document.visibilityState !== "hidden" });
  document.addEventListener("visibilitychange", tell);
  // A window with the focus is on screen, whatever its last resize said.
  window.addEventListener("focus", () => {
    minimized = false;
    tell();
  });
  await getCurrentWindow().onResized(({ payload }) => {
    minimized = payload.width === 0 && payload.height === 0;
    tell();
  });
}

/**
 * Runs `work` at once (`first: "later"`: not before `everyMs` has passed), then `everyMs` after each run is done (one that takes longer than that is never doubled), for as
 * long as the window is seen; back on screen, a run that fell due meanwhile is made at once. Returns what stops it.
 */
export function repeatWhileSeen(work: () => unknown, everyMs: number, { first = "now" }: { first?: "now" | "later" } = {}): () => void {
  let stopped = false;
  let running = false;
  let due = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = () => {
    clearTimeout(timer);
    if (stopped || running || !windowSeenStore.getState().seen) return;
    timer = setTimeout(() => void run(), Math.max(0, due - Date.now()));
  };
  const run = async () => {
    running = true;
    try {
      await work();
    } catch (error) {
      console.warn("a repeated read failed", error);
    }
    running = false;
    due = Date.now() + everyMs;
    wait();
  };
  const off = windowSeenStore.subscribe(wait);
  if (first === "now") void run();
  else {
    due = Date.now() + everyMs;
    wait();
  }
  return () => {
    stopped = true;
    clearTimeout(timer);
    off();
  };
}
