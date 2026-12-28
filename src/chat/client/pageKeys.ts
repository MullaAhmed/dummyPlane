import { isPageShortcut } from "@/commands/pageShortcuts";

/**
 * A shortcut the Chat view's page says was pressed in it (`t3/keys.ts`), pressed here: the app's one listener takes it as
 * if the keyboard were on the app, with all it minds (an open dialog, the palette, what is available). Only a name of the
 * fixed list, and only while the keyboard is in the page: it can press nothing else, nor while the person is elsewhere.
 */
export function pressFromPage(name: unknown, frame: HTMLIFrameElement) {
  if (!isPageShortcut(name) || document.activeElement !== frame) return;
  // The keyboard leaves the page first: what the command opens takes it.
  frame.blur();
  const parts = name.split("+");
  window.dispatchEvent(new KeyboardEvent("keydown", { key: parts.at(-1)!, ctrlKey: parts.includes("Ctrl"), shiftKey: parts.includes("Shift"), bubbles: true, cancelable: true }));
}
