/**
 * No gesture zooms the window: only the canvas does. Its zoom is Settings > Themes > "Text size" alone (`@/settings/textSize`).
 *
 * On Windows the WebView's zoom is on (src-tauri/src/lib.rs), because WebView2
 * drops a touchpad pinch unless it is: the pinch comes to the page as a wheel
 * with ctrl, which Excalidraw turns into a canvas zoom. What nobody takes would
 * scale the whole window: a ctrl (or meta) wheel and the keys Ctrl+= / Ctrl+- /
 * Ctrl+0. Here their default goes, for the page's whole life.
 *
 * The wheel is caught last, on the window as it bubbles: terminalWheel and
 * xterm step aside for a wheel already prevented, and a pinch over the active
 * terminal must still reach the canvas. A handler on the way that stops a ctrl
 * wheel must prevent it too. The keys are caught first, in the capture phase,
 * so a field that stops them still cannot zoom the window: nothing reads a
 * key's defaultPrevented, and Excalidraw still zooms the canvas on them.
 */

/** Chromium's zoom keys, by virtual key code (what its accelerators match): = and + (main and keypad), - (both), 0 (both). */
const ZOOM_KEY_CODES = new Set([187, 107, 189, 109, 48, 96]);

type ZoomKey = Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "keyCode">;

/** The key would change the window's zoom. Ctrl+Alt is AltGr typing a character, not a zoom. */
export function isPageZoomKey(event: ZoomKey): boolean {
  return (event.ctrlKey || event.metaKey) && !event.altKey && ZOOM_KEY_CODES.has(event.keyCode);
}

/** Keeps the window's zoom off the page; returns a function that stops. */
export function installPageZoomGuard(win: Window = window): () => void {
  const onWheel = (event: WheelEvent) => {
    if ((event.ctrlKey || event.metaKey) && event.cancelable) event.preventDefault();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (isPageZoomKey(event)) event.preventDefault();
  };
  // Passive is the default for a wheel listener on the window: one could not prevent anything.
  win.addEventListener("wheel", onWheel, { passive: false });
  win.addEventListener("keydown", onKeyDown, true);
  return () => {
    win.removeEventListener("wheel", onWheel);
    win.removeEventListener("keydown", onKeyDown, true);
  };
}
