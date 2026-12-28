/*
 * The built-in browser in the Chat view's client (Windows): the page's right panel keeps its place, width and close button,
 * and in place of the page's browser the page shows an empty slot (the PreviewPanel override, src/t3-overrides). The page says
 * where that slot is, whether it is shown and whether something of the page's lies over it (a menu, a dialog, a tooltip, the
 * command menu, a toast); the app lays its own browser there (`./FramedBrowser.tsx`). What the page says is a wish,
 * checked here like any other: the thread must be the one the frame shows, the rectangle is clipped to the frame, and a
 * flood is cut off (the place stays for a second, then its last wish). The page reaches none of the browser's commands. Design:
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
  /** Something of the page's is over the slot: the picture shows, not the live page. */
  covered: boolean;
  /** Where, in CSS pixels of the frame: the app's bars and picture leave these places to the page. */
  over?: PanelRect[];
}

export const framedBrowserStore = createStore<{ wish: PanelWish | null }>()(() => ({ wish: null }));

/** The page's room for the card of a question dummyPlane's guard asks (`./FramedGuard.tsx`): a wish as the browser's is, and no more. */
export const framedGuardStore = createStore<{ wish: PanelWish | null }>()(() => ({ wish: null }));

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

const MOST_OVER = 8;

/** The places the page says it draws over the slot: those that are places, a few at most. */
function readOver(raw: unknown): PanelRect[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MOST_OVER).flatMap((one: unknown) => {
    const { x, y, width, height } = (typeof one === "object" && one !== null ? one : {}) as Record<string, unknown>;
    return finite(x) && finite(y) && finite(width) && finite(height) && width > 0 && height > 0 ? [{ x, y, width, height }] : [];
  });
}

/** The overlay's clip: all of it but where the page draws over it, so that a menu there is seen and pressed. */
export function clipOf({ rect, over }: Pick<PanelWish, "rect" | "over">): string | undefined {
  if (!over || over.length === 0) return undefined;
  const { width, height } = rect;
  const holes = over.map((at) => {
    const left = Math.max(0, at.x - rect.x);
    const top = Math.max(0, at.y - rect.y);
    const right = Math.min(width, at.x - rect.x + at.width);
    const bottom = Math.min(height, at.y - rect.y + at.height);
    return right > left && bottom > top ? [left, top, right, bottom] : null;
  });
  // Cells between the holes' edges, each kept or left out whole: holes that lie over one another stay holes.
  const xs = [...new Set([0, width, ...holes.flatMap((h) => (h ? [h[0], h[2]] : []))])].sort((a, b) => a - b);
  const ys = [...new Set([0, height, ...holes.flatMap((h) => (h ? [h[1], h[3]] : []))])].sort((a, b) => a - b);
  let path = "";
  for (let j = 0; j + 1 < ys.length; j++)
    for (let i = 0; i + 1 < xs.length; i++)
      if (!holes.some((h) => h && h[0] <= xs[i] && h[2] >= xs[i + 1] && h[1] <= ys[j] && h[3] >= ys[j + 1])) path += `M${xs[i]} ${ys[j]}H${xs[i + 1]}V${ys[j + 1]}H${xs[i]}Z`;
  return path === "" ? "inset(50%)" : `path("${path}")`;
}

/**
 * The page's wish, checked: null when it is not one (the slot is then hidden). `frame` is the frame's size, `onScreen`
 * the thread the frame shows.
 */
export function readPanelWish(raw: unknown, frame: { width: number; height: number }, onScreen: string | undefined): PanelWish | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { threadId, rect, visible, covered, over: rawOver } = raw as Record<string, unknown>;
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
  const over = covered ? readOver(rawOver) : [];
  return { threadId, rect: clipped, visible: visible && clipped.width > 0 && clipped.height > 0, covered, ...(over.length > 0 ? { over } : {}) };
}

/** The most wishes a second: a page that moves its panel sends one a frame at most; past it, the place stays as it is for a second. */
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
    clipOf(a) === clipOf(b) &&
    a.rect.x === b.rect.x &&
    a.rect.y === b.rect.y &&
    a.rect.width === b.rect.width &&
    a.rect.height === b.rect.height);

/**
 * Sets `store` from the page's messages, through a gate of its own: a bad wish shows nothing, and in a flood the place
 * stays where it was. The page says a place once, so the last wish of a flood is kept and taken when the quiet is over,
 * read again as things are then.
 * `look` gives the frame's size and the thread it shows.
 */
export function createWishTaker(look: () => { frame: { width: number; height: number }; onScreen: string | undefined }, store = framedBrowserStore) {
  const show = (wish: PanelWish | null) => {
    if (!same(store.getState().wish, wish)) store.setState({ wish });
  };
  const gate = createWishGate();
  let last: unknown;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  const read = (raw: unknown) => {
    const { frame, onScreen } = look();
    return readPanelWish(raw, frame, onScreen);
  };
  const stop = () => {
    clearTimeout(quiet);
    quiet = undefined;
    last = undefined;
  };
  return {
    take(raw: unknown) {
      const passed = gate(read(raw));
      if (passed !== "flood") {
        stop();
        show(passed);
        return;
      }
      last = raw;
      // The last place taken stays meanwhile, so that a fast resize does not blink. A page that hides it is heard at once.
      const wish = read(raw);
      if (!wish?.visible) show(wish);
      quiet ??= setTimeout(() => {
        const wish = read(last);
        stop();
        show(wish);
      }, QUIET_MS);
    },
    stop,
  };
}
