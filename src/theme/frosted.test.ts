import { describe, expect, it } from "vitest";
import { blend } from "./colorMath";
import { boxesFor, blurOf, coverIn, frostPixels, groundBox, workScale, type Frosting } from "./frosted";
import { EXPRESSIVE_GLASS, hex } from "./glass";

const look: Frosting = { dim: 0.45, blur: 8, frost: 20, opacity: 0.6, canvas: [14, 16, 22], pane: [20, 22, 29] };
/** A picture of one row's colours, each row the same. */
const picture = (width: number, height: number, at: (x: number) => readonly number[]) => {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels.set(at(x), (y * width + x) * 4);
  return pixels;
};
const near = (got: ArrayLike<number>, want: readonly number[]) => want.forEach((value, i) => expect(Math.abs(got[i] - value), `channel ${i} of ${Array.from(got)}`).toBeLessThanOrEqual(1));

describe("the background as a docked pane shows it, worked out as pixels", () => {
  it("composes a flat picture as the browser composes the layers: the scrim, then the pane's tint", () => {
    const pixels = picture(12, 12, () => [255, 255, 255, 255]);
    frostPixels(pixels, 12, 12, 0.2, look);
    const { canvas, pane } = EXPRESSIVE_GLASS;
    const want = blend(blend("#FFFFFF", canvas, look.dim), hex(pane), look.opacity);
    near(pixels.subarray(0, 4), [1, 3, 5].map((at) => parseInt(want.slice(at, at + 2), 16)).concat(255));
    // The same in the middle and at every edge: nothing fades in from outside.
    for (let i = 4; i < pixels.length; i += 4) near(pixels.subarray(i, i + 4), Array.from(pixels.subarray(0, 4)));
  });

  it("lays the canvas under a picture that is see-through", () => {
    const pixels = picture(4, 4, () => [255, 255, 255, 0]);
    frostPixels(pixels, 4, 4, 1, { ...look, blur: 0, frost: 0, opacity: 0 });
    near(pixels.subarray(0, 4), [14, 16, 22, 255]);
  });

  it("blurs once, as wide as the two blurs one after the other", () => {
    expect(blurOf({ blur: 8, frost: 20 })).toBeCloseTo(21.54, 2);
    for (const sigma of [1, 2.3, 4, 9]) {
      const variance = boxesFor(sigma).reduce((sum, width) => sum + (width * width - 1) / 12, 0);
      expect(Math.abs(Math.sqrt(variance) - sigma), `sigma ${sigma}`).toBeLessThan(0.35);
    }
    // An edge from black to white reads as a Gaussian's: half on the edge, 16 % one sigma before it.
    const pixels = picture(80, 3, (x) => (x < 40 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
    frostPixels(pixels, 80, 3, 1, { ...look, dim: 0, blur: 0, frost: 4, opacity: 0 });
    const at = (x: number) => pixels[(80 + x) * 4] / 255;
    expect((at(39) + at(40)) / 2).toBeCloseTo(0.5, 1);
    expect(at(35)).toBeGreaterThan(0.08);
    expect(at(35)).toBeLessThan(0.2);
    expect([at(5), at(75)]).toEqual([0, 1]);
  });

  it("raises the colours with the panes' blur alone, by the filter's own matrix", () => {
    const flat = { ...look, dim: 0, blur: 0, opacity: 0 };
    const dull = picture(3, 3, () => [120, 80, 80, 255]);
    frostPixels(dull, 3, 3, 1, { ...flat, frost: 0 });
    near(dull.subarray(0, 3), [120, 80, 80]);
    const strong = picture(3, 3, () => [120, 80, 80, 255]);
    frostPixels(strong, 3, 3, 1, { ...flat, frost: 10 });
    const grey = 0.213 * 120 + 0.787 * 80;
    near(strong.subarray(0, 3), [grey + (120 - grey) * 1.5, grey + (80 - grey) * 1.5, grey + (80 - grey) * 1.5]);
  });

  it("covers the window as the stylesheet does, overscanned by twice the picture's own blur, and centred", () => {
    expect(groundBox(1440, 900, 8)).toEqual({ x: -16, y: -16, width: 1472, height: 932 });
    expect(coverIn({ width: 200, height: 100 }, 100, 100)).toEqual({ x: -50, y: 0, width: 200, height: 100 });
    expect(coverIn({ width: 100, height: 200 }, 100, 100)).toEqual({ x: 0, y: -50, width: 100, height: 200 });
  });

  it("works on few pixels where it is blurred, on the screen's own where it is not, and never on more than four million", () => {
    const box = groundBox(2195, 1187, 8);
    expect(workScale(box, 21.54, 1.75)).toBeCloseTo(4 / 21.54, 3);
    expect(workScale({ width: 800, height: 600 }, 0, 2)).toBe(2);
    const scale = workScale(box, 0, 1.75);
    expect(box.width * box.height * scale * scale).toBeLessThanOrEqual(4_000_001);
  });
});
