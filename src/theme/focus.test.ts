import { describe, expect, it, vi } from "vitest";

// Slow under the load of the full suite: this file's tests get their own timeout.
vi.setConfig({ testTimeout: 30_000 });
import { cssBlock, readSource, sourceFiles } from "./cssBlocks";

/**
 * Focus has to be found: a focus ring is a state indicator, so it needs 3:1 against
 * what it is drawn on (WCAG 1.4.11, 2.4.7). The ratios are computed from tokens.css,
 * and the alphas are read from the components, so a weaker ring anywhere fails here.
 */
const tokens = readSource("theme/tokens.css");

/** Each palette's tokens, parsed once: the tests below ask for them per file, per alpha and per ground, and this file runs near its timeout under load. */
const parsed = new Map<string, Record<string, string>>();
const blockOf = (selector: string) => {
  if (!parsed.has(selector)) parsed.set(selector, cssBlock(tokens, selector));
  return parsed.get(selector)!;
};
/** The files of src, read once for every test of this file. */
const SOURCES = sourceFiles();

const PALETTES = {
  calm: ':root[data-palette="calm"]',
  expressive: ':root, :root[data-palette="expressive"]',
};

/** The grounds a ring is drawn over: the canvas, the panels and menus, the cards, a terminal's head. */
const GROUNDS = ["--dp-canvas", "--dp-surface", "--dp-card", "--dp-terminal-head"];

/** Lines another branch owns, still on the old ring: they move to /70 with that branch. */
const PENDING: string[] = [];

type Rgb = [number, number, number];

/** The red, green and blue of a `#rrggbb` token, with the alpha of an `rgba(r,g,b,a)` one. */
function color(value: string): { rgb: Rgb; alpha: number } {
  if (value.startsWith("#")) return { rgb: [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)) as Rgb, alpha: 1 };
  const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(value);
  if (!m) throw new Error(`not a colour: ${value}`);
  return { rgb: m.slice(1, 4).map(Number) as Rgb, alpha: Number(m[4]) };
}

/** `fg` at `alpha` over an opaque `bg`, composited the way the browser does (gamma-encoded sRGB). */
const over = (fg: Rgb, alpha: number, bg: Rgb): Rgb => fg.map((v, i) => v * alpha + bg[i] * (1 - alpha)) as Rgb;

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** A ring of `token` at `alpha` against the ground it is drawn on. */
function ringOn(t: Record<string, string>, token: string, alpha: number, ground: Rgb): number {
  return contrast(over(color(t[token]).rgb, alpha, ground), ground);
}

/** Every focus ring written in `text` in `tone` (`accent`, `danger`), with its alpha (1 when none is given). */
function focusRings(text: string, tone: "accent" | "danger"): number[] {
  const ring = new RegExp(`[^\\s"'\`]*focus[^\\s"'\`]*:ring-dp-${tone}(?:/(\\d+))?(?![\\w/-])`, "g");
  return [...text.matchAll(ring)].map((m) => (m[1] ? Number(m[1]) / 100 : 1));
}

/** The class string of a shadcn part, as written in its file: the string right after `data-slot="<slot>"`. */
function slotClasses(file: string, slot: string): string {
  const text = readSource(file);
  const at = text.indexOf(`data-slot="${slot}"`);
  expect(at, `${file} renders ${slot}`).toBeGreaterThanOrEqual(0);
  return /"([^"]*)"/.exec(text.slice(text.indexOf("className", at)))![1];
}

describe("focus rings clear 3:1 in every palette", () => {
  it("composites like the audit measured: calm /50 on a surface 2.71, /70 4.51", () => {
    const calm = blockOf(PALETTES.calm);
    expect(ringOn(calm, "--dp-accent", 0.5, color(calm["--dp-surface"]).rgb)).toBeCloseTo(2.71, 2);
    expect(ringOn(calm, "--dp-accent", 0.7, color(calm["--dp-surface"]).rgb)).toBeCloseTo(4.51, 2);
  });

  it("draws the shared ring in the accent at /70, which every ground of every palette reads at 3:1 or more", () => {
    expect(focusRings(readSource("components/ui/button.tsx"), "accent")).toEqual([0.7]);
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = blockOf(selector);
      for (const ground of GROUNDS) {
        expect(ringOn(t, "--dp-accent", 0.7, color(t[ground]).rgb), `${palette} ring on ${ground}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("writes no weaker focus ring in any component: each alpha clears 3:1 on every ground", () => {
    for (const [file, text] of Object.entries(SOURCES)) {
      if (PENDING.includes(file)) continue;
      const alphas = focusRings(text, "accent");
      for (const alpha of alphas) {
        for (const [palette, selector] of Object.entries(PALETTES)) {
          const t = blockOf(selector);
          for (const ground of GROUNDS) {
            expect(ringOn(t, "--dp-accent", alpha, color(t[ground]).rgb), `${file}: ring /${alpha * 100} in ${palette} on ${ground}`).toBeGreaterThanOrEqual(3);
          }
        }
      }
    }
  });

  it("gives a destructive control a danger ring that clears 3:1, on the grounds and on its own tinted fill", () => {
    const destructive = /destructive:\s*"([^"]*)"/.exec(readSource("components/ui/button.tsx"))![1];
    const alphas = focusRings(destructive, "danger");
    expect(alphas, "the destructive variant names its own focus ring").toHaveLength(1);
    const everywhere = Object.values(SOURCES).flatMap((text) => focusRings(text, "danger"));
    for (const alpha of [...alphas, ...everywhere]) {
      for (const [palette, selector] of Object.entries(PALETTES)) {
        const t = blockOf(selector);
        for (const ground of GROUNDS) {
          expect(ringOn(t, "--dp-danger", alpha, color(t[ground]).rgb), `${palette} danger ring /${alpha * 100} on ${ground}`).toBeGreaterThanOrEqual(3);
        }
        // The destructive button's fill: danger at 10% on a surface.
        const fill = over(color(t["--dp-danger"]).rgb, 0.1, color(t["--dp-surface"]).rgb);
        expect(ringOn(t, "--dp-danger", alpha, fill), `${palette} danger ring on the danger/10 fill`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("shows the keyboard's place in menus and selects with an inset ring that clears 3:1 on the row's hover fill", () => {
    const rows: [string, string][] = [
      ["components/ui/dropdown-menu.tsx", "dropdown-menu-item"],
      ["components/ui/dropdown-menu.tsx", "dropdown-menu-checkbox-item"],
      ["components/ui/dropdown-menu.tsx", "dropdown-menu-radio-item"],
      ["components/ui/dropdown-menu.tsx", "dropdown-menu-sub-trigger"],
      ["components/ui/select.tsx", "select-item"],
    ];
    for (const [file, slot] of rows) {
      const classes = slotClasses(file, slot).split(/\s+/);
      // The pointer keeps the fill; the keyboard adds the ring, inset so the next row does not cover it.
      expect(classes, `${slot} keeps the pointer's fill`).toContain("focus:bg-dp-hover");
      expect(classes, `${slot} rings the keyboard's row`).toEqual(expect.arrayContaining(["focus-visible:ring-1", "focus-visible:ring-inset"]));
      // Never data-highlighted: Radix sets it on pointer move too.
      expect(classes.filter((c) => c.startsWith("data-highlighted:")), slot).toEqual([]);
      const alphas = focusRings(classes.join(" "), "accent");
      expect(alphas, `${slot} draws its ring in the accent`).toHaveLength(1);
      for (const [palette, selector] of Object.entries(PALETTES)) {
        const t = blockOf(selector);
        const surface = color(t["--dp-surface"]).rgb;
        const hover = color(t["--dp-hover"]);
        const lit = over(hover.rgb, hover.alpha, surface);
        expect(ringOn(t, "--dp-accent", alphas[0], lit), `${palette} ${slot} ring on its hover fill`).toBeGreaterThanOrEqual(3);
        expect(ringOn(t, "--dp-accent", alphas[0], surface), `${palette} ${slot} ring on the menu`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("never fades a focus ring in: no transition list names box-shadow, the property a ring is drawn with", () => {
    for (const [file, text] of Object.entries(SOURCES)) {
      if (PENDING.includes(file)) continue;
      expect(text.match(/transition-\[[^\]]*box-shadow[^\]]*\]|transition-shadow\b/g) ?? [], file).toEqual([]);
    }
  });

  it("draws the browser's own focus outline at the same /70, where a control has no ring of its own", () => {
    const base = /@apply border-border outline-ring\/(\d+);/.exec(readSource("index.css"));
    expect(base, "index.css sets the base outline colour").not.toBeNull();
    // --ring is the accent (index.css).
    expect(readSource("index.css")).toMatch(/--ring: var\(--dp-accent\);/);
    for (const [palette, selector] of Object.entries(PALETTES)) {
      const t = blockOf(selector);
      for (const ground of GROUNDS) {
        expect(ringOn(t, "--dp-accent", Number(base![1]) / 100, color(t[ground]).rgb), `${palette} outline on ${ground}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("gives a node's controls the house ring: Excalidraw's unlayered 1 px ring reverts to the utilities' layer", () => {
    const sheet = readSource("theme/excalidraw.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const excalidraw = readSource("../node_modules/@excalidraw/excalidraw/dist/prod/index.css");
    // What the rule has to beat: unlayered, so no utility outranks it, whatever its specificity.
    expect(excalidraw).toMatch(/\.excalidraw button:focus-visible[^{]*\{outline:transparent;box-shadow:0 0 0 1px var\(--color-brand-hover\)\}/);
    const rule = /(\.excalidraw \.excalidraw__embeddable-container\s+:is\([^{]*\):focus-visible)\s*\{([^}]*)\}/.exec(sheet);
    expect(rule, "theme/excalidraw.css hands a node's focused controls back").not.toBeNull();
    expect(rule![2].replace(/\s+/g, " ").trim()).toBe("outline: revert-layer; box-shadow: revert-layer;");
    // The controls a node holds: buttons, links, fields and the ARIA roles the live controls name (canvas/liveControls.ts).
    for (const control of ["button", "a[href]", "input", "textarea", "select", '[role="switch"]', '[role="checkbox"]', '[role="tab"]', '[role="combobox"]']) {
      expect(rule![1], control).toContain(control);
    }
  });

  it("gives a node's greyed buttons their own cursor, not Excalidraw's hand", () => {
    const sheet = readSource("theme/excalidraw.css").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(readSource("../node_modules/@excalidraw/excalidraw/dist/prod/index.css")).toContain(".excalidraw button{cursor:pointer;");
    expect(sheet).toMatch(/\.excalidraw \.excalidraw__embeddable-container button:is\(:disabled, \[aria-disabled="true"\]\)\s*\{\s*cursor: revert-layer;\s*\}/);
  });

  it("themes Excalidraw's \"Click to interact\" hint as a toast: the surface and the secondary ink, 13 px at 500 in Inter, no tracking", () => {
    const sheet = readSource("theme/excalidraw.css").replace(/\/\*[\s\S]*?\*\//g, "");
    const body = /\.excalidraw \.excalidraw__embeddable-container \.excalidraw__embeddable-hint\s*\{([^}]*)\}/.exec(sheet)?.[1] ?? "";
    expect(body, "the hint is restyled").not.toBe("");
    for (const line of ["background: var(--dp-surface)", "color: var(--dp-text-2)", "font-family: var(--font-sans)", "font-size: var(--text-ui)", "font-weight: 500", "letter-spacing: 0"]) {
      expect(body, line).toContain(line);
    }
    expect(body).not.toMatch(/font-weight:\s*[6-9]00|#000|#fff/);
  });

  it("keeps the design system's page on the value the code uses", () => {
    const doc = readSource("../docs/design-system.md");
    expect(doc).toContain("focus-visible:ring-dp-accent/70");
    expect(doc).not.toContain("ring-dp-accent/50");
  });
});

describe("hover and focus are found on tabs, toggle groups and the Edit panel's fields (audit 3 F-62)", () => {
  it("draws a line tab's underline at half under the pointer, and keeps the chosen tab's whole: its label alone steps too little to see", () => {
    const line = /const LINE =\s*"([^"]*)"/.exec(readSource("components/PanelTabs.tsx"))![1].split(/\s+/);
    expect(line).toEqual(expect.arrayContaining(["hover:text-dp-text", "hover:after:opacity-50", "data-active:hover:after:opacity-100"]));
    // Written in the keyboard's terms too: the ring stands off the label, an outline, whose gap is empty on glass.
    expect(line).toEqual(expect.arrayContaining(["focus-visible:outline-2", "focus-visible:outline-offset-2", "focus-visible:outline-dp-accent/70"]));
  });

  it("rings every toggle-group item for the keyboard: the zero-pixel readings of a group are its container, which draws nothing", () => {
    const toggle = readSource("components/ui/toggle.tsx");
    expect(focusRings(toggle, "accent")).toEqual([0.7]);
    expect(toggle).toContain("focus-visible:ring-2");
    // The item takes the toggle's classes (toggleVariants) and lifts itself above its neighbours so the ring is not covered.
    const item = readSource("components/ui/toggle-group.tsx");
    expect(item).toContain("toggleVariants({");
    expect(item).toContain("focus-visible:z-10");
    expect(item).not.toMatch(/focus-visible:(ring-0|outline-none|ring-transparent)/);
  });

  it("answers the pointer on every field and on the Edit panel's switch rows, like Settings' rows, and rings each for the keyboard", () => {
    const input = readSource("components/ui/input.tsx");
    expect(input).toContain(" hover:bg-dp-hover file:");
    expect(input, "a caller's own fill (an inline name field) survives focus").not.toContain("focus-visible:bg-transparent");
    expect(focusRings(input, "accent")).toEqual([0.7]);
    expect(input).toContain("transition-[color,background-color,border-color]");
    // Remote Control (canvas/TerminalEdit.tsx; the router's switch is the mission panel's, audit 3 D-3) once took QUIET_BOX alone,
    // which never answers the pointer. It and Autonomous are the panel's switch rows now: the row's fill answers the pointer, the switch rings the keyboard.
    const edit = readSource("canvas/TerminalEdit.tsx");
    expect(/export const SWITCH_ROW = "([^"]*)"/.exec(readSource("canvas/SwitchRow.tsx"))![1].split(/\s+/)).toEqual(expect.arrayContaining(["group/row", "hover:bg-dp-hover"]));
    expect(edit).toMatch(/<SwitchRow\s[^>]*label=\{t\.remoteControl\}/);
    expect(readSource("autonomy/AutonomousRow.tsx")).toContain("<SwitchRow ");
    expect(focusRings(readSource("components/ui/switch.tsx"), "accent")).toEqual([0.7]);
    expect(edit).not.toMatch(/className=\{QUIET_BOX\}/);
  });
});
