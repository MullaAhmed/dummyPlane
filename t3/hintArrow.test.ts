// A hint of the Chat view points at what it names, as the app's bubble does (src/components/ui/tooltip.tsx).
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const patches = JSON.parse(readFileSync("t3/manifest.json", "utf8")).patches;
const css = readFileSync("t3/framed.css", "utf8").replace(/\r\n/g, "\n");

it("has the app's arrow, in its fill", () => {
  expect(readFileSync("src/components/ui/tooltip.tsx", "utf8")).toContain("<TooltipPrimitive.Arrow");
  const put = patches["apps/web/src/components/ui/tooltip.tsx"].edits.map(([, to]: [string, string]) => to).join("");
  expect(put).toContain('<TooltipPrimitive.Arrow className="hidden" data-slot="tooltip-arrow" />');
  const arrow = /\n(html\[data-dp-framed\] \[data-slot="tooltip-popup"\]:not\(\.dropdown-glass\) \[data-slot="tooltip-arrow"\]) \{([^}]*)\}/.exec(css)?.[2];
  expect(arrow).toContain("display: block;");
  expect(arrow).toContain("background: var(--app-theme-accent);");
});

it("stands off what it names by the app's 10 px, on whichever side", () => {
  for (const [side, edge] of [["top", "bottom"], ["bottom", "top"], ["left", "right"], ["right", "left"]]) {
    expect(css).toMatch(new RegExp(`\\[data-slot="tooltip-popup"\\][^{]*\\[data-side="${side}"\\][^{]*\\{\\s*margin-${edge}: 0\\.375rem;`));
    expect(css).toMatch(new RegExp(`\\[data-slot="tooltip-arrow"\\][^{]*\\[data-side="${side}"\\][^{]*\\{\\s*${edge}: -0\\.1875rem;`));
  }
});
