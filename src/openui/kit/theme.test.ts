import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PALETTES, type ThemeChoice } from "@/app/theme";
import { SYNTAX_HUES } from "@/studio/syntaxHues";
import { contrast } from "@/theme/colorMath";
import { cssBlock, readSource } from "@/theme/cssBlocks";
import { CHART_COLOURS, CHART_KEYS, KIT_COLOURS_UNUSED, kitTheme, STATUS_COLOURS } from "./theme";

/**
 * Card A3 of the OpenUI kit move: the kit's own look comes from the palette's
 * tokens alone. These tests hold that by construction: every colour the kit
 * paints with is mapped to a `--dp-*` token (so `legibility.test.ts`, which
 * measures those inks, covers it), the sheets in use carry no stray selector or
 * colour, and the chart colours tell apart.
 */

const CHOICES = Object.keys(PALETTES) as ThemeChoice[];
const STYLES = join(process.cwd(), "node_modules/@openuidev/react-ui/dist/layered/styles");
const read = (sheet: string) => readFileSync(join(STYLES, `${sheet}.css`), "utf8");
const kitCss = readSource("openui/kit/kit.css");
const tokens = readSource("theme/tokens.css");
const BLOCKS: Record<ThemeChoice, string> = {
  calm: ':root[data-palette="calm"]',
  expressive: ':root, :root[data-palette="expressive"]',
};
// Parsed once per palette: the stylesheet is long, and a test that parses it per colour times out under load.
const parsed = new Map<ThemeChoice, Record<string, string>>();
const block = (choice: ThemeChoice) => {
  if (!parsed.has(choice)) parsed.set(choice, cssBlock(tokens, BLOCKS[choice]));
  return parsed.get(choice)!;
};

/** The sheets kit.css imports, by name. */
const SHEETS = [...kitCss.matchAll(/@import "@openuidev\/react-ui\/layered\/styles\/(\w+)\.css";/g)].map((m) => m[1]);
const sheetText = (sheet: string) => read(sheet).replace(/\/\*[\s\S]*?\*\//g, "");

/** The kit's own name for a theme key, as its ThemeProvider writes it (`textNeutralPrimary` → `text-neutral-primary`). */
const kebab = (key: string) =>
  key
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z])/g, "$1-$2")
    .replace(/([a-z])(\d)/g, "$1-$2")
    .toLowerCase();

/** The kit's defaults sheet: every variable it knows, with the value it would have. Never loaded; read here to tell colours from the rest. */
const defaults = new Map<string, string>();
for (const m of read("openui-defaults").matchAll(/--openui-([a-z0-9-]+):\s*([^;]+);/g)) if (!defaults.has(m[1])) defaults.set(m[1], m[2].trim());
const isColour = (value: string | undefined) => /^(oklch|oklab|rgb|hsl|#|color-mix|white|black)/.test(value ?? "");

const themes = CHOICES.flatMap((choice) => (["normal", "compact"] as const).map((density) => ({ choice, density, theme: kitTheme(choice, density) as Record<string, unknown> })));

describe("the sheets of the kit that dummyPlane imports", () => {
  it("are the layered per-component sheets of the kept components, never the kit's defaults or its index", () => {
    expect(SHEETS.length).toBeGreaterThan(25);
    expect(SHEETS).not.toContain("openui-defaults");
    expect(SHEETS).not.toContain("index");
    expect(kitCss.split("\n").filter((line) => line.startsWith("@import") && /styles\/index\.css|defaults\.css/.test(line))).toEqual([]);
    // The sheets of what is removed: forms, the carousel, pictures from URLs, chat.
    const removed = ["input", "select", "slider", "textArea", "formControl", "label", "chips", "radioGroup", "switchGroup", "checkBoxGroup", "optionCards", "datePicker", "calendar", "editableTable", "carousel", "imageBlock", "imageGallery", "imageText", "imageTextLarge", "visualCardBlock", "agentInterface", "toolCall"];
    expect(SHEETS.filter((sheet) => removed.includes(sheet))).toEqual([]);
    for (const sheet of SHEETS) expect(() => read(sheet), sheet).not.toThrow();
  });

  it("hold no :root, html, body or * selector: the kit never reaches past its own components", () => {
    for (const sheet of SHEETS) {
      for (const [, prelude] of sheetText(sheet).matchAll(/([^{}]+)\{/g)) {
        if (prelude.trim().startsWith("@")) continue;
        for (const selector of prelude.split(",").map((s) => s.trim())) {
          expect(selector, `${sheet}: ${selector}`).not.toMatch(/^(:root|html|body|\*)([\s>+~:.[#]|$)/);
        }
      }
    }
  });

  it("paint with a colour literal in two places only, each looked at: a scrim over a card's picture, and a gradient's mask", () => {
    const found = new Map<string, string[]>();
    for (const sheet of SHEETS) {
      for (const rule of sheetText(sheet).matchAll(/\{([^{}]*)\}/g)) {
        for (const literal of rule[1].matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)|oklch\([^)]*\)|(?<![-\w])(?:white|black)(?![-\w])/g)) {
          // Fully transparent is no paint.
          if (/^rgba?\(0,\s*0,\s*0,\s*0\)$/.test(literal[0])) continue;
          found.set(literal[0], [...(found.get(literal[0]) ?? []), sheet]);
        }
      }
    }
    // contextCardBlock: a 40 % scrim behind a tag over a card's picture (pictures from URLs are not shown, so the variant never draws);
    // shared: #000 only in `mask-image` gradients of the card blocks' carousel edge, which show nothing of their own.
    expect(Object.fromEntries([...found].map(([literal, sheets]) => [literal, [...new Set(sheets)].sort()]))).toEqual({
      "rgba(0,0,0,.4)": ["contextCardBlock"],
      "#000": ["shared"],
    });
  });

  it("use variables the theme sets, or that stay at a kit default for a reason: not a colour, or nothing draws with it", () => {
    const mapped = new Set(Object.keys(kitTheme("calm")).map(kebab));
    const used = new Set<string>();
    for (const sheet of SHEETS) for (const m of sheetText(sheet).matchAll(/var\(--openui-([a-z0-9-]+)/g)) used.add(m[1]);
    // Left at the kit's value, and not a colour: the spacing scale (the compact theme scales it), the radius ends, letter spacing,
    // and the two card gaps components set themselves.
    const notColour = /^(space-.*|radius-(none|full)|.*-letter-spacing|medium-card-gap|small-card-gap)$/;
    const stray = [...used].filter((name) => !mapped.has(name) && !KIT_COLOURS_UNUSED.includes(name) && !notColour.test(name));
    expect(stray).toEqual([]);
    for (const name of used) if (notColour.test(name) && defaults.has(name)) expect(isColour(defaults.get(name)), name).toBe(false);
  });

  it("are placed in the layer between Tailwind's base and components, where the app's own rules beat them", () => {
    const index = readSource("index.css");
    expect(index.trimStart().startsWith("@layer theme, base, openui, components, utilities;")).toBe(true);
    for (const sheet of SHEETS) expect(sheetText(sheet).trimStart().startsWith("@layer openui"), sheet).toBe(true);
    expect(kitCss).toMatch(/@layer openui \{/);
  });
});

describe("the theme the kit is given", () => {
  it("sets only names the kit knows, in both palettes and both densities", () => {
    for (const { choice, density, theme } of themes) {
      for (const key of Object.keys(theme)) {
        expect(defaults.has(kebab(key)) || (CHART_KEYS as readonly string[]).includes(key), `${choice} ${density}: ${key}`).toBe(true);
      }
    }
  });

  it("writes every colour of the kit as a --dp token, or a mix of them: no literal", () => {
    for (const { choice, density, theme } of themes) {
      for (const [key, value] of Object.entries(theme)) {
        if ((CHART_KEYS as readonly string[]).includes(key) || typeof value !== "string") continue;
        expect(value, `${choice} ${density}: ${key}`).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|oklch\(/);
        if (isColour(defaults.get(kebab(key)))) expect(value, `${choice} ${density}: ${key}`).toMatch(/var\(--dp-[a-z0-9-]+\)/);
        // A mix names only palette tokens.
        for (const inner of value.matchAll(/var\((--[a-z0-9-]+)\)/g)) expect(inner[1], `${key}: ${value}`).toMatch(/^--(dp-|font-)/);
      }
    }
  });

  it("refers only to tokens each palette defines", () => {
    for (const choice of CHOICES) {
      const palette = block(choice);
      for (const [key, value] of Object.entries(kitTheme(choice))) {
        if (typeof value !== "string") continue;
        for (const inner of value.matchAll(/var\((--dp-[a-z0-9-]+)\)/g)) expect(palette[inner[1]], `${choice} ${key}: ${inner[1]}`).toBeTruthy();
      }
    }
  });

  it("writes whole font shorthands: reading text 13, meta 12, headings at 500, numbers and code in mono", () => {
    const t = kitTheme("calm") as Record<string, string>;
    expect(t.textBodyDefault).toBe("400 13px/1.5 var(--font-sans)");
    expect(t.textBodySm).toMatch(/^400 12px\//);
    expect(t.textBodyDefaultHeavy).toMatch(/^500 13px\//);
    for (const key of Object.keys(t).filter((k) => /^textHeading[A-Z]/.test(k) && !k.endsWith("LetterSpacing"))) expect(t[key], key).toMatch(/^500 \d+px\/[\d.]+ var\(--font-sans\)$/);
    for (const key of Object.keys(t).filter((k) => /^text(Numbers|Code)/.test(k))) expect(t[key], key).toContain("var(--font-mono)");
    for (const key of Object.keys(t).filter((k) => /^text(Body|Label)/.test(k) && !k.endsWith("LetterSpacing"))) expect(t[key], key).toContain("var(--font-sans)");
    expect(t.fontNumbers).toBe("var(--font-mono)");
    // No face of the kit's own survives.
    for (const value of Object.values(t).filter((value) => typeof value === "string")) expect(value).not.toMatch(/Inter"|SFMono|Menlo|Consolas/);
  });

  it("draws without a shadow, and with the radii the app uses", () => {
    const t = kitTheme("expressive") as Record<string, string>;
    for (const key of ["shadow0", "shadowS", "shadowM", "shadowL", "shadowXl", "shadow2xl", "shadow3xl"]) expect(t[key]).toBe("none");
    expect([t.radiusS, t.radiusM, t.radiusL, t.radiusXl]).toEqual(["4px", "6px", "8px", "12px"]);
  });

  it("takes every size one step down in a compact surface, and the spacing to 75 %", () => {
    for (const choice of CHOICES) {
      const normal = kitTheme(choice) as Record<string, string>;
      const compact = kitTheme(choice, "compact") as Record<string, string>;
      const px = (value: string) => Number(/(\d+)px/.exec(value)![1]);
      for (const key of Object.keys(normal).filter((k) => /^text(Body|Label|Numbers|Heading|NumbersHeading|Code)[A-Za-z]*$/.test(k) && !k.endsWith("LetterSpacing"))) {
        expect(px(compact[key]), `${choice} ${key}`).toBeLessThan(px(normal[key]));
      }
      expect(compact.textBodyDefault).toMatch(/^400 12px\//);
      expect(normal.spaceM).toBeUndefined();
      expect(compact.spaceM).toBe("9px");
      expect(compact.spaceXl).toBe("18px");
    }
  });
});

describe("the chart colours", () => {
  /** What the kit's `getDistributedColors` picks for `count` series from the middle of the array (paletteUtils.ts). */
  function centred(colours: readonly string[], count: number): string[] {
    const n = colours.length;
    const mid = Math.floor(n / 2);
    const wrap = (i: number) => colours[((i % n) + n) % n];
    if (count === 1) return [colours[mid]];
    if (count === 2) return [colours[Math.max(mid - 1, 0)], colours[Math.min(mid + 1, n - 1)]];
    const offset = Math.floor((count - 1) / 2);
    return Array.from({ length: count }, (_, i) => wrap(mid + (i - offset)));
  }
  const inOrder = (colours: readonly string[], count: number) => colours.slice(0, count);

  it("are one array of seven for every chart type, in each palette's theme", () => {
    for (const choice of CHOICES) {
      const t = kitTheme(choice) as Record<string, string[]>;
      for (const key of CHART_KEYS) expect(t[key], `${choice} ${key}`).toEqual([...CHART_COLOURS[choice]]);
      expect(CHART_COLOURS[choice]).toHaveLength(7);
      // A single series is the palette's ink, as every other mark of the app.
      expect(CHART_COLOURS[choice][3]).toBe(PALETTES[choice].accent.toUpperCase());
      expect(block(choice)["--dp-accent-ink"].toUpperCase()).toBe(CHART_COLOURS[choice][3]);
    }
  });

  it("tell apart for one to six series, whichever way the kit picks: 15 ΔE2000 or more, 3:1 or more on the surface", () => {
    for (const choice of CHOICES) {
      const surface = block(choice)["--dp-surface"];
      for (const [picker, pick] of [["from the middle", centred], ["in order", inOrder]] as const) {
        for (let count = 1; count <= 6; count++) {
          const colours = pick(CHART_COLOURS[choice], count);
          expect(colours).toHaveLength(count);
          for (const colour of colours) expect(contrast(colour, surface), `${choice} ${picker} ${count}: ${colour} on the surface`).toBeGreaterThanOrEqual(3);
          for (let a = 0; a < count; a++) {
            for (let b = a + 1; b < count; b++) expect(deltaE2000(colours[a], colours[b]), `${choice} ${picker} ${count}: ${colours[a]} and ${colours[b]}`).toBeGreaterThanOrEqual(15);
          }
        }
      }
    }
  });

  it("are no status hue: not green, red or yellow of the syntax hues, and not near the ok, wait or danger ink", () => {
    for (const choice of CHOICES) {
      const palette = block(choice);
      for (const colour of CHART_COLOURS[choice]) {
        for (const status of [SYNTAX_HUES[choice].green, SYNTAX_HUES[choice].red, SYNTAX_HUES[choice].yellow]) expect(colour.toUpperCase(), choice).not.toBe(status.toUpperCase());
        for (const token of ["--dp-ok", "--dp-wait", "--dp-danger"]) expect(deltaE2000(colour, palette[token]), `${choice} ${colour} near ${token}`).toBeGreaterThanOrEqual(12);
      }
    }
  });

  it("have two strong hues for two series: the second and the fourth entries, the palette's own", () => {
    for (const choice of CHOICES) {
      const [, , s2, , s4] = CHART_COLOURS[choice];
      expect(deltaE2000(s2, s4), choice).toBeGreaterThanOrEqual(25);
      for (const colour of [s2, s4]) expect(contrast(colour, block(choice)["--dp-surface"]), choice).toBeGreaterThanOrEqual(4.5);
    }
  });
});

/** CIE ΔE 2000 between two opaque `#RRGGBB` colours (Sharma, Wu and Dalal's reference formulation). */
function deltaE2000(a: string, b: string): number {
  const lab = (hex: string): [number, number, number] => {
    const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const [r, g, bl] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
    const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * bl) / 0.95047;
    const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * bl;
    const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * bl) / 1.08883;
    const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
    return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
  };
  const [L1, a1, b1] = lab(a);
  const [L2, a2, b2] = lab(b);
  const rad = (d: number) => (d * Math.PI) / 180;
  const deg = (r: number) => (r * 180) / Math.PI;
  const Cb = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const hue = (y: number, x: number) => (y === 0 && x === 0 ? 0 : (deg(Math.atan2(y, x)) + 360) % 360);
  const h1p = hue(b1, a1p);
  const h2p = hue(b2, a2p);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin(rad(dhp / 2));
  const Lbp = (L1 + L2) / 2;
  const Cbp = (C1p + C2p) / 2;
  let hbp = h1p + h2p;
  if (C1p * C2p !== 0) hbp = Math.abs(h1p - h2p) <= 180 ? (h1p + h2p) / 2 : (h1p + h2p + (h1p + h2p < 360 ? 360 : -360)) / 2;
  const T = 1 - 0.17 * Math.cos(rad(hbp - 30)) + 0.24 * Math.cos(rad(2 * hbp)) + 0.32 * Math.cos(rad(3 * hbp + 6)) - 0.2 * Math.cos(rad(4 * hbp - 63));
  const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
  const Rc = 2 * Math.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7));
  const Sl = 1 + (0.015 * (Lbp - 50) ** 2) / Math.sqrt(20 + (Lbp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbp;
  const Sh = 1 + 0.015 * Cbp * T;
  const Rt = -Math.sin(rad(2 * dTheta)) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}

describe("deltaE2000 (the helper above)", () => {
  it("matches published values of Sharma, Wu and Dalal's test data and is 0 for the same colour", () => {
    expect(deltaE2000("#173F32", "#173F32")).toBe(0);
    // Lab (50, 2.6772, -79.7751) and (50, 0, -82.7485) are 2.0425 apart; sRGB approximations of them stay within a unit of that scale.
    expect(deltaE2000("#000000", "#FFFFFF")).toBeGreaterThan(95);
    expect(deltaE2000("#FF0000", "#FF0001")).toBeLessThan(0.1);
    // Ordered like the eye: a near-neighbour is closer than a different hue.
    expect(deltaE2000("#316390", "#3A6B98")).toBeLessThan(deltaE2000("#316390", "#864D6E"));
  });
});

describe("a headline figure", () => {
  it("is drawn large in the sans, with proportional figures, smaller in the compact theme; the text beside it stays 12", () => {
    expect(kitCss).toMatch(/\.dp-stat-value \{\s*font: var\(--dp-out-figure\);/);
    expect(kitCss).toMatch(/\[data-openui\] \{[^}]*--dp-out-figure: 600 26px\/1\.1 var\(--font-sans\);/);
    expect(kitCss).toMatch(/\[data-openui\]\[data-compact\] \{[^}]*--dp-out-figure: 600 18px\/1\.15 var\(--font-sans\);/);
    const normal = kitTheme("calm") as Record<string, string>;
    expect(normal.textBodySm).toMatch(/^400 12px\//);
    expect(normal.textNumbersSm).toMatch(/^400 12px\//);
  });
});

describe("a table's head", () => {
  it("sticks to the output's scroll: the container lets it overflow and draws no box, and the head has a line, and a ground while rows pass under it", () => {
    expect(kitCss).toMatch(/\.dp-table-container \{\s*overflow: visible;\s*border: 0;\s*border-radius: 0;\s*\}/);
    expect(kitCss).toMatch(/\.dp-table-container \.openui-table-head \{\s*position: sticky;\s*top: 0;[^}]*?background-color: transparent;\s*container-type: scroll-state;[^}]*?box-shadow: inset 0 -1px 0 var\(--dp-line-strong\);/);
    // Clear at rest: its ground is drawn only while it is stuck.
    expect(kitCss).toMatch(/@container scroll-state\(stuck: top\) \{\s*\.dp-table-container \.openui-table-head::before \{\s*background-color: var\(--dp-sticky-ground, var\(--dp-surface\)\);/);
    // In a Card it takes the card's ground.
    expect(kitCss).toMatch(/--dp-sticky-ground: var\(--dp-card\);/);
  });

  it("keeps its sticky head in every palette: no rule turns it static, and its ground is opaque in the panes and the cards", () => {
    expect(kitCss).not.toMatch(/openui-table-head \{\s*position: static;/);
    const indexCss = readSource("index.css");
    // Glass or not, a pane's sticky ground is the opaque solid one, so rows passing under the head never show through it.
    expect(indexCss).toMatch(/--dp-sticky-ground: var\(--dp-glass-solid\);/);
    expect(indexCss).toMatch(/:root\[data-palette\] \.openui-card\.openui-card-card \{\s*--dp-sticky-ground: var\(--dp-glass-solid\);\s*\}/);
  });
});

describe("an accordion's title", () => {
  it("starts each of its lines at the left: a button centres its words", () => {
    expect(kitCss).toMatch(/\.openui-accordion-clear \.openui-accordion-trigger,[^{]*\{[^}]*text-align: left;/);
  });
});

describe("the status colours of a chart", () => {
  it("are the palette's own inks: ok, wait, danger, the accent's ink and the third text ink, each 3:1 or more on the surface", () => {
    for (const choice of CHOICES) {
      const palette = block(choice);
      const wanted = { success: palette["--dp-ok"], warning: palette["--dp-wait"], danger: palette["--dp-danger"], info: palette["--dp-accent-ink"], neutral: palette["--dp-text-3"] };
      for (const [tone, ink] of Object.entries(wanted)) {
        expect(STATUS_COLOURS[choice][tone as keyof (typeof STATUS_COLOURS)[ThemeChoice]].toUpperCase(), `${choice} ${tone}`).toBe(ink.toUpperCase());
        expect(contrast(ink, palette["--dp-surface"]), `${choice} ${tone}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("tell success, warning and danger apart: 15 ΔE2000 or more", () => {
    for (const choice of CHOICES) {
      const { success, warning, danger } = STATUS_COLOURS[choice];
      for (const [a, b] of [[success, warning], [success, danger], [warning, danger]]) expect(deltaE2000(a, b), `${choice} ${a} ${b}`).toBeGreaterThanOrEqual(15);
    }
  });
});
