import { describe, expect, it } from "vitest";
import { PALETTES } from "@/app/theme";
import { cssBlock, readSource } from "./cssBlocks";

const tokens = readSource("theme/tokens.css");
const index = readSource("index.css");

/** The selector of each palette's block. `expressive` is also the `:root` default. */
export const PALETTE_SELECTORS = {
  calm: ':root[data-palette="calm"]',
  expressive: ':root, :root[data-palette="expressive"]',
} as const;
export type PaletteId = keyof typeof PALETTE_SELECTORS;

/** The user's hex values, kept exactly: each palette is two colors, the canvas and the ink, which is also the accent. */
const MAIN: Record<PaletteId, Record<string, string>> = {
  calm: { "--dp-canvas": "#EDE3CC", "--dp-secondary": "#173F32", "--dp-accent": "#173F32" },
  // Glass's cooler near-black, since Glass folded into it.
  expressive: { "--dp-canvas": "#0E1016", "--dp-secondary": "#F4F4F1", "--dp-accent": "#F4F4F1" },
};

const SCHEME: Record<PaletteId, "light" | "dark"> = { calm: "light", expressive: "dark" };

/** The glass tokens each palette gives its own value (tokens.css): the shared block holds the sliders' defaults and the blurs. */
const GLASS_TOKENS = [
  "pane", "inner", "inner-2", "hover", "hover-tone", "hover-alpha", "soft", "tab-on", "field", "solid", "edge", "light", "float", "shadow", "group-light",
].map((name) => `--dp-glass-${name}`);
const SHARED_GLASS_TOKENS = ["--dp-glass-opacity", "--dp-glass-frost", "--dp-terminal-opacity", "--dp-glass-blur", "--dp-glass-blur-node", "--dp-glass-group", "--dp-glass-group-blur", "--dp-ground-image", "--dp-ground-dim", "--dp-ground-blur"];

/** Every token the components read, in each palette. */
const REQUIRED = [
  "canvas", "dot", "surface", "card", "field", "line", "line-strong", "hover", "selection", "text", "text-2", "text-3", "secondary",
  "accent", "accent-ink", "accent-soft", "on-accent", "on-role", "on-wait", "wait", "ok", "danger", "terminal", "terminal-head",
  "tray", "tab-on", "pill-on", "shadow", "float-shadow", "draw",
].map((name) => `--dp-${name}`);

/** The surfaces things are drawn on: opaque hexes in every palette, never an alpha. */
const SURFACES = ["--dp-canvas", "--dp-surface", "--dp-card", "--dp-terminal", "--dp-terminal-head"];

/** Retired effects: kept as no-ops in the shared block until no component reads them, defined by no palette. */
const RETIRED = { "--dp-glow-1": "transparent", "--dp-glow-2": "transparent", "--dp-glow-3": "transparent" };

/** A selector list's selectors, split at its own commas, not at those inside `:is(…)` or `:not(…)`. */
function topLevel(selectors: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < selectors.length; i++) {
    if (selectors[i] === "(") depth++;
    else if (selectors[i] === ")") depth--;
    else if (selectors[i] === "," && depth === 0) {
      parts.push(selectors.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(selectors.slice(start));
  return parts.map((s) => s.trim()).filter(Boolean);
}

/** The red, green, blue and alpha of an `rgba(r,g,b,a)` token. */
function rgba(value: string): [number, number, number, number] {
  const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(value);
  expect(m, value).not.toBeNull();
  return m!.slice(1).map(Number) as [number, number, number, number];
}

/** The red, green and blue of a `#rrggbb` token. */
function rgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

/** The `color-scheme` a palette's block declares (cssBlock reads custom properties only). */
function schemeOf(palette: PaletteId): string {
  const at = tokens.indexOf(`${PALETTE_SELECTORS[palette]} {`);
  expect(at, `${palette} has its block`).toBeGreaterThanOrEqual(0);
  return /color-scheme:\s*(\w+);/.exec(tokens.slice(at))![1];
}

describe("design tokens", () => {
  it("defines every token in each of the two palettes, its glass included, and the glass's shared ones once", () => {
    expect(Object.keys(PALETTE_SELECTORS).sort()).toEqual(Object.keys(PALETTES).sort());
    for (const palette of Object.keys(PALETTE_SELECTORS) as PaletteId[]) {
      const block = cssBlock(tokens, PALETTE_SELECTORS[palette]);
      for (const name of [...REQUIRED, ...GLASS_TOKENS]) expect(block, `${palette} ${name}`).toHaveProperty(name);
    }
    const shared = cssBlock(tokens, ":root");
    for (const name of SHARED_GLASS_TOKENS) expect(shared, name).toHaveProperty(name);
  });

  it("keeps the user's main hexes exactly in each palette", () => {
    for (const palette of Object.keys(MAIN) as PaletteId[]) {
      expect(cssBlock(tokens, PALETTE_SELECTORS[palette])).toMatchObject(MAIN[palette]);
    }
  });

  it("draws each palette in its two colors: the ink writes the text and is the accent, written on in the canvas color", () => {
    for (const palette of Object.keys(PALETTE_SELECTORS) as PaletteId[]) {
      const t = cssBlock(tokens, PALETTE_SELECTORS[palette]);
      for (const name of ["--dp-secondary", "--dp-accent", "--dp-accent-ink", "--dp-draw"]) {
        expect(t[name], `${palette} ${name}`).toBe(t["--dp-text"]);
      }
      expect(t["--dp-on-accent"], `${palette} --dp-on-accent`).toBe(t["--dp-canvas"]);
    }
  });

  it("draws hairlines, hovers and the selection in the ink at a low alpha, a selection at least twice a hover", () => {
    for (const palette of Object.keys(PALETTE_SELECTORS) as PaletteId[]) {
      const t = cssBlock(tokens, PALETTE_SELECTORS[palette]);
      const ink = rgb(t["--dp-text"]);
      for (const name of ["--dp-line", "--dp-hover", "--dp-accent-soft"]) {
        expect(rgba(t[name]).slice(0, 3), `${palette} ${name} is the ink`).toEqual(ink);
      }
      const alpha = rgba(t["--dp-line"])[3];
      expect(alpha, `${palette} --dp-line: a hairline, 6 to 10%`).toBeGreaterThanOrEqual(0.06);
      expect(alpha, `${palette} --dp-line: a hairline, 6 to 10%`).toBeLessThanOrEqual(0.1);
      expect(rgba(t["--dp-accent-soft"])[3], palette).toBeGreaterThanOrEqual(2 * rgba(t["--dp-hover"])[3]);
    }
  });

  it("gives depth with surface steps and hairlines: a small neutral shadow in the light palette, none in the dark ones", () => {
    for (const palette of Object.keys(PALETTE_SELECTORS) as PaletteId[]) {
      const t = cssBlock(tokens, PALETTE_SELECTORS[palette]);
      const shadow = SCHEME[palette] === "light" ? "0 8px 24px rgba(0,0,0,0.06)" : "0 0 #0000";
      expect(t["--dp-shadow"], palette).toBe(shadow);
      expect(t["--dp-float-shadow"], palette).toBe(shadow);
    }
  });

  it("retires the glows: no-ops in the shared block, in no palette, read nowhere in index.css", () => {
    expect(cssBlock(tokens, ":root")).toMatchObject(RETIRED);
    for (const palette of Object.keys(PALETTE_SELECTORS) as PaletteId[]) {
      const block = cssBlock(tokens, PALETTE_SELECTORS[palette]);
      for (const name of Object.keys(RETIRED)) expect(block, `${palette} ${name}`).not.toHaveProperty(name);
    }
    expect(index).not.toMatch(/--dp-glow|--dp-glass-hi|radial-gradient/);
  });

  it("keeps the accent PALETTES carries (what the wires are drawn in) the same as --dp-accent", () => {
    for (const palette of Object.keys(MAIN) as PaletteId[]) {
      expect(PALETTES[palette].accent, palette).toBe(MAIN[palette]["--dp-accent"]);
    }
  });

  it("declares the color scheme of each palette: calm light, expressive dark", () => {
    for (const palette of Object.keys(SCHEME) as PaletteId[]) expect(schemeOf(palette), palette).toBe(SCHEME[palette]);
  });

  it("makes expressive the :root default, so nothing paints unstyled before the palette is set", () => {
    expect(cssBlock(tokens, PALETTE_SELECTORS.expressive)).toMatchObject(MAIN.expressive);
    expect(tokens).toContain(':root, :root[data-palette="expressive"] {');
  });

  it("keeps the habillage names as aliases until R2 and R3 rebuild their components", () => {
    const shared = cssBlock(tokens, ":root");
    for (const alias of ["--dp-surface-2", "--dp-command", "--dp-selected", "--dp-working", "--dp-waiting", "--dp-idle", "--dp-done", "--dp-live"]) {
      expect(shared[alias], alias).toMatch(/^var\(--dp-/);
    }
  });

  it("moves on one ease-out curve, quick for feedback and a little longer for menus", () => {
    const shared = cssBlock(tokens, ":root");
    expect(shared["--dp-ease-out"]).toBe("cubic-bezier(0.22,1,0.36,1)");
    const ms = (value: string) => Number(/^(\d+)ms$/.exec(value)![1]);
    expect(ms(shared["--dp-dur-fast"])).toBeGreaterThanOrEqual(120);
    expect(ms(shared["--dp-dur-fast"])).toBeLessThanOrEqual(180);
    expect(ms(shared["--dp-dur"])).toBeGreaterThanOrEqual(160);
    expect(ms(shared["--dp-dur"])).toBeLessThanOrEqual(220);
  });

  it("rounds by size: controls 8, cards and menus 12, panels and dialogs 16", () => {
    const theme = cssBlock(index, "@theme inline");
    expect(theme).toMatchObject({ "--radius-sm": "6px", "--radius-md": "8px", "--radius-lg": "var(--radius)", "--radius-xl": "16px" });
    expect(cssBlock(index, ":root")["--radius"]).toBe("12px");
  });

  it("no longer defines the old Argile and Ivoire themes", () => {
    expect(tokens).not.toMatch(/data-theme=/);
    expect(tokens).not.toMatch(/Argile|Ivoire/);
  });

  it("keeps every ground token opaque in each palette, and the blurs to the radial dial's glass and the glass chrome's", () => {
    for (const palette of Object.keys(PALETTE_SELECTORS) as PaletteId[]) {
      const t = cssBlock(tokens, PALETTE_SELECTORS[palette]);
      for (const name of SURFACES) expect(t[name], `${palette} ${name}`).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
    // The blurs, both the user's choice: the radial dial's glass, and the glass chrome's (its panes, its nodes and its
    // groups). Nothing else blurs, and nothing is a transparency fallback. The chrome's is shared by every palette. The
    // dial's is each palette's own: after the blur it also draws the tones behind it toward that palette's ground, lighter
    // in calm and darker in expressive, which is what lets the tints over it stay thin.
    const shared = cssBlock(tokens, ":root");
    for (const palette of Object.keys(PALETTE_SELECTORS) as PaletteId[]) {
      const glass = cssBlock(tokens, PALETTE_SELECTORS[palette])["--dp-dial-glass"];
      expect(glass, palette).toMatch(/^blur\(\d+px\)( contrast\([\d.]+\)| brightness\([\d.]+\))? brightness\([\d.]+\) saturate\([\d.]+\)$/);
      const brightness = Number(/brightness\(([\d.]+)\) saturate/.exec(glass)![1]);
      if (palette === "calm") expect(brightness).toBeGreaterThan(1);
      else expect(brightness).toBeLessThan(1);
    }
    for (const name of ["--dp-glass-blur", "--dp-glass-blur-node"]) expect(shared[name], name).toMatch(/^blur\(\d+px\) saturate\([\d.]+\)$/);
    const blurs = /--dp-(dial-glass|glass-blur|glass-blur-node|glass-group-blur): [^;]*;/g;
    const code = tokens.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(code.replace(blurs, "")).not.toMatch(/--dp-blur|--dp-head\b|data-transparency|prefers-reduced-transparency|blur\(/);
    // No palette of its own for the glass any more.
    expect(code).not.toMatch(/data-palette="glass"/);
  });

  it("lays the glass in index.css under its gates alone, and never on an ancestor of a pane", () => {
    // Every rule that reads a --dp-glass-* or --dp-ground-* token is keyed on the palette the root always carries (the
    // chrome, every palette's), on a picture the background names (data-ground), or on frosted terminals, whose one gate
    // holds in every palette (nodes/terminal/frost.ts) and which give the node blur a fallback of their own.
    const bare = index.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, selectors, body] of bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/--dp-(glass|ground)-/.test(body)) continue;
      for (const selector of topLevel(selectors)) {
        expect(selector, "a glass rule").toMatch(/^:root\[data-palette\]|^:root:is\(\[data-ground=|^:root\[data-terminal-frost\]/);
        if (selector.startsWith(":root[data-terminal-frost]")) expect(body).not.toMatch(/var\(--dp-(glass|ground)-[\w-]+\)/);
      }
    }
    // The ground's picture and its blur are on a pseudo-element under everything: .dp-ambient itself, the ancestor of
    // every pane, carries no filter, opacity, mask or clip, which would make it their backdrop root. Only a picture
    // draws it: plain, the default, leaves the canvas flat with its dots.
    const pictures = ':root:is([data-ground="aurora"], [data-ground="dusk"], [data-ground="tide"], [data-ground="graphite"], [data-ground="image"])';
    const ambient = new RegExp(`${pictures.replace(/[[\]()*:.]/g, "\\$&")} \\.dp-ambient \\{([^}]*)\\}`).exec(bare);
    expect(ambient?.[1]).toMatch(/background-color: transparent;/);
    expect(ambient?.[1]).not.toMatch(/filter|opacity|mask|clip|isolation/);
    expect(bare).toContain(`${pictures} .dp-ambient::before {`);
    expect(bare).toMatch(/\.dp-ambient::before \{[^}]*filter: blur\(var\(--dp-ground-blur\)\);/);
    expect(pictures).not.toContain("plain");
  });

  it("offers raised surfaces built on these tokens: the opaque surface, a hairline and the float shadow, nothing blurred", () => {
    const glass = /\.dp-glass,\s*\.dp-glass-strong \{([^}]*)\}/.exec(index);
    expect(glass, "dp-glass and dp-glass-strong share one rule").not.toBeNull();
    expect(glass![1]).toMatch(/^\s*background: var\(--dp-surface\);\s*border: 1px solid var\(--dp-line\);\s*box-shadow: var\(--dp-float-shadow\);\s*$/);
  });

  it("paints the app's ground flat, in the canvas color", () => {
    expect(index).toMatch(/\.dp-ambient \{\s*background-color: var\(--dp-canvas\);\s*\}/);
  });

  it("sets section labels in sentence case: 12 px, medium, the secondary text role, no tracking", () => {
    const label = /\.dp-label \{([^}]*)\}/.exec(index)![1];
    expect(label).toContain("@apply text-xs font-medium text-dp-text-2;");
    expect(label).not.toMatch(/uppercase|tracking/);
  });
});
