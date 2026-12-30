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

  it("is taken by every page of ours, and only under a background are the page's own grounds clear", () => {
    expect(readFileSync("t3/bridge.ts", "utf8")).toContain('if (message.dp === "ground") ground(message);');
    const css = readFileSync("t3/cohesive.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, selectors] of css.matchAll(/([^{}]*)\{[^{}]*(?:--dp-side|--dp-plate|--dp-field|background: transparent !important)[^{}]*\}/g))
      for (const selector of selectors.split(/,(?![^(]*\))/)) expect(selector.trim(), selector).toMatch(/^html\[data-dp-ground\]/);
  });
});

describe("the background in a paired browser", () => {
  const drawn = { picture: null, file: "bg-1767077000000.jpg", dim: 0.45, blur: 12, canvas: "rgb(14, 16, 22)" };
  const layers = () => document.querySelector<HTMLElement>("[data-dp-ground-picture]");

  it("is the person's own picture, asked of the server by its name, with their Dim and Blur, and one frosted pane over it", () => {
    const take = holdGround(document);
    take({ dp: "ground", drawn });
    const [plain, soft, scrim, pane] = layers()!.children as unknown as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    const picture = soft.firstElementChild as HTMLElement;
    // Nothing of a window's over it: the pane blurs, and no copy is drawn under.
    expect([plain.style.display, soft.style.filter]).toEqual(["none", ""]);
    expect(picture.style.backgroundImage).toContain("/dp/ground?name=bg-1767077000000.jpg");
    expect(scrim.style.opacity).toBe("0.45");
    expect(picture.style.filter).toBe("blur(12px)");
    // Overscanned by twice the blur, over the page's own window.
    expect([picture.style.left, picture.style.top, picture.style.width]).toEqual(["-24px", "-24px", `${innerWidth + 48}px`]);
    // The frost is the pane's alone: the picture has its own blur, no other.
    expect([pane.style.backgroundColor, pane.style.backdropFilter]).toEqual(["var(--dp-pane)", "var(--dp-over-blur)"]);
    expect(document.documentElement.dataset.dpGround).toBe("");
    take({ dp: "ground", drawn: null });
    expect([layers(), document.documentElement.dataset.dpGround]).toEqual([null, undefined]);
  });

  it("in a frame of its own address, lays the picture where the window round it does: one picture, no seam", () => {
    let at = { left: 0, top: 42 };
    Object.defineProperty(window, "frameElement", { configurable: true, get: () => ({ getBoundingClientRect: () => at }) });
    vi.stubGlobal("parent", { innerWidth: 1440, innerHeight: 900 });
    const take = holdGround(document);
    take({ dp: "ground", drawn });
    const [plain, soft, , pane] = layers()!.children as unknown as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    const picture = soft.firstElementChild as HTMLElement;
    for (const one of [picture, plain]) expect([one.style.left, one.style.top, one.style.width, one.style.height]).toEqual(["-24px", "-66px", "1488px", "948px"]);
    // Under the window's bar the picture takes the pane's blur: a pane's own would stop at the frame's top.
    expect([soft.style.filter, pane.style.backdropFilter, plain.style.display]).toEqual(["var(--dp-over-blur)", "", ""]);
    // No bar over it (a phone, and back): the pane blurs again.
    at = { left: 0, top: 0 };
    window.dispatchEvent(new Event("resize"));
    expect([soft.style.filter, pane.style.backdropFilter, plain.style.display]).toEqual(["", "var(--dp-over-blur)", "none"]);
    take({ dp: "ground", drawn: null });
    Object.defineProperty(window, "frameElement", { configurable: true, get: () => null });
    vi.unstubAllGlobals();
  });

  it("draws a built-in's CSS as it is, and asks for no file but one the app named", () => {
    const take = holdGround(document);
    take({ dp: "ground", drawn: { ...drawn, file: null, picture: "linear-gradient(red, blue)", blur: 0 } });
    expect((layers()!.children[0] as HTMLElement).style.backgroundImage).toContain("linear-gradient(red, blue)");
    take({ dp: "ground", drawn: { ...drawn, file: "../devices.json" } });
    expect(layers()).toBeNull();
  });
});
