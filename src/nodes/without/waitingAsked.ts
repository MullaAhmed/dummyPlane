import { createStore } from "zustand/vanilla";
import { openSettings } from "@/settings/settingsStore";

/** Counts the times the person asked to see what waits for their approval: the Library shows it each time, open already or not. */
export const waitingAsked = createStore<{ times: number }>()(() => ({ times: 0 }));

/** Settings > Library, at what waits. The Library listens: the canvas and the chats know nothing of it. */
export function showWhatWaits() {
  waitingAsked.setState(({ times }) => ({ times: times + 1 }));
  void openSettings("library");
}
