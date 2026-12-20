/**
 * xterm's WebGL renderer on a translucent ground (./frost.ts).
 *
 * addon-webgl 0.19 paints the terminal's ground once, as the first rectangle of each frame, in the theme's background
 * with its alpha, then one rectangle per run of cells whose background word is not zero. That word also carries flags:
 * faint text (SGR 2), and the extended attributes of a link (OSC 8) or of a curly or coloured underline. Such a cell on
 * the default background gets a rectangle all the same, in the background colour at alpha 1 (`_updateRectangle`): over
 * an opaque ground it is the ground again and shows nothing; over a translucent one it is an opaque box behind the
 * text (seen on Claude Code's faint hints and its file links).
 *
 * `clearDefaultCellGrounds` patches `_updateRectangle` once, on the renderer's prototype (a context restored makes a
 * new renderer of the same class): a cell on the default background, not inverse, draws its rectangle at alpha 0 while
 * the theme's background is not opaque, the ground's own rectangle having painted it already. Over an opaque ground it
 * changes nothing, so the other palettes draw as before. The members it reads are the addon's private ones, unmangled
 * in its bundle; webglFrost.test.ts checks they are still there.
 */
import type { WebglAddon } from "@xterm/addon-webgl";

/** xterm's attribute bits (@xterm/xterm src/common/buffer/Constants.ts). */
const FG_INVERSE = 0x4000000;
const CM_MASK = 0x3000000;
const CM_DEFAULT = 0;
/** A rectangle's alpha in the renderer's vertex array: x, y, width, height, r, g, b, a. */
const ALPHA = 7;

const PATCHED = Symbol("dummyPlane.clearDefaultCellGrounds");

interface Vertices {
  attributes: Float32Array;
}

type UpdateRectangle = (this: RectangleRenderer, vertices: Vertices, offset: number, fg: number, bg: number, ...rest: number[]) => void;

interface RectangleRenderer {
  _themeService?: { colors: { background: { rgba: number } } };
  _updateRectangle?: UpdateRectangle;
  [PATCHED]?: true;
}

/** The renderer's rectangles (addon-webgl 0.19: WebglAddon._renderer._rectangleRenderer.value); undefined before it opens. */
function rectanglesOf(webgl: WebglAddon): RectangleRenderer | undefined {
  return (webgl as unknown as { _renderer?: { _rectangleRenderer?: { value?: RectangleRenderer } } })._renderer?._rectangleRenderer?.value;
}

/** Patches the renderer `webgl` draws with, once for all; false when its internals are not where 0.19 keeps them. */
export function clearDefaultCellGrounds(webgl: WebglAddon): boolean {
  const renderer = rectanglesOf(webgl);
  const proto = renderer ? (Object.getPrototypeOf(renderer) as RectangleRenderer) : undefined;
  const original = proto?._updateRectangle;
  if (!proto || typeof original !== "function") return false;
  if (proto[PATCHED]) return true;
  proto._updateRectangle = function (vertices, offset, fg, bg, ...rest) {
    original.call(this, vertices, offset, fg, bg, ...rest);
    const opaque = ((this._themeService?.colors.background.rgba ?? 0xff) & 0xff) === 0xff;
    // `attributes` is read after the call: the original may have grown it into a new array.
    if (!opaque && (fg & FG_INVERSE) === 0 && (bg & CM_MASK) === CM_DEFAULT) vertices.attributes[offset + ALPHA] = 0;
  };
  proto[PATCHED] = true;
  return true;
}
