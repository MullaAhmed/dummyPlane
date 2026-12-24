import { createStore, useStore } from "zustand";
import { focusOpener, returnFocus } from "@/lib/focusReturn";

/**
 * The command bar called for ("Write an instruction", Ctrl+Shift+M). With an agent on the canvas the bar is not there
 * by itself, since each agent has a field of its own: it is up while there is nobody to write to, while several are
 * selected, while it holds words not sent, and when called, until Escape or until the keyboard leaves it empty.
 */
interface BarState {
  called: boolean;
  /** Escape took it away: it stays so, its words kept, until it is called or several others are selected. */
  away: boolean;
}

export const barStore = createStore<BarState>()(() => ({ called: false, away: false }));
export const useBar = <T,>(selector: (state: BarState) => T): T => useStore(barStore, selector);

/** What had the keyboard before the bar was called: Escape gives it back. */
let opener: HTMLElement | null = null;

const BAR = "[data-command-bar]";

/** "Write an instruction": the bar up, the cursor in its field. False when it is not on screen. */
export function focusCommandBar(doc: Document = document): boolean {
  const field = doc.querySelector<HTMLTextAreaElement>(`${BAR} textarea`);
  if (!field) return false;
  if (!field.closest(BAR)!.contains(doc.activeElement)) opener = focusOpener(doc);
  barStore.setState({ called: true, away: false });
  field.focus();
  // A bar that was away takes the keyboard once it is drawn.
  if (doc.activeElement !== field) requestAnimationFrame(() => field.focus());
  return true;
}

/** Escape in the bar: it goes, what is written in it kept, and the keyboard goes back where it was, else to the canvas. */
export function leaveCommandBar(doc: Document = document) {
  const bar = doc.querySelector(BAR);
  const back = opener;
  opener = null;
  if (!returnFocus(back, bar, doc)) {
    if (doc.activeElement instanceof HTMLElement) doc.activeElement.blur();
    doc.querySelector<HTMLElement>(".excalidraw-container")?.focus({ preventScroll: true });
  }
  barStore.setState({ called: false, away: true });
}
