// @vitest-environment happy-dom
import { expect, it } from "vitest";
import pkg from "../../package.json";
import { readSource } from "./cssBlocks";

const deps: Record<string, string> = pkg.dependencies;
const index = readSource("index.css");
const excalidraw = readSource("theme/excalidraw.css");
/** Excalidraw's own sheet, which canvas/Canvas.tsx imports after index.css. */
const excalidrawDist = readSource("../node_modules/@excalidraw/excalidraw/dist/prod/index.css");

/** The specificity of a selector made of classes, attributes, pseudo-classes and type names, as [ids, classes, types]. */
function specificity(selector: string): [number, number, number] {
  const bare = selector.replace(/\[[^\]]*\]/g, ".a");
  return [
    (bare.match(/#[\w-]+/g) ?? []).length,
    (bare.match(/\.[\w-]+|:(?!:)[\w-]+/g) ?? []).length,
    (bare.replace(/\.[\w-]+|:(?!:)[\w-]+|#[\w-]+/g, " ").match(/(?<![\w-])[a-z][\w-]*/gi) ?? []).length,
  ];
}

/**
 * The family a node's text is computed in. A node is DOM under Excalidraw's `.excalidraw` element, whose
 * `font-family: var(--ui-font)` every child inherits, so the family is the `--ui-font` the cascade gives that
 * element: the rule that declares it with the highest specificity, the later sheet winning a tie. The sheets are
 * listed in the order the app loads them (index.css's theme/excalidraw.css, then Excalidraw's own).
 */
function nodeFont(sheets: string[]): string {
  const root = document.createElement("div");
  document.documentElement.append(root);
  root.innerHTML = '<div class="excalidraw"><div data-node-chrome=""><button>Launch the mission</button></div></div>';
  const host = root.querySelector(".excalidraw")!;
  let best: { spec: [number, number, number]; value: string } | null = null;
  for (const sheet of sheets) {
    const bare = sheet.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, selectors, body] of bare.matchAll(/([^{}]+)\{([^{}]*--ui-font:[^{}]*)\}/g)) {
      const value = /--ui-font:\s*([^;}]+)/.exec(body)![1].trim();
      for (const selector of selectors.split(",").map((s) => s.trim())) {
        if (!host.matches(selector)) continue;
        const spec = specificity(selector);
        if (!best || compare(spec, best.spec) >= 0) best = { spec, value };
      }
    }
  }
  root.remove();
  return best!.value.split(",")[0].replace(/["']/g, "").trim();
}

function compare(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

it("bundles Inter and JetBrains Mono at exact versions, and no longer Geist", () => {
  expect(deps["@fontsource-variable/inter"]).toBe("5.3.0");
  expect(deps["@fontsource-variable/jetbrains-mono"]).toBe("5.3.0");
  expect(deps["@fontsource-variable/geist"]).toBeUndefined();
  expect(deps["@fontsource-variable/geist-mono"]).toBeUndefined();
});

it("sets them as the interface and mono fonts", () => {
  expect(index).toContain('@import "@fontsource-variable/inter";');
  expect(index).toContain('@import "@fontsource-variable/jetbrains-mono";');
  expect(index).toContain('--font-sans: "Inter Variable", sans-serif;');
  expect(index).toContain('--font-mono: "JetBrains Mono Variable", ui-monospace, monospace;');
  expect(`${index}${excalidraw}`).not.toContain("Geist");
});

it("renders every node in Inter: the family a node computes to is Inter, whichever sheet loads last", () => {
  // The audit measured 31,685 node words in Assistant: both sheets set --ui-font on `.excalidraw`, at the same
  // specificity, and Excalidraw's, loaded later, won. Our rule has to outrank it, not tie with it.
  expect(excalidrawDist).toMatch(/\.excalidraw\{--ui-font:\s*Assistant/);
  expect(nodeFont([excalidraw, excalidrawDist])).toBe("Inter Variable");
  expect(nodeFont([excalidrawDist, excalidraw])).toBe("Inter Variable");
  // The test sees the failure it guards: the old, bare `.excalidraw` rule loses to Excalidraw's.
  const bare = excalidraw.replace(/:root \.excalidraw\.excalidraw \{(\s*)--ui-font:/, ".excalidraw {$1--ui-font:");
  expect(bare).not.toBe(excalidraw);
  expect(nodeFont([bare, excalidrawDist])).toBe("Assistant");
});
