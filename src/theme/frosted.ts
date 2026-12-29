/**
 * The background as a docked pane shows it, worked out once as pixels: the picture under its Dim, one blur that stands for
 * the background's own Blur and the panes' Frost, and the pane's tint at the user's Opacity. What index.css and
 * src/theme/glass.ts lay as three layers over each other (a filter on the picture, a filter on the backdrop, a tint), and
 * the browser would draw again under everything that moves.
 *
 * For the Chat view (src/chat/client/ground.ts). Its page is a frame of another origin: one that is see-through cannot blur
 * its own content, so it draws its background itself, from these pixels, as the app does round it. The same pixels, so no
 * seam shows between the two: a backdrop's blur reads only what lies behind its own pane, and ends in another shade at
 * each edge.
 */

/** What the user's sliders and the palette make of it. */
export interface Frosting {
  /** How much of the canvas's colour lies over the picture, 0 to 1. */
  dim: number;
  /** The background's own blur and the panes', in CSS pixels. */
  blur: number;
  frost: number;
  /** The pane's tint, as an alpha. */
  opacity: number;
  /** The canvas's colour and the pane's, each 0 to 255. */
  canvas: readonly number[];
  pane: readonly number[];
}

/** The panes' saturation, with their blur alone (glass.ts, the panes' filter). */
const SATURATION = 1.5;
/** A blurred picture needs no more pixels than this many for each step of its blur: stretched, it reads the same. */
const PIXELS_A_SIGMA = 4;
/** The most pixels worked on: an unblurred picture on a large screen is drawn a little softer than it is. */
const MOST_PIXELS = 4_000_000;

/** The one blur that stands for the two, one after the other. */
export const blurOf = ({ blur, frost }: Pick<Frosting, "blur" | "frost">) => Math.hypot(blur, frost);

/** The box the picture covers: the window and twice its blur on each side, as index.css overscans it (`.dp-ambient::before`). */
export function groundBox(width: number, height: number, blur: number) {
  return { x: -2 * blur, y: -2 * blur, width: width + 4 * blur, height: height + 4 * blur };
}

/** How many pixels stand for a CSS pixel of a box this large. */
export function workScale(box: { width: number; height: number }, sigma: number, dpr: number): number {
  const wanted = sigma > 0 ? Math.min(dpr, PIXELS_A_SIGMA / sigma) : dpr;
  return Math.min(wanted, Math.sqrt(MOST_PIXELS / (box.width * box.height)));
}

/** Where a picture is drawn in a box it covers, centred (`background-size: cover`). */
export function coverIn(picture: { width: number; height: number }, width: number, height: number) {
  const by = Math.max(width / picture.width, height / picture.height);
  return { x: (width - picture.width * by) / 2, y: (height - picture.height * by) / 2, width: picture.width * by, height: picture.height * by };
}

/** The widths of three box blurs that together read as a Gaussian of `sigma` (their variances add up to its own). */
export function boxesFor(sigma: number): [number, number, number] {
  const ideal = Math.sqrt(4 * sigma * sigma + 1);
  const low = Math.floor((ideal - 1) / 2) * 2 + 1;
  const narrow = Math.round((12 * sigma * sigma - 3 * low * low - 12 * low - 9) / (-4 * low - 4));
  return [0, 1, 2].map((pass) => (pass < narrow ? low : low + 2)) as [number, number, number];
}

/** One box blur along lines of `count` values `step` apart; past an end, the end's own value. */
function blurLines(from: Float32Array, to: Float32Array, lines: number, line: number, count: number, step: number, width: number) {
  const half = (width - 1) / 2;
  for (let l = 0; l < lines; l++) {
    const start = l * line;
    const at = (i: number) => from[start + Math.min(count - 1, Math.max(0, i)) * step];
    let sum = 0;
    for (let i = -half; i <= half; i++) sum += at(i);
    for (let i = 0; i < count; i++) {
      to[start + i * step] = sum / width;
      sum += at(i + half + 1) - at(i - half);
    }
  }
}

function blurred(values: Float32Array, width: number, height: number, sigma: number): Float32Array {
  let [from, to] = [values, new Float32Array(values.length)];
  for (const box of boxesFor(sigma)) {
    if (box < 2) continue;
    blurLines(from, to, height, width, width, 1, box);
    blurLines(to, from, width, 1, height, width, box);
  }
  return from;
}

const held = (value: number) => Math.min(255, Math.max(0, value));

/**
 * Frosts a picture's pixels in place (RGBA, `scale` pixels for a CSS one), opaque. In the browser's own order and space
 * (sRGB, as CSS composes it): Dim, blur, the panes' saturation, their tint.
 */
export function frostPixels(pixels: Uint8ClampedArray, width: number, height: number, scale: number, look: Frosting): void {
  const sigma = blurOf(look) * scale;
  const strong = look.frost > 0 ? SATURATION : 1;
  const count = width * height;
  let [r, g, b] = [0, 1, 2].map((channel) => {
    const values = new Float32Array(count);
    const over = look.canvas[channel] * look.dim;
    for (let i = 0; i < count; i++) {
      // A picture may be see-through: the canvas is under it (`.dp-ambient::before`).
      const alpha = pixels[i * 4 + 3] / 255;
      values[i] = (pixels[i * 4 + channel] * alpha + look.canvas[channel] * (1 - alpha)) * (1 - look.dim) + over;
    }
    return sigma > 0 ? blurred(values, width, height, sigma) : values;
  });
  const lay = (value: number, channel: number) => held(value) * (1 - look.opacity) + look.pane[channel] * look.opacity;
  for (let i = 0; i < count; i++) {
    // The filter's own matrix: each channel drawn away from the grey of the same light.
    const grey = 0.213 * r[i] + 0.715 * g[i] + 0.072 * b[i];
    pixels[i * 4] = lay(grey + (r[i] - grey) * strong, 0);
    pixels[i * 4 + 1] = lay(grey + (g[i] - grey) * strong, 1);
    pixels[i * 4 + 2] = lay(grey + (b[i] - grey) * strong, 2);
    pixels[i * 4 + 3] = 255;
  }
}
