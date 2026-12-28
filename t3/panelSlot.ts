// The built-in browser's slot in the page's right panel (Windows, the app's switch on): the PreviewPanel override
// (src/t3-overrides) renders an empty box in place of the page's browser, and this tells the app where it is, whether it is
// shown and whether something of the page's lies over it. The app checks each of these wishes and lays its own browser there
// (src/chat/client/framedBrowserStore.ts). The page never reaches the browser itself.
// The room for the card of a question dummyPlane's guard asks is told the same way (`guard`: src/chat/client/FramedGuard.tsx).

/** What of the page's can lie over the panel: menus, popovers, selects, dialogs and their backdrops, tooltips, the command menu, toasts. */
export const OVER_SLOT = [
  '[data-slot$="-popup"]',
  '[data-slot$="-positioner"]',
  '[data-slot$="-backdrop"]',
  '[data-slot="toast-viewport"] > *',
  '[data-slot="toast-viewport-anchored"] > *',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="tooltip"]',
  '[role="listbox"]',
].join(",");

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const meets = (a: Box, b: DOMRect | Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The most places told: past it, the last stands for the whole slot. */
const MOST_OVER = 8;

/** Where something of the page's is drawn over the slot (not the slot itself, nor what holds it), cut to the slot. */
export function overAt(doc: Document, slot: Element, box: Box): Box[] {
  const all: Box[] = [];
  for (const over of doc.querySelectorAll(OVER_SLOT)) {
    if (over === slot || slot.contains(over) || over.contains(slot)) continue;
    const at = over.getBoundingClientRect();
    if (at.width <= 0 || at.height <= 0 || !meets(box, at)) continue;
    if (all.length === MOST_OVER) return [box];
    const x = Math.max(box.x, at.left);
    const y = Math.max(box.y, at.top);
    all.push({ x, y, width: Math.min(box.x + box.width, at.right) - x, height: Math.min(box.y + box.height, at.bottom) - y });
  }
  return all;
}

export const coveredAt = (doc: Document, slot: Element, box: Box): boolean => overAt(doc, slot, box).length > 0;

export type Tell = (message: Record<string, unknown>) => void;

/** How often the slot is looked at, besides its own resizes and the page's pop-ups coming and going. */
export const LOOK_MS = 100;

/**
 * Tells the app, on each change, where the slot is in the page (CSS pixels of the frame), whether it is shown and
 * whether it is covered. Answers the stop, which tells it hidden.
 */
export function watchSlot(win: Window, slot: HTMLElement, threadId: string, visible: boolean, tell: Tell, what: "browser" | "guard" = "browser"): () => void {
  const doc = win.document;
  let said = "";
  const look = () => {
    const at = slot.getBoundingClientRect();
    const rect = { x: at.left, y: at.top, width: at.width, height: at.height };
    const shown = visible && doc.visibilityState === "visible" && rect.width > 0 && rect.height > 0;
    const over = shown ? overAt(doc, slot, rect) : [];
    const wish = { threadId, rect, visible: shown, covered: over.length > 0, ...(over.length > 0 ? { over } : {}) };
    const text = JSON.stringify(wish);
    if (text === said) return;
    said = text;
    tell({ [what]: wish });
  };
  // Many changes in one frame are looked at once, at its end.
  let queued = 0;
  const soon = () => {
    if (queued === 0) queued = win.requestAnimationFrame(() => {
      queued = 0;
      look();
    });
  };
  const resizing = new (win as unknown as { ResizeObserver: typeof ResizeObserver }).ResizeObserver(soon);
  resizing.observe(slot);
  const popups = new (win as unknown as { MutationObserver: typeof MutationObserver }).MutationObserver(soon);
  popups.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-open", "data-closed", "data-state", "hidden", "style"] });
  const timer = win.setInterval(look, LOOK_MS);
  win.addEventListener("resize", look);
  doc.addEventListener("visibilitychange", look);
  look();
  return () => {
    if (queued !== 0) win.cancelAnimationFrame(queued);
    resizing.disconnect();
    popups.disconnect();
    win.clearInterval(timer);
    win.removeEventListener("resize", look);
    doc.removeEventListener("visibilitychange", look);
    tell({ [what]: { threadId, rect: { x: 0, y: 0, width: 0, height: 0 }, visible: false, covered: false } });
  };
}
