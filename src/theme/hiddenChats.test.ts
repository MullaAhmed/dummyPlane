import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSource } from "./cssBlocks";

/** How Excalidraw hides a node out of view, in each of its bundles: the rule below goes by it. */
const bundle = (flavour: string) => readFileSync(new URL(`../../node_modules/@excalidraw/excalidraw/dist/${flavour}/index.js`, import.meta.url), "utf8");

describe("a chat out of view", () => {
  it.each(["dev", "prod"])("is hidden by Excalidraw's own `display: none` on its container (%s)", (flavour) => {
    const code = bundle(flavour);
    const at = code.search(/["']excalidraw__embeddable-container["']/);
    expect(at).toBeGreaterThan(-1);
    expect(code.slice(at, at + 700)).toMatch(/display:\s*[\w$]+\s*\?\s*"block"\s*:\s*"none"/);
  });

  it("keeps its layout, so coming back into view lays nothing out again, and stays hidden from all", () => {
    const css = readSource("theme/excalidraw.css");
    expect(css).toMatch(
      /@supports \(content-visibility: hidden\) \{\s*\.excalidraw \.excalidraw__embeddable-container\[style\*="display: none"\]:has\(\[data-chat\]\) \{\s*display: block !important;\s*content-visibility: hidden;\s*\}/,
    );
    // Excalidraw makes its box 0 px wide meanwhile: the card holds the size it was last seen at (ChatCard.test.tsx).
    expect(css).toMatch(/\[style\*="display: none"\] \[data-chat\] \{\s*width: var\(--dp-card-width\);\s*height: var\(--dp-card-height\);\s*\}/);
    for (const name of ["width", "height"]) expect(css).toMatch(new RegExp(`@property --dp-card-${name} \\{\\s*syntax: "<length>";\\s*inherits: false;`));
  });
});
