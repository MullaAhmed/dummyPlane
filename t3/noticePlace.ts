// Inside the Chat view's client (bundled with t3/bridge.ts). Where the page's notices stand: at the bottom right, and
// never on the message field, which is there too in a chat, as high as what is written in it. It is measured while a
// notice stands, and the notices stand over it; ./framed.css reads the place (`--dp-notice-foot`, `--dp-notice-right`).
// In the app's window the app's own notices hang from the top on the same side, and the page cannot see them: the app says
// how far down they reach (src/chat/client/toasts.ts). Short of room between the two, the page's stand beside them.

/** From the page's foot and its right edge, with nothing in the way; a notice's width; the room round one. */
const FOOT = 72;
const RIGHT = 24;
const WIDTH = 336;
const GAP = 12;
/** The page's own header: a notice stands under it. */
const HEADER = 52;
/** The row of the field with Send, where that button is not found. */
const SEND_ROW = 56;

export interface Room {
  page: { width: number; height: number };
  /** The message field, all of it; null on a page without one. */
  field: { top: number; bottom: number } | null;
  /** The top of its row with Send. */
  send: number | null;
  /** How high the notices stand together. */
  notices: number;
  /** How far down the app's own reach, from the page's top. */
  reach: number;
}

export function noticePlace({ page, field, send, notices, reach }: Room): { foot: number; right: number } {
  const rest = { foot: FOOT, right: RIGHT };
  // A new chat's field stands in the middle of the page, with room under it.
  if (!field || page.height - FOOT - notices >= field.bottom + GAP) return rest;
  const over = { foot: page.height - field.top + GAP, right: RIGHT };
  const top = field.top - GAP - notices;
  if (top >= Math.max(HEADER, reach && reach + GAP)) return over;
  const beside = RIGHT + WIDTH + GAP;
  if (top >= HEADER && beside + WIDTH + RIGHT <= page.width) return { ...over, right: beside };
  // A field as high as the page leaves no room over it: over its words then, never over Send.
  return { foot: page.height - (send ?? field.bottom - SEND_ROW) + GAP, right: RIGHT };
}

const LOOK_EVERY_MS = 200;
const SHELL = '[data-slot="composer-shell"]';

/** Places the notices in `box` (the page's toast viewport) for as long as one stands. `reachOf`: how far down the app's reach. Answers the stop. */
export function watchNotices(box: HTMLElement, reachOf: () => number): () => void {
  const doc = box.ownerDocument;
  const win = doc.defaultView!;
  let timer: number | undefined;
  let seen: Element | null = null;
  const sizes = new win.ResizeObserver(() => place());
  const place = () => {
    const shell = doc.querySelector(SHELL);
    if (shell !== seen) {
      sizes.disconnect();
      if (shell) sizes.observe(shell);
      seen = shell;
    }
    const at = shell?.getBoundingClientRect();
    const send = Array.from(shell?.querySelectorAll('button.rounded-full:is(.bg-message-action, [type="submit"])') ?? []).at(-1)?.getBoundingClientRect();
    const heights = Array.from(box.children, (one) => (one as HTMLElement).offsetHeight);
    const { foot, right } = noticePlace({
      page: { width: win.innerWidth, height: win.innerHeight },
      field: at && at.height > 0 ? at : null,
      send: send && send.height > 0 ? send.top : null,
      // They lie on one another, the next a little out under the first.
      notices: Math.max(0, ...heights) + GAP * Math.max(0, heights.length - 1),
      reach: reachOf(),
    });
    box.style.setProperty("--dp-notice-foot", `${Math.round(foot)}px`);
    box.style.setProperty("--dp-notice-right", `${right}px`);
  };
  const look = () => {
    const stands = box.childElementCount > 0;
    if (stands) place();
    if (stands === (timer !== undefined)) return;
    win.clearInterval(timer);
    // Another chat opened, the app's own notices, the window's size: looked at, so that no news of them is needed.
    timer = stands ? win.setInterval(place, LOOK_EVERY_MS) : undefined;
    if (!stands) {
      sizes.disconnect();
      seen = null;
    }
  };
  const news = new win.MutationObserver(look);
  news.observe(box, { childList: true });
  look();
  return () => {
    news.disconnect();
    sizes.disconnect();
    win.clearInterval(timer);
  };
}
