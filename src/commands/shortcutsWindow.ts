import { createStore, useStore } from "zustand";

/**
 * The window that lists the keyboard shortcuts (`ShortcutsDialog`): where it is opened from. Light on purpose, as the
 * catalog of commands imports it: any code may open the window (the search bar, a row of Settings › Help).
 */
export const shortcutsWindowStore = createStore<{ open: boolean; instant: boolean }>()(() => ({ open: false, instant: false }));

export const useShortcutsWindow = <T,>(selector: (state: { open: boolean; instant: boolean }) => T): T => useStore(shortcutsWindowStore, selector);

/** Opens the window: at once for the search bar (`instant`), with its fade for a click. */
export function showShortcutsWindow({ instant = false }: { instant?: boolean } = {}) {
  shortcutsWindowStore.setState({ open: true, instant });
}

export function closeShortcutsWindow() {
  shortcutsWindowStore.setState({ open: false });
}
