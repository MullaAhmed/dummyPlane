/*
 * When a native tab is live and how it swaps with its picture (docs/design/native-browser.md, "Canvas rules").
 *
 * A native view is a window of its own: it stands over the page's DOM, so nothing of the app can be drawn over it. Where
 * something must be (a menu, a pan, a zoom, a toast), the node shows the view's last picture instead and the view is
 * hidden or parked. Pure of React: the view component feeds it what it measures and gives it the screen's side as `env`.
 */
import type { DeviceRect, ViewMode } from "@/ipc/nativeBrowser";

/** The host has painted a picture once this long has passed in frames: a time, not a frame count (a screen may run at 240 Hz). */
export const PAINT_MS = 50;
/** The frames a live view is given to show its first picture before the picture under it is taken away. */
export const SHOW_FRAMES = 2;

interface BoxLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A rect in CSS px as whole device pixels: x, y, width and height each rounded, so a node on half a pixel is placed on the spot the picture is drawn at. */
export function snapRect(box: BoxLike, ratio: number): DeviceRect {
  return { x: Math.round(box.left * ratio), y: Math.round(box.top * ratio), w: Math.round(box.width * ratio), h: Math.round(box.height * ratio) };
}

export const sameRect = (a: DeviceRect | null, b: DeviceRect | null): boolean => a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);

/** Where the picture's canvas goes in its box, in CSS px: at the snapped device rect, which can lie up to half a device pixel from the box. */
export function pictureBox(box: BoxLike, snapped: DeviceRect, ratio: number): { left: number; top: number; width: number; height: number } {
  return { left: (snapped.x - box.left * ratio) / ratio, top: (snapped.y - box.top * ratio) / ratio, width: snapped.w / ratio, height: snapped.h / ratio };
}

export interface LiveInputs {
  /** In the full Chat view, not in a node on the canvas. */
  chatView: boolean;
  /** The tab is on screen (its pane or node in sight, the window shown). */
  visible: boolean;
  /** The person clicked into it, and has not clicked elsewhere since. */
  clicked: boolean;
  /** The canvas zoom. */
  zoom: number;
  /** Something is drawn over its rect: a menu, a popover, a dialog, a toast, chrome. */
  covered: boolean;
  /** The canvas is being panned, zoomed or dragged. */
  moving: boolean;
  /** Its whole rect is in the window: a part outside cannot be placed without the page changing size. */
  inside: boolean;
}

export const ZOOM_EPS = 1e-6;

/**
 * Whether the tab is live (the native view shows) or its picture does. In the Chat view the shown tab is live; on the
 * canvas only when the person clicked into it, the zoom is exactly 100 %, and nothing moves or is drawn over it.
 */
export function wantsLive(i: LiveInputs): boolean {
  if (!i.visible || i.covered || !i.inside) return false;
  if (i.chatView) return true;
  return i.clicked && Math.abs(i.zoom - 1) < ZOOM_EPS && !i.moving;
}

/** What lies under a node and is no cover: Excalidraw's own canvases, and the node's own box. */
const UNDERLAY = ".excalidraw__canvas, canvas.excalidraw__canvas";

/** Shapes drawn over the page by the app's pop-ups: a menu, a dialog, a popover, a list, a toast. */
export const OVERLAY_SELECTOR = "[role=menu],[role=dialog],[role=alertdialog],[role=listbox],[data-radix-popper-content-wrapper],[data-sonner-toast]";

const intersects = (a: BoxLike, b: BoxLike) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

/**
 * Whether anything is drawn over `area`: something other than it at some of its points (a 3 × 3 sample, in the window),
 * or a pop-up of the app over its rect.
 */
export function coveredBy(area: Element, doc: Document = document, win: { innerWidth: number; innerHeight: number } = window): boolean {
  const box = area.getBoundingClientRect();
  if (box.width < 8 || box.height < 8) return false;
  const xs = [box.left + 3, box.left + box.width / 2, box.right - 3];
  const ys = [box.top + 3, box.top + box.height / 2, box.bottom - 3];
  for (const y of ys) {
    for (const x of xs) {
      if (x < 0 || y < 0 || x >= win.innerWidth || y >= win.innerHeight) continue;
      const hit = doc.elementFromPoint(x, y);
      if (!hit || area.contains(hit) || hit.matches(UNDERLAY)) continue;
      // An ancestor of the page's box (the node's frame, a pane) holds it: it is not drawn over it.
      if (hit.contains(area)) continue;
      return true;
    }
  }
  for (const overlay of doc.querySelectorAll(OVERLAY_SELECTOR)) {
    const there = overlay.getBoundingClientRect();
    if (there.width > 0 && there.height > 0 && intersects(box, there)) return true;
  }
  return false;
}

/**
 * Whether a rect lies wholly in the window. The window's size is told in whole CSS px, while at 125, 150 or 175 % it is
 * seldom whole (3840 device px at 175 % are 2194.29, told as 2194): a pane that ends at the window's edge is up to 1 px past it.
 */
export const insideWindow = (box: BoxLike, win: { innerWidth: number; innerHeight: number } = window): boolean =>
  box.width > 0 && box.height > 0 && box.left > -1 && box.top > -1 && box.left + box.width < win.innerWidth + 1 && box.top + box.height < win.innerHeight + 1;

/** What the swap does to the screen and the app: given by the view component, or by a test. */
export interface SwapEnv {
  place: (tabId: string, mode: ViewMode, rect?: DeviceRect) => Promise<void>;
  picture: (tabId: string) => Promise<ImageData>;
  focus: (tabId: string) => Promise<void>;
  /** Draws a picture on the canvas under the view. */
  draw: (image: ImageData) => void;
  /** Shows or hides that canvas. */
  showPicture: (on: boolean) => void;
  now: () => number;
  /** Resolves at the next animation frame. */
  frame: () => Promise<void>;
  onError: (what: string, error: unknown) => void;
}

export interface Want {
  /** The native view shows, at `rect`. */
  live: boolean;
  rect: DeviceRect;
  /** Where the view waits while its picture shows: parked (an agent drives it, or it loads) or hidden. */
  rest: "parked" | "hidden";
  /** Give the page the keyboard once it is live: the person clicked into it. Counted: a new number asks again. */
  focus?: number;
}

/** What is true of a tab's view whoever drives it: two views of one tab (a pane and a node) share it. */
interface Shared {
  owner: object | null;
  mode: ViewMode | null;
  rect: DeviceRect | null;
}
const views = new Map<string, Shared>();
const sharedOf = (tabId: string, mode: ViewMode | null): Shared => {
  let one = views.get(tabId);
  if (!one) views.set(tabId, (one = { owner: null, mode, rect: null }));
  return one;
};

/** For tests. */
export const forgetViews = () => views.clear();

export interface Swap {
  want: (want: Want) => void;
  /** Takes a fresh picture of a view that is parked and shown as its picture. */
  refresh: () => void;
  /** The view is not this one's any more: it waits at `rest`. */
  dispose: (rest: "parked" | "hidden") => void;
}

/**
 * One tab's swap. It drives toward the latest `want`, one step at a time:
 * - live to waiting: take the picture, draw it, wait until the host has painted it (PAINT_MS of frames), then place the
 *   view hidden or parked;
 * - waiting to live: place the view live, wait SHOW_FRAMES frames, then hide the picture;
 * - live to live at another rect (a resize): place again; the picture stays hidden.
 * Windows gives no picture of a view it has not composed yet (just shown, or its page just changed). The view leaves the
 * screen all the same, parked, with the last picture it had, and each later look tries again until there is one.
 * A view another one of the same tab drives is left alone until it wants to be live itself.
 */
export function createSwap(tabId: string, tabMode: ViewMode, env: SwapEnv): Swap {
  const self = {};
  const shared = sharedOf(tabId, tabMode);
  let wanted: Want | null = null;
  let running = false;
  let again = false;
  let disposed = false;
  /** The canvas holds the picture of the view as it was when it left the screen. */
  let drawn = false;
  /** The canvas holds a picture, be it an older one. */
  let pictured = false;
  /** Pictures refused in a row: the first is told, not each look's. */
  let refused = 0;
  let pictureOn = false;
  let focused = 0;

  const showPicture = (on: boolean) => {
    if (on === pictureOn) return;
    pictureOn = on;
    env.showPicture(on);
  };
  const waitPainted = async () => {
    const start = env.now();
    do {
      await env.frame();
    } while (env.now() - start < PAINT_MS);
  };

  /** Takes the view's picture and draws it; false when there is none to be had now. */
  const takePicture = async (): Promise<boolean> => {
    try {
      env.draw(await env.picture(tabId));
    } catch (error) {
      drawn = false;
      refused += 1;
      if (refused === 1) env.onError("the browser's view has no picture yet", error);
      return false;
    }
    refused = 0;
    drawn = true;
    pictured = true;
    return true;
  };
  const park = async () => {
    await env.place(tabId, "parked");
    shared.mode = "parked";
    shared.rect = null;
  };

  /** One step toward `want`; true when the view's place changed. */
  const step = async (want: Want, refresh: boolean): Promise<boolean> => {
    if (want.live) {
      shared.owner = self;
      let changed = false;
      if (shared.mode !== "live" || !sameRect(shared.rect, want.rect)) {
        await env.place(tabId, "live", want.rect);
        shared.mode = "live";
        shared.rect = want.rect;
        changed = true;
      }
      if (pictureOn) {
        for (let frames = 0; frames < SHOW_FRAMES; frames += 1) await env.frame();
        showPicture(false);
      }
      if (want.focus && want.focus !== focused) {
        focused = want.focus;
        await env.focus(tabId);
      }
      return changed;
    }
    // Another view of this tab holds it: this one waits to be live itself.
    if (shared.owner && shared.owner !== self) return false;
    if (shared.mode === "live") {
      // Picture first, then the host's frames, then the view goes: the person never sees the node empty.
      const taken = await takePicture();
      if (pictured) showPicture(true);
      if (!taken) {
        await park();
        return false;
      }
      await waitPainted();
    } else if (!drawn || refresh) {
      // A hidden view cannot be pictured: it is parked (rendering) for the picture, and goes back after.
      if (shared.mode === "hidden") {
        await park();
        await waitPainted();
      }
      const taken = await takePicture();
      if (pictured) showPicture(true);
      // It stays parked, rendering out of sight, until it has one.
      if (!taken) return false;
    } else if (!pictureOn) showPicture(true);
    if (shared.mode !== want.rest) {
      await env.place(tabId, want.rest);
      shared.mode = want.rest;
      shared.rect = null;
      return true;
    }
    return false;
  };

  let refreshAsked = false;
  const run = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        const want = wanted;
        if (!want || disposed) break;
        const refresh = refreshAsked;
        refreshAsked = false;
        if (await step(want, refresh)) again = true;
      } while (again);
    } catch (error) {
      env.onError("the browser's view was not moved", error);
    } finally {
      running = false;
    }
  };

  return {
    want: (want) => {
      wanted = want;
      void run();
    },
    refresh: () => {
      refreshAsked = true;
      void run();
    },
    dispose: (rest) => {
      disposed = true;
      wanted = null;
      // The view of the one that drives it, or of a tab no view claimed: another's is left as it is.
      if (shared.owner === self || shared.owner === null) {
        shared.owner = null;
        if (shared.mode !== rest) {
          shared.mode = rest;
          shared.rect = null;
          void env.place(tabId, rest).catch((error: unknown) => env.onError("the browser's view was not put away", error));
        }
      }
    },
  };
}
