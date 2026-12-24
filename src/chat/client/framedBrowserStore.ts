/*
 * The built-in browser in the Chat view's client (Windows): T3's right panel keeps its place, width and close button,
 * and in place of T3's browser the page shows an empty slot (the PreviewPanel override, src/t3-overrides). The page says
 * where that slot is, whether it is shown and whether something of T3's lies over it (a menu, a dialog, a tooltip, the
 * command menu, a toast); the app lays its own browser there (`./FramedBrowser.tsx`). What the page says is a wish,
 * checked here like any other: the thread must be the one the frame shows, the rectangle is clipped to the frame, and a
 * flood is cut off (shown nothing for a while). The page reaches none of the browser's commands. Design:
 * docs/design/native-browser.md.
 */
import { createStore } from "zustand";

export interface PanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where the app lays its browser over the frame, in CSS pixels of the frame. */
export interface PanelWish {
  threadId: string;
  rect: PanelRect;
  visible: boolean;
  /** Something of T3's is over the slot: the picture shows, not the live page. */
  covered: boolean;
}

export const framedBrowserStore = createStore<{ wish: PanelWish | null }>()(() => ({ wish: null }));

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/**
 * The page's wish, checked: null when it is not one (the slot is then hidden). `frame` is the frame's size, `onScreen`
 * the thread the frame shows.
 */
export function readPanelWish(raw: unknown, frame: { width: number; height: number }, onScreen: string | undefined): PanelWish | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { threadId, rect, visible, covered } = raw as Record<string, unknown>;
  if (typeof threadId !== "string" || threadId === "" || threadId !== onScreen) return null;
  if (typeof visible !== "boolean" || typeof covered !== "boolean") return null;
  if (typeof rect !== "object" || rect === null) return null;
  const { x, y, width, height } = rect as Record<string, unknown>;
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height) || width < 0 || height < 0) return null;
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  const right = Math.min(frame.width, x + width);
  const bottom = Math.min(frame.height, y + height);
  const clipped = { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  return { threadId, rect: clipped, visible: visible && clipped.width > 0 && clipped.height > 0, covered };
}

/** The most wishes a second: a page that moves its panel sends one a frame at most; past it, nothing shows for a second. */
export const WISHES_A_SECOND = 120;
const QUIET_MS = 1_000;

/** Takes the page's wishes, at most `WISHES_A_SECOND` a second. */
export function createWishGate(now: () => number = () => performance.now()) {
  let windowStart = now();
  let count = 0;
  let quietUntil = -Infinity;
  return (wish: PanelWish | null): PanelWish | null | "flood" => {
    const at = now();
    if (at < quietUntil) return "flood";
    if (at - windowStart >= 1_000) {
      windowStart = at;
      count = 0;
    }
    if (++count > WISHES_A_SECOND) {
      quietUntil = at + QUIET_MS;
      return "flood";
    }
    return wish;
  };
}

const same = (a: PanelWish | null, b: PanelWish | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.threadId === b.threadId &&
    a.visible === b.visible &&
    a.covered === b.covered &&
    a.rect.x === b.rect.x &&
    a.rect.y === b.rect.y &&
    a.rect.width === b.rect.width &&
    a.rect.height === b.rect.height);

/** Sets the store from one message of the page's, through the gate: a flood or a bad wish shows nothing. */
export function takeWish(gate: ReturnType<typeof createWishGate>, raw: unknown, frame: { width: number; height: number }, onScreen: string | undefined): void {
  const passed = gate(readPanelWish(raw, frame, onScreen));
  const wish = passed === "flood" ? null : passed;
  if (!same(framedBrowserStore.getState().wish, wish)) framedBrowserStore.setState({ wish });
}
