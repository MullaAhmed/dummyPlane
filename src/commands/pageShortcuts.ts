import { shortcutOf, type Shortcut } from "./shortcuts";

/**
 * dummyPlane's shortcuts that also work with the keyboard inside the Chat view's page, another origin whose keys the app
 * never hears: the page names one of these to the app (`t3/keys.ts`), and nothing else, and the app presses it
 * (`src/chat/client/pageKeys.ts`). Each is dummyPlane's there: the page's own action on the same keys loses them.
 * Not here: Ctrl+G (the Code page's, never under the page) and Ctrl+Shift+G (the canvas's selection, which a chat does
 * not show: the page keeps it).
 */
export const PAGE_SHORTCUTS: readonly Shortcut[] = ["Ctrl+Tab", "Ctrl+Shift+Tab", "Ctrl+P", "Ctrl+Shift+P", "Ctrl+Shift+A", "Shift+Escape", "Ctrl+Shift+B", "Ctrl+Shift+M", "Ctrl+Shift+T", "Ctrl+,"];

export const isPageShortcut = (value: unknown): value is Shortcut => PAGE_SHORTCUTS.includes(value as Shortcut);

/** A keybinding as the page holds it (upstream's `KeybindingShortcut`): `mod` is Ctrl, Cmd on a Mac. */
export type PageBinding = { key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean; modKey: boolean };

const NAMED: Record<string, string> = { tab: "Tab", escape: "Escape" };

/** Whether the keys of a binding of the page's are one of dummyPlane's. */
export function isTakenFromPage(binding: PageBinding, mac: boolean): boolean {
  const shortcut = shortcutOf({
    key: NAMED[binding.key] ?? binding.key,
    ctrlKey: binding.ctrlKey || (binding.modKey && !mac),
    shiftKey: binding.shiftKey,
    altKey: binding.altKey,
    metaKey: binding.metaKey || (binding.modKey && mac),
    repeat: false,
    isComposing: false,
  });
  return isPageShortcut(shortcut);
}
