// Windows' own menu (Back, Refresh, Save as, Print) opens on a right click only where it is of use: a text field,
// selected text, a link; and in a terminal and the code editor, which keep their right click. Nowhere else in the
// window. One rule for the app's window, the corner widget and the Chat view's page (t3/bridge.ts), so no app import
// here. A browser of the person's keeps its own menu: neither installs it there.

/** A text field: what is typed in. A box to tick, a slider or a button drawn as an input is none. */
const TEXT_FIELD = [
  `input${["checkbox", "radio", "range", "button", "submit", "reset", "color", "file", "image"].map((type) => `:not([type="${type}"])`).join("")}`,
  "textarea",
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[contenteditable="plaintext-only"]',
].join(", ");

/** A terminal and the code editor, gutter and margins included. */
const OWN_RIGHT_CLICK = ".xterm, .cm-editor";

/**
 * The press is on the selected text, not merely while some text is selected elsewhere. A key (Menu, Shift+F10) has no
 * place: what is selected in the element it was pressed on.
 */
function onSelection(target: Element, event: MouseEvent): boolean {
  const selection = target.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || !selection.toString().trim()) return false;
  const ranges = Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i));
  if (event.button !== 2) return ranges.some((range) => range.intersectsNode(target));
  const { clientX: x, clientY: y } = event;
  // A line's rectangle is as tall as its letters, the tint drawn on it as its line: a press between two lines is on it too.
  const line = Number.parseFloat(target.ownerDocument.defaultView?.getComputedStyle(target).lineHeight ?? "") || 0;
  return ranges.some((range) =>
    [...range.getClientRects()].some((rect) => {
      const spare = Math.max(0, (line - (rect.bottom - rect.top)) / 2);
      return x >= rect.left && x <= rect.right && y >= rect.top - spare && y <= rect.bottom + spare;
    }),
  );
}

/** Whether Windows' menu stays for this right click. */
export function keepsNativeMenu(event: MouseEvent): boolean {
  const node = event.target as Node | null;
  const target = node instanceof Element ? node : (node?.parentElement ?? null);
  if (!target) return false;
  return target.closest(`${TEXT_FIELD}, ${OWN_RIGHT_CLICK}, a[href]`) !== null || onSelection(target, event);
}

/**
 * Takes Windows' menu off every other right click of `win`; returns what stops it. Last on the way, as the event
 * bubbles: the app's own menus and the canvas ring have answered by then, and some stand aside for a right click
 * already prevented.
 */
export function installNativeMenuRule(win: Window): () => void {
  const onContextMenu = (event: MouseEvent) => {
    if (!event.defaultPrevented && !keepsNativeMenu(event)) event.preventDefault();
  };
  win.addEventListener("contextmenu", onContextMenu);
  return () => win.removeEventListener("contextmenu", onContextMenu);
}
