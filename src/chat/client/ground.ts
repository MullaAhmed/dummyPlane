/**
 * The background behind the Chat view, when the user has one (a built-in picture or their own; plain, nothing here runs).
 * The page is a frame of another origin: see-through, it could not blur its own words under its menus and its field, so it
 * draws the background itself (`t3/ground.ts`). The app works it out once, as the panes show it (`@/theme/frosted.ts`), and
 * the same pixels stand in two places: in the page, lined up with the window, and in the app under the bar, the rail, the
 * side panel and the terminals' dock round it (`./ChatGround.tsx`). So the frame reads as one, no seam shows, and nothing
 * is blurred again as the page scrolls.
 *
 * Sent on the page's hello, and when it changes: the picture's pixels as bytes (the background, the palette, the sliders, the
 * window's size), or their place alone (a panel or a band beside the page). A paired browser is never sent any.
 */
import { createStore } from "zustand";
import { groundStore, shownGround } from "@/app/ground";
import { currentPalette, themeStore } from "@/app/theme";
import { coverIn, frostPixels, groundBox, workScale, blurOf, type Frosting } from "@/theme/frosted";
import { clampOpacity, dimFor, GLASS_SCHEMES } from "@/theme/glass";

/** The background as drawn: its pixels, and the box they fill, in the window's own coordinates. */
export interface ChatGround {
  box: { x: number; y: number; width: number; height: number };
  width: number;
  height: number;
  pixels: Uint8ClampedArray<ArrayBuffer>;
}

export const chatGroundStore = createStore<{ ground: ChatGround | null }>()(() => ({ ground: null }));

/** Whether the background is a picture: plain, the Chat view is as it always was. */
export const hasPicture = () => shownGround() !== "plain";

function frosting(): Frosting {
  const palette = currentPalette();
  const { settings } = groundStore.getState();
  const { canvas, pane } = GLASS_SCHEMES[palette];
  return {
    dim: dimFor(palette, settings.dim),
    blur: settings.blur,
    frost: settings.frost,
    opacity: clampOpacity(settings.opacity),
    canvas: [1, 3, 5].map((at) => parseInt(canvas.slice(at, at + 2), 16)),
    pane,
  };
}

/** A built-in picture of CSS gradients (tokens.css): drawn by the browser itself, through an image of one box they fill. */
const drawnBy = (css: string, width: number, height: number) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;background:${css.replace(/\s+/g, " ").replace(/[<>&"]/g, "")}"></div></foreignObject></svg>`)}`;

/** The file a picture's CSS names, when it is one of the app's own (tokens.css): an image inside an image loads nothing, so it is read by its address. */
export const fileIn = (css: string) => /^url\(\s*(["']?)(.+)\1\s*\)$/.exec(css.trim())?.[2] ?? null;

const pictures = new Map<string, Promise<HTMLImageElement>>();
/** The last pictures read, kept: a slider's drag asks for the same one at each step. */
function pictureAt(url: string): Promise<HTMLImageElement> {
  const known = pictures.get(url);
  if (known) return known;
  const image = new Image();
  image.src = url;
  const read = image.decode().then(() => image);
  pictures.clear();
  pictures.set(url, read);
  read.catch(() => pictures.delete(url));
  return read;
}

/** The background for a window this large; null when it is plain, or its picture is not read yet. */
async function drawGround(width: number, height: number, dpr: number): Promise<ChatGround | null> {
  const id = shownGround();
  if (id === "plain") return null;
  const look = frosting();
  const box = groundBox(width, height, look.blur);
  const own = groundStore.getState().imageUrl;
  if (id === "image" && !own) return null;
  const css = getComputedStyle(document.documentElement).getPropertyValue("--dp-ground-image");
  const picture = await pictureAt(id === "image" ? own! : (fileIn(css) ?? drawnBy(css, box.width, box.height)));
  const scale = workScale(box, blurOf(look), dpr);
  const canvas = new OffscreenCanvas(Math.ceil(box.width * scale), Math.ceil(box.height * scale));
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  const at = coverIn({ width: picture.naturalWidth, height: picture.naturalHeight }, canvas.width, canvas.height);
  context.drawImage(picture, at.x, at.y, at.width, at.height);
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  frostPixels(image.data, canvas.width, canvas.height, scale, look);
  return { box, width: canvas.width, height: canvas.height, pixels: image.data as Uint8ClampedArray<ArrayBuffer> };
}

/** What a page in `frame` is sent: the pixels, unless it has them, and where they stand in it. */
export function groundMessage(ground: ChatGround | null, frameAt: () => { left: number; top: number }, known: boolean) {
  if (!ground) return { dp: "ground", at: null } as const;
  const { box, width, height, pixels } = ground;
  const frame = frameAt();
  const at = { x: box.x - frame.left, y: box.y - frame.top, width: box.width, height: box.height };
  return known ? ({ dp: "ground", at } as const) : ({ dp: "ground", at, picture: { width, height, pixels: pixels.buffer } } as const);
}

/**
 * Keeps the background drawn for the page in `iframe`, and tells it. `ready`: the page is there and wants it; it resolves
 * once it was sent, so that the page is never shown on another ground first.
 */
export function groundFor(iframe: HTMLIFrameElement, tell: (message: object) => void, draw: typeof drawGround = drawGround) {
  let live = true;
  let there = false;
  /** The background the page has, and where it was told it stands. */
  let sent: { ground: ChatGround | null; at: string } | null = null;
  let asked = 0;
  let drawing: Promise<void> = Promise.resolve();

  const say = () => {
    if (!there || !live) return;
    const { ground } = chatGroundStore.getState();
    const message = groundMessage(ground, () => iframe.getBoundingClientRect(), sent !== null && sent.ground === ground);
    const at = JSON.stringify(message.at);
    if (sent && sent.ground === ground && sent.at === at) return;
    sent = { ground, at };
    tell(message);
  };

  const again = () => {
    const mine = ++asked;
    drawing = draw(window.innerWidth, window.innerHeight, window.devicePixelRatio)
      .catch((error: unknown) => {
        console.warn(`the Chat view's background could not be drawn: ${String(error)}`);
        return null;
      })
      .then((ground) => {
        // One asked for meanwhile answers for this one.
        if (!live || mine !== asked) return;
        if (ground !== chatGroundStore.getState().ground) chatGroundStore.setState({ ground });
        say();
      });
  };

  let queued = 0;
  const soon = () => {
    if (!queued) queued = requestAnimationFrame(() => ((queued = 0), live && again()));
  };
  const onResize = () => hasPicture() && soon();
  window.addEventListener("resize", onResize);
  const off = [groundStore.subscribe(soon), themeStore.subscribe(soon)];
  // A panel, the dock or a band beside the page moves its frame or takes from it.
  const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(say);
  watch?.observe(iframe);
  again();
  return {
    async ready() {
      there = true;
      sent = null;
      // Those asked for while it is drawn too: a slider still moving.
      for (let waited: Promise<void> | null = null; waited !== drawing; ) await (waited = drawing);
      say();
    },
    stop() {
      live = false;
      cancelAnimationFrame(queued);
      window.removeEventListener("resize", onResize);
      for (const end of off) end();
      watch?.disconnect();
      chatGroundStore.setState({ ground: null });
    },
  };
}
