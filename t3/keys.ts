// dummyPlane's shortcuts, pressed with the keyboard in the page: the app never hears them (another origin), so the page
// names the one pressed and keeps it from its own handlers. Only in the app's window: a browser of the person's keeps
// every key. Typing is untouched: none of them is a key that writes, copies, pastes, undoes or sends.
import { heldShortcutOf, shortcutOf } from "../src/commands/shortcuts";
import { isPageShortcut } from "../src/commands/pageShortcuts";

export function forwardShortcuts(win: Window, { framed, tell }: { framed: () => boolean; tell: (shortcut: string) => void }): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (!framed()) return;
    const pressed = shortcutOf(event);
    // A held key is consumed and said once.
    if (!isPageShortcut(pressed ?? heldShortcutOf(event))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (pressed) tell(pressed);
  };
  // On the way down, from the window: before the page's own handlers.
  win.addEventListener("keydown", onKeyDown, true);
  return () => win.removeEventListener("keydown", onKeyDown, true);
}
