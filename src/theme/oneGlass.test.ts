/*
 * There is one glass (docs/design-system.md, Surfaces and layers; the user, 2026-12-30): every pane has the same tint, at
 * the one Opacity, and the same saturation. What moves with the canvas is blurred narrower, nothing else is. This reads
 * every rule of the app's styles and fails on a pane with a tint, an opacity or a blur of its own, on a narrower blur
 * anywhere not listed, and on a new solid ground nobody listed.
 */
import { describe, expect, it } from "vitest";
import { sourceFiles } from "./cssBlocks";
import { CANVAS_BLUR, DEFAULT_GLASS_FROST, GLASS_FROST_MAX, GLASS_SCHEMES, GLASS_VARS, OPACITY_STEPS, paletteLook } from "./glass";

const files = sourceFiles();
const sheets = Object.entries(files).filter(([file]) => file.endsWith(".css"));
const code = Object.entries(files).filter(([file]) => !file.endsWith(".css"));

/** Every innermost rule of a sheet: the selector as written, and its declarations. */
const rules = sheets.flatMap(([file, text]) =>
  [...text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ file, selector: selector.replace(/\s+/g, " ").trim(), body })),
);
/** Each value a property is given, anywhere, with the rule that gives it. */
const declared = (property: string) =>
  rules.flatMap(({ file, selector, body }) =>
    [...body.matchAll(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+?)\\s*(?=;|$)`, "g"))].map(([, value]) => ({ file, selector, value: value.replace(/\s*!important$/, "") })),
  );

describe("one glass", () => {
  it("blurs by two widths alone, the Frost and 0.6 of it, at one saturation, or not at all", () => {
    for (const property of ["backdrop-filter", "-webkit-backdrop-filter"]) {
      const own = declared(property).filter(({ value }) => !["var(--dp-glass-blur)", "var(--dp-glass-blur-canvas)", "none"].includes(value));
      expect(own, property).toEqual([]);
    }
    // Not by a utility or an inline style either.
    for (const [file, text] of code) {
      expect(text, `${file}: a backdrop utility`).not.toMatch(/(?<![\w-])backdrop-(blur|saturate|brightness)\b/);
      for (const [, value] of text.matchAll(/(?:backdropFilter|WebkitBackdropFilter)\s*:\s*"([^"]*)"/g)) expect(value, file).toBe("var(--dp-glass-blur)");
    }
    expect(GLASS_VARS.filter((name) => name.includes("blur"))).toEqual(["--dp-glass-blur", "--dp-glass-blur-canvas"]);
    expect(CANVAS_BLUR).toBe(0.6);
    for (let frost = 1; frost <= GLASS_FROST_MAX; frost++) {
      const { vars } = paletteLook("expressive", frost, 0.6, false);
      expect(vars["--dp-glass-blur"]).toBe(`blur(${frost}px) saturate(1.5)`);
      expect(vars["--dp-glass-blur-canvas"]).toBe(`blur(${Math.round(frost * CANVAS_BLUR)}px) saturate(1.5)`);
    }
    expect(paletteLook("expressive", 0, 0.6, false).vars["--dp-glass-blur-canvas"]).toBe("none");
  });

  it("gives the narrower blur to what moves with the canvas, and to nothing else", () => {
    const narrow = declared("backdrop-filter")
      .filter(({ value }) => value === "var(--dp-glass-blur-canvas)")
      .map(({ selector }) => selector)
      .sort();
    expect(narrow).toEqual(
      [
        // A node's frame, a chat card's head, body and foot, a minimized card, a group's label.
        ":root[data-palette] :where([data-node-id] > :not([data-terminal], [data-subagent]), [data-terminal] > header, [data-chat-body], [data-subagent] > header, [data-agent-foot], [data-minimized], [data-group-label])",
        // A chat card's one blur, on its frame.
        ":root[data-palette] [data-chat]",
        // A group.
        ":root[data-palette] [data-backdrop][data-frost] > [data-frost-pane]",
        // A terminal's body, on a node also behind its content.
        ":root[data-terminal-frost] [data-terminal-body]",
        ":root[data-terminal-frost] [data-terminal] > [data-terminal-body]::before",
        // A step's name, a strip of finished agents, the "Resume?" card.
        ":root[data-palette] [data-step-label]",
        ":root[data-palette] :is([data-strip], [data-resume-card])",
      ].sort(),
    );
  });

  it("tints every pane alike: a surface is the pane, a veil on it, what opens over the page or floats over the canvas, or a listed solid ground", () => {
    // tokens.css gives the palettes' own colours, which stand where no glass rule reaches.
    const tints = declared("--dp-surface").filter(({ file }) => file !== "theme/tokens.css");
    expect(tints.filter(({ value }) => !["var(--dp-glass-pane)", "var(--dp-glass-inner)", "var(--dp-glass-over)", "var(--dp-glass-over-canvas)", "var(--dp-glass-solid)"].includes(value))).toEqual([]);
    // The nearer pane is one rule's alone: what floats over the canvas (legibility.test.ts holds its list).
    expect(tints.filter(({ value }) => value === "var(--dp-glass-over-canvas)")).toHaveLength(1);
    // No pane's tint of its own: the palettes' two alone, and the code writes the one Opacity into it.
    expect(declared("--dp-glass-pane").map(({ file }) => file)).toEqual(["theme/tokens.css", "theme/tokens.css"]);
    for (const palette of ["calm", "expressive"] as const) {
      for (const opacity of OPACITY_STEPS) {
        const pane = paletteLook(palette, DEFAULT_GLASS_FROST, opacity, false).vars["--dp-glass-pane"];
        expect(pane).toBe(`rgba(${GLASS_SCHEMES[palette].pane.join(",")},${opacity})`);
      }
    }
    // Nothing is named a page, a node or a group's own.
    for (const [file, text] of Object.entries(files)) expect(text, file).not.toMatch(/--dp-page-(pane|solid|text)|--dp-glass-blur-node|--dp-glass-group-blur/);
  });

  it("keeps solid only what must hide what lies under it, each listed in the rule book", () => {
    const solid = rules
      .filter(({ body }) => /(--dp-surface|background|background-color|fill)\s*:\s*var\(--dp-glass-solid\)/.test(body))
      .map(({ selector }) => selector)
      .sort();
    expect(solid).toEqual(
      [
        // What floats while the canvas moves, with no blur to soften what is under it.
        ':root[data-palette][data-canvas-moving] :is( [data-agents-panel], [data-selection-panel], [data-palette-backdrop] > .dp-glass-strong, [data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"], [data-slot="popover-content"], [data-slot="select-content"], [data-slot="dialog-content"], [data-sonner-toaster] [data-sonner-toast][data-styled="true"], [data-waiting-notice] )',
        // A list's scroll arrows, a slider's thumb, the code editor's panels, what is laid over other words, a pane in a pane.
        ':root[data-palette] :where( [data-slot="select-scroll-up-button"], [data-slot="select-scroll-down-button"], [data-slot="slider-thumb"], [data-slot="slider-notch"], .cm-tooltip, .cm-panels, .dp-solid-ground:not([data-terminal] *), :is(.dp-glass, .dp-glass-strong, [data-fleet]) :is(.dp-glass, .dp-glass-strong) )',
        // The gap between a colour to pick and its ring.
        ':root[data-palette] :where([data-slot="toggle-group-item"][data-variant="swatch"], [data-custom-color])',
        // A chat card grown for a question, over the cards it covers.
        ":root[data-palette] .excalidraw [data-ask-grown]",
        // The wheel's hold under its words, over a dark terminal in Calm.
        ":root[data-palette] .dp-dial-hold",
        ":root[data-palette] .dp-dial-more, :root[data-palette] .dp-dial-veil",
      ].sort(),
    );
  });
});
