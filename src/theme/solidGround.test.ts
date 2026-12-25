import { describe, expect, it } from "vitest";
import { contrast } from "./colorMath";
import { cssBlock, readSource } from "./cssBlocks";

/**
 * What is laid over other words inside a pane. There `bg-dp-surface` is a veil of 2 to 4 %: a Fleet's "Resume?" read at
 * 1.3:1 on its dark session in calm, and a side panel showed the page through itself.
 */
const OVERLAYS: Record<string, RegExp> = {
  "nodes/terminal/ResumeCard.tsx": /className="dp-solid-ground absolute [^"]*\bbg-dp-surface\b/,
  "nodes/fleet/ToolsUnavailable.tsx": /className="dp-solid-ground [^"]*\bbg-dp-surface\b/,
  "fleetTypes/WorkflowTab.tsx": /data-workflow-panel[\s\S]*?className="dp-solid-ground absolute [^"]*\bbg-dp-surface\b/,
  "studio/parts.tsx": /OVER_THE_FILE = "dp-solid-ground absolute /,
};

const PALETTES = { calm: ':root[data-palette="calm"]', expressive: ':root, :root[data-palette="expressive"]' };

const css = readSource("index.css").replace(/\r\n/g, "\n");

describe("what is laid over other words", () => {
  it("stands on the pane's solid reading, in a rule written after the one that makes a veil of it", () => {
    const veil = css.indexOf("--dp-surface: var(--dp-glass-inner);");
    const solid = /\.dp-solid-ground:not\(\[data-terminal\] \*\),[^{]*\{\s*--dp-surface: var\(--dp-glass-solid\);\s*\}/.exec(css);
    expect(veil).toBeGreaterThan(0);
    expect(solid?.index).toBeGreaterThan(veil);
  });

  it("is Calm's for what opens over the page: a menu over a terminal, a dialog over the page it dims, the search, the Agents panel", () => {
    const pane = css.lastIndexOf("--dp-surface: var(--dp-glass-pane);");
    const rule = /:root\[data-palette\]\s*:where\(([^{]*)\)\s*\{\s*--dp-surface: var\(--dp-glass-over\);\s*\}/.exec(css);
    expect(rule?.index).toBeGreaterThan(pane);
    for (const slot of ["dropdown-menu-content", "dropdown-menu-sub-content", "popover-content", "select-content", "dialog-content"]) expect(rule![1]).toContain(`[data-slot="${slot}"]`);
    expect(rule![1]).toContain("[data-palette-backdrop] > .dp-glass-strong");
    expect(rule![1]).toContain("[data-agents-panel]");
    expect(readSource("agents/AgentsPanel.tsx")).toMatch(/data-agents-panel[\s\S]{0,400}className=\{cn\("dp-glass-strong /);
    expect(readSource("commands/Palette.tsx")).toMatch(/data-palette-backdrop[\s\S]{0,300}<div\s+className="dp-glass-strong /);
    // Expressive's dark pane hides what is under it: it keeps its glass.
    const tokens = readSource("theme/tokens.css");
    expect(cssBlock(tokens, PALETTES.calm)["--dp-glass-over"]).toBe("var(--dp-glass-solid)");
    expect(cssBlock(tokens, PALETTES.expressive)["--dp-glass-over"]).toBe("var(--dp-glass-pane)");
  });

  it("asks for it: a Fleet's two cards, a fleet type's side panel, Code Studio's question over the file", () => {
    for (const [file, marked] of Object.entries(OVERLAYS)) expect(readSource(file), file).toMatch(marked);
  });

  it("is read at 4.5:1 there by each text role, in every palette", () => {
    const tokens = readSource("theme/tokens.css");
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = cssBlock(tokens, selector);
      for (const ink of ["--dp-text", "--dp-text-2", "--dp-text-3"]) expect(contrast(t[ink], t["--dp-glass-solid"]), `${palette} ${ink}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
