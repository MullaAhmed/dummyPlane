// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { setChatSetting } from "./chatSettings";
import { wearDiffLook } from "./diffLook";

const css = readFileSync("src/index.css", "utf8");

/** WCAG's contrast of two #rrggbb colours. */
const contrast = (a: string, b: string) => {
  const light = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [light(a), light(b)].sort((m, n) => n - m);
  return (x! + 0.05) / (y! + 0.05);
};

describe("how every diff is drawn", () => {
  it("wears the wrap and the colours on the page's root, and follows a change", () => {
    localStorage.clear();
    const root = document.createElement("div");
    const stop = wearDiffLook(root);
    expect(root.hasAttribute("data-diff-wrap")).toBe(true);
    expect(root.dataset.diffColors).toBe("red-green");
    setChatSetting("wordWrap", false);
    setChatSetting("diffColorScheme", "blue-orange");
    expect(root.hasAttribute("data-diff-wrap")).toBe(false);
    expect(root.dataset.diffColors).toBe("blue-orange");
    stop();
  });

  it("has a rule for each, on the lines every diff draws", () => {
    expect(css).toContain(":root[data-diff-wrap] [data-diff-line] > span:last-child");
    expect(css).toContain(':root[data-diff-colors="blue-orange"] :is([data-diff-line], [data-diff-tint])');
  });

  // The figures are words: the page's own ground of each scheme.
  it.each([
    ["dark", ':root[data-diff-colors="blue-orange"]', "#17181c"],
    ["light", ':root[data-theme="light"][data-diff-colors="blue-orange"]', "#ede3cc"],
  ])("reads in blue and orange on the %s page", (_, selector, ground) => {
    const block = css.slice(css.indexOf(`${selector} :is(`));
    const colours = [...block.slice(0, block.indexOf("}")).matchAll(/#[0-9a-f]{6}/g)].map(([hex]) => hex);
    expect(colours).toHaveLength(2);
    for (const colour of colours) expect(contrast(colour, ground)).toBeGreaterThanOrEqual(4.5);
  });
});
