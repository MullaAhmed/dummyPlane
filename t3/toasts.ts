// The page's notices and the app's own stand in the same corner, and neither sees the other: the app says how high its own
// reach (src/chat/client/toasts.ts), and the page's stand above them. In the app's window alone.

/** Holds how much higher the page's notices stand for the app's own (`--dp-toasts`, ./framed.css). */
export function takeToasts(root: HTMLElement, room: unknown) {
  if (typeof room !== "number" || !Number.isFinite(room) || room < 0) return;
  if (room === 0) root.style.removeProperty("--dp-toasts");
  else root.style.setProperty("--dp-toasts", `${Math.round(room)}px`);
}
