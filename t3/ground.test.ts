// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { holdGround } from "./ground";

const root = document.documentElement;
const picture = () => document.querySelector<HTMLCanvasElement>("[data-dp-ground-picture]");
const at = { x: -16, y: -58, width: 1056, height: 800 };
const pixels = (count: number) => new Uint8ClampedArray(count * 4).fill(9).buffer;
const put = vi.fn();

describe("the app's background under the page", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
    delete root.dataset.dpGround;
    put.mockClear();
    vi.stubGlobal("ImageData", class {
      constructor(
        public data: Uint8ClampedArray,
        public width: number,
        public height: number,
      ) {}
    });
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ putImageData: put })) as never;
  });

  it("stands under everything, where the window's own stands, and moves without being drawn again", () => {
    const take = holdGround(document);
    take({ dp: "ground", at, picture: { width: 3, height: 2, pixels: pixels(6) } });
    expect(root.dataset.dpGround).toBe("");
    expect(document.body.firstElementChild).toBe(picture());
    expect([picture()!.width, picture()!.height, picture()!.style.left, picture()!.style.top, picture()!.style.width]).toEqual([3, 2, "-16px", "-58px", "1056px"]);
    take({ dp: "ground", at: { ...at, y: -96 } });
    expect(picture()!.style.top).toBe("-96px");
    expect(put).toHaveBeenCalledOnce();
    take({ dp: "ground", at, picture: { width: 4, height: 2, pixels: pixels(8) } });
    expect(document.querySelectorAll("canvas")).toHaveLength(1);
    expect(put).toHaveBeenCalledTimes(2);
  });

  it("goes with the picture: a plain background leaves the page as it always was", () => {
    const take = holdGround(document);
    take({ dp: "ground", at: null });
    expect([root.dataset.dpGround, picture()]).toEqual([undefined, null]);
    take({ dp: "ground", at, picture: { width: 1, height: 1, pixels: pixels(1) } });
    take({ dp: "ground", at: null });
    expect([root.dataset.dpGround, picture()]).toEqual([undefined, null]);
  });

  it("draws nothing of a picture whose bytes are not its size, nor of a place with none", () => {
    const take = holdGround(document);
    take({ dp: "ground", at });
    take({ dp: "ground", at, picture: { width: 3, height: 2, pixels: pixels(5) } });
    take({ dp: "ground", at, picture: { width: 1e6, height: 1e6, pixels: pixels(1) } });
    expect([root.dataset.dpGround, picture()]).toEqual([undefined, null]);
  });

  it("is taken in the app's window alone, and only there are the page's own grounds clear", () => {
    expect(readFileSync("t3/bridge.ts", "utf8")).toContain('if (message.dp === "ground" && inWindow) ground(message);');
    const css = readFileSync("t3/cohesive.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, selectors] of css.matchAll(/([^{}]*)\{[^{}]*(?:--dp-side|--dp-plate|--dp-field|background: transparent !important)[^{}]*\}/g))
      for (const selector of selectors.split(/,(?![^(]*\))/)) expect(selector.trim(), selector).toMatch(/^html\[data-dp-ground\]/);
  });
});
