import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import type { WebglAddon } from "@xterm/addon-webgl";
import { clearDefaultCellGrounds } from "./webglFrost";

/** xterm's bits (@xterm/xterm src/common/buffer/Constants.ts). */
const INVERSE = 0x4000000;
const CM_P16 = 0x1000000;
const CM_RGB = 0x3000000;
const DIM = 0x8000000;
const HAS_EXTENDED = 0x10000000;

/** A stand-in for addon-webgl 0.19's RectangleRenderer: `_updateRectangle` writes a rectangle at alpha 1, as the real one does. */
function rendererClass() {
  return class RectangleRenderer {
    constructor(public _themeService: { colors: { background: { rgba: number } } }) {}
    _updateRectangle(vertices: { attributes: Float32Array }, offset: number, _fg: number, _bg: number, _x1: number, _x2: number, _y: number) {
      // The real one grows the array when it is short, into a new one.
      if (vertices.attributes.length < offset + 8) {
        const grown = new Float32Array(offset + 64);
        grown.set(vertices.attributes);
        vertices.attributes = grown;
      }
      vertices.attributes.set([0, 0, 1, 1, 0.04, 0.04, 0.05, 1], offset);
    }
  };
}

/** An addon whose renderer is one of `Renderer`, at the background's `rgba`. */
function addon(Renderer: ReturnType<typeof rendererClass>, rgba: number) {
  const renderer = new Renderer({ colors: { background: { rgba } } });
  return { addon: { _renderer: { _rectangleRenderer: { value: renderer } } } as unknown as WebglAddon, renderer };
}

/** The alpha `_updateRectangle` leaves for a cell of `fg`/`bg`. */
function alphaFor(renderer: InstanceType<ReturnType<typeof rendererClass>>, fg: number, bg: number): number {
  const vertices = { attributes: new Float32Array(8) };
  renderer._updateRectangle(vertices, 8, fg, bg, 0, 4, 0);
  return vertices.attributes[15];
}

const OPAQUE = 0x0b0b0eff;
const CLEAR = 0x0b0b0e00;

describe("a frosted terminal's faint text and links stand on no opaque box (WebGL)", () => {
  it("draws a cell of the default background at alpha 0 while the ground is translucent: faint, a link, an underline", () => {
    const Renderer = rendererClass();
    const { addon: webgl, renderer } = addon(Renderer, CLEAR);
    expect(clearDefaultCellGrounds(webgl)).toBe(true);
    for (const bg of [DIM, HAS_EXTENDED, DIM | HAS_EXTENDED]) expect(alphaFor(renderer, 0, bg), bg.toString(16)).toBe(0);
  });

  it("keeps every cell that has a colour of its own: an ANSI or RGB background, inverse text", () => {
    const Renderer = rendererClass();
    const { addon: webgl, renderer } = addon(Renderer, CLEAR);
    clearDefaultCellGrounds(webgl);
    expect(alphaFor(renderer, 0, CM_P16 | 1)).toBe(1);
    expect(alphaFor(renderer, 0, CM_RGB | 0x282828)).toBe(1);
    expect(alphaFor(renderer, INVERSE, DIM)).toBe(1);
    expect(alphaFor(renderer, INVERSE | CM_P16 | 2, 0)).toBe(1);
  });

  it("changes nothing on an opaque ground: the other palettes draw as before", () => {
    const Renderer = rendererClass();
    const { addon: webgl, renderer } = addon(Renderer, OPAQUE);
    clearDefaultCellGrounds(webgl);
    expect(alphaFor(renderer, 0, DIM)).toBe(1);
    expect(alphaFor(renderer, 0, HAS_EXTENDED)).toBe(1);
  });

  it("patches the class once, so a renderer made later (a context restored) has it too, and twice is once", () => {
    const Renderer = rendererClass();
    const first = addon(Renderer, CLEAR);
    clearDefaultCellGrounds(first.addon);
    const patched = Renderer.prototype._updateRectangle;
    expect(clearDefaultCellGrounds(addon(Renderer, CLEAR).addon)).toBe(true);
    expect(Renderer.prototype._updateRectangle).toBe(patched);
    expect(alphaFor(new Renderer({ colors: { background: { rgba: CLEAR } } }), 0, DIM)).toBe(0);
  });

  it("writes into the array the original left, when it had to grow it", () => {
    const Renderer = rendererClass();
    const { addon: webgl, renderer } = addon(Renderer, CLEAR);
    clearDefaultCellGrounds(webgl);
    const vertices = { attributes: new Float32Array(4) };
    renderer._updateRectangle(vertices, 16, 0, DIM, 0, 4, 0);
    expect(vertices.attributes[23]).toBe(0);
  });

  it("leaves a renderer it does not know alone: none yet, or one without the method", () => {
    expect(clearDefaultCellGrounds({} as WebglAddon)).toBe(false);
    expect(clearDefaultCellGrounds({ _renderer: { _rectangleRenderer: { value: {} } } } as unknown as WebglAddon)).toBe(false);
  });

  it("finds the members it patches in the addon's own bundle, unmangled (pinned at 0.19.0)", () => {
    const require = createRequire(import.meta.url);
    const pkg = JSON.parse(readFileSync(require.resolve("@xterm/addon-webgl/package.json"), "utf8")) as { version: string };
    expect(pkg.version).toBe("0.19.0");
    const bundle = readFileSync(require.resolve("@xterm/addon-webgl/package.json").replace(/package\.json$/, "lib/addon-webgl.mjs"), "utf8");
    expect(bundle).toContain("_rectangleRenderer");
    // Seven arguments: the vertices, the offset, fg, bg, the run's first and last column, the row.
    expect(bundle).toMatch(/_updateRectangle\(\w+,\w+,\w+,\w+,\w+,\w+,\w+\)\{/);
    expect(bundle).toContain("this._themeService.colors.background");
    // The alpha written last, at offset + 7.
    expect(bundle).toMatch(/\[\w+\+7\]=\w+\}/);
  });
});
