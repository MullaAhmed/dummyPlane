import type { KeyboardEvent } from "react";

/**
 * For a menu or a popover, drawn outside what opened it: its keys stop there. Else they reach the canvas, which takes
 * Backspace and Delete for the selected card and asks to close its agent, and a letter for a tool of its own. A shortcut
 * held with Ctrl or ⌘ goes on, but for those two keys. Radix closes on Escape before this hears it.
 */
export const keepKeys = <T extends Element>(own?: (event: KeyboardEvent<T>) => void) => (event: KeyboardEvent<T>) => {
  own?.(event);
  if ((!event.ctrlKey && !event.metaKey) || event.key === "Backspace" || event.key === "Delete") event.stopPropagation();
};
