import { describe, expect, it } from "vitest";
import { blend, contrast, luminance } from "./colorMath";
import { cssBlock, readSource } from "./cssBlocks";
import {
  CALM_GLASS,
  clampFrost,
  clampOpacity,
  clampTerminalOpacity,
  DEFAULT_TERMINAL_OPACITY,
  dimFor,
  TERMINAL_OPACITY_MAX,
  TERMINAL_OPACITY_MIN,
  TERMINAL_OPACITY_VAR,
  DEFAULT_GLASS_FROST,
  DEFAULT_GLASS_OPACITY,
  EXPRESSIVE_GLASS,
  GLASS_FROST_MAX,
  GLASS_LOOK_VARS,
  GLASS_OPACITY_MAX,
  GLASS_OPACITY_MIN,
  GLASS_SCHEMES,
  GLASS_VARS,
  glassLook,
  LIFTED_ROLES,
  MARK_TOKENS,
  mirroredLook,
  OPACITY_STEPS,
  PAGE_VARS,
  pageOpacity,
  paletteLook,
  terminalOpacityFor,
} from "./glass";

const css = readSource("theme/tokens.css");
const SELECTORS = { calm: ':root[data-palette="calm"]', expressive: ':root, :root[data-palette="expressive"]' } as const;
type Palette = keyof typeof SELECTORS;
const PALETTE_IDS = Object.keys(SELECTORS) as Palette[];
/** A palette's tokens as the page reads them: the shared block, then the palette's own over it. */
const tokensOf = (palette: Palette) => ({ ...cssBlock(css, ":root"), ...cssBlock(css, SELECTORS[palette]) });
const tokens = tokensOf("expressive");
/** Every Opacity the slider offers. */
const OPACITIES = OPACITY_STEPS;
const COLOR = /^(#[0-9A-F]{6}|rgba\(\d{1,3},\d{1,3},\d{1,3},[\d.]+\))$/;
/** Expressive's glass over a picture, at its Dim floor. */
const look = (opacity: number, frost = DEFAULT_GLASS_FROST, dim = EXPRESSIVE_GLASS.dimMin) => glassLook(frost, opacity, dim);
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(",");

describe("the ranges", () => {
  it("holds an opacity to 0.55-1 in two decimals, and anything that is no number to the default", () => {
    expect([clampOpacity(0), clampOpacity(3), clampOpacity(0.5), clampOpacity(0.55 - 1e-12), clampOpacity(0.35000000000000003 + 0.25), clampOpacity(0.97)]).toEqual([0.55, 1, 0.55, 0.55, 0.6, 0.97]);
    expect([clampOpacity(Number.NaN), clampOpacity("0.7"), clampOpacity(undefined), clampOpacity(Number.POSITIVE_INFINITY)]).toEqual([0.6, 0.6, 0.6, 0.6]);
    expect([GLASS_OPACITY_MIN, GLASS_OPACITY_MAX, DEFAULT_GLASS_OPACITY]).toEqual([0.55, 1, 0.6]);
    expect(OPACITY_STEPS).toEqual([0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1]);
  });

  it("holds a terminal's opacity to 0.50-1 in two decimals, 0.85 by default, and each palette to its floor", () => {
    expect([clampTerminalOpacity(0), clampTerminalOpacity(2), clampTerminalOpacity(0.7), clampTerminalOpacity(0.5 - 1e-12)]).toEqual([0.5, 1, 0.7, 0.5]);
    expect([clampTerminalOpacity(Number.NaN), clampTerminalOpacity("0.9"), clampTerminalOpacity(undefined)]).toEqual([0.85, 0.85, 0.85]);
    expect([TERMINAL_OPACITY_MIN, TERMINAL_OPACITY_MAX, DEFAULT_TERMINAL_OPACITY, TERMINAL_OPACITY_VAR]).toEqual([0.5, 1, 0.85, "--dp-terminal-opacity"]);
    expect(tokens[TERMINAL_OPACITY_VAR]).toBe(String(DEFAULT_TERMINAL_OPACITY));
    expect([EXPRESSIVE_GLASS.terminalOpacityMin, CALM_GLASS.terminalOpacityMin]).toEqual([0.5, 0.85]);
    expect([terminalOpacityFor("expressive", 0.5), terminalOpacityFor("calm", 0.5), terminalOpacityFor("calm", 0.9)]).toEqual([0.5, 0.85, 0.9]);
  });

  it("holds a picture's Dim to each palette's floor: Expressive's 45 %, Calm's 55 %", () => {
    expect([EXPRESSIVE_GLASS.dimMin, CALM_GLASS.dimMin]).toEqual([0.45, 0.55]);
    expect([dimFor("expressive", 0.4), dimFor("expressive", 0.5), dimFor("calm", 0.5), dimFor("calm", 0.7)]).toEqual([0.45, 0.5, 0.55, 0.7]);
  });

  it("holds a frost to 0-40 px, whole, and anything that is no number to the default", () => {
    expect([clampFrost(-3), clampFrost(99), clampFrost(12.4), clampFrost(12.5)]).toEqual([0, 40, 12, 13]);
    expect([clampFrost(Number.NaN), clampFrost("8"), clampFrost(undefined)]).toEqual([20, 20, 20]);
    expect([GLASS_FROST_MAX, DEFAULT_GLASS_FROST]).toEqual([40, 20]);
  });
});

describe("the pane", () => {
  it("is the tokens' own at the defaults in each palette: 20 px of frost, 60 % of tint", () => {
    for (const palette of PALETTE_IDS) {
      const t = tokensOf(palette);
      const { vars } = paletteLook(palette, DEFAULT_GLASS_FROST, DEFAULT_GLASS_OPACITY, true);
      for (const name of ["--dp-glass-opacity", "--dp-glass-frost", "--dp-glass-pane", "--dp-glass-solid", "--dp-glass-blur", "--dp-glass-blur-node"] as const) {
        expect(vars[name], `${palette} ${name}`).toBe(t[name]);
      }
    }
  });

  it("blurs by the frost, a node's by 0.6 of it, a group's by half, and not at all at 0: the string none", () => {
    expect(look(0.6, 0).vars).toMatchObject({ "--dp-glass-frost": "0px", "--dp-glass-blur": "none", "--dp-glass-blur-node": "none", "--dp-glass-group-blur": "none" });
    expect(look(0.6, 1).vars).toMatchObject({ "--dp-glass-blur": "blur(1px) saturate(1.5)", "--dp-glass-blur-node": "blur(1px) saturate(1.3)" });
    expect(look(0.6, 40).vars).toMatchObject({ "--dp-glass-blur": "blur(40px) saturate(1.5)", "--dp-glass-blur-node": "blur(24px) saturate(1.3)", "--dp-glass-group-blur": "blur(20px) saturate(1.4)" });
    expect(look(0.6, 99).vars["--dp-glass-frost"]).toBe("40px");
  });

  it("tints by the opacity, and rounds the solid the way the browser composes the pane over the canvas", () => {
    expect(look(0.55).vars).toMatchObject({ "--dp-glass-opacity": "0.55", "--dp-glass-pane": "rgba(20,22,29,0.55)", "--dp-glass-solid": "#11131A" });
    // Under the floor is the floor.
    expect(look(0.2).vars["--dp-glass-pane"]).toBe("rgba(20,22,29,0.55)");
    expect(look(0.95).vars).toMatchObject({ "--dp-glass-opacity": "0.95", "--dp-glass-pane": "rgba(20,22,29,0.95)", "--dp-glass-solid": "#14161D" });
    // 100 %: solid panes, the pane's own color.
    expect(look(1).vars).toMatchObject({ "--dp-glass-opacity": "1", "--dp-glass-pane": "rgba(20,22,29,1)", "--dp-glass-solid": "#14161D" });
    expect(look(0.85).vars["--dp-glass-solid"]).toBe("#13151C");
    expect(paletteLook("calm", 20, 1, true).vars).toMatchObject({ "--dp-glass-pane": "rgba(247,242,232,1)", "--dp-glass-solid": "#F7F2E8" });
    for (const opacity of OPACITIES) {
      expect(contrast(look(opacity).vars["--dp-glass-solid"], blend(EXPRESSIVE_GLASS.canvas, "#141620", opacity)), `${opacity}`).toBeGreaterThan(1);
    }
  });

  it("writes exactly the tokens it declares, each as a color or a length the page can read, and the same ones every time", () => {
    for (const palette of PALETTE_IDS) {
      for (const plain of [true, false]) {
        for (const opacity of OPACITIES) {
          const { vars } = paletteLook(palette, 20, opacity, plain);
          expect(Object.keys(vars).sort()).toEqual([...GLASS_VARS].sort());
          for (const name of GLASS_LOOK_VARS) {
            if (name === "--dp-glass-hover-alpha") expect(vars[name], name).toMatch(/^[\d.]+$/);
            else expect(vars[name], name).toMatch(COLOR);
          }
        }
      }
    }
    expect(look(0.6)).toBe(look(0.6));
    expect(mirroredLook(look(0.6))).toEqual(Object.fromEntries(GLASS_LOOK_VARS.map((name) => [name, look(0.6).vars[name]])));
    // What first-paint.js works out itself is not mirrored.
    expect(Object.keys(mirroredLook(look(0.6)))).not.toContain("--dp-glass-pane");
  });
});

describe("a page: a pane that fills the window", () => {
  it("lets about a third of what a bar lets through, 86 % at the default, and still follows the slider from end to end", () => {
    expect(OPACITIES.map(pageOpacity)).toEqual([0.84, 0.86, 0.88, 0.9, 0.91, 0.93, 0.95, 0.97, 0.98, 1]);
    expect(pageOpacity(DEFAULT_GLASS_OPACITY)).toBe(0.86);
    // Still glass at its least: over a white picture the two ends of the slider are told apart by more than a hover is.
    const over = (opacity: number) => blend(blend("#FFFFFF", EXPRESSIVE_GLASS.canvas, EXPRESSIVE_GLASS.dimMin), "#14161D", pageOpacity(opacity));
    expect(contrast(over(GLASS_OPACITY_MIN), over(GLASS_OPACITY_MAX))).toBeGreaterThan(1.2);
  });

  it("starts from the same panes in tokens.css, and holds what the panes hold until the look is written", () => {
    for (const palette of PALETTE_IDS) {
      const t = tokensOf(palette);
      const { vars } = paletteLook(palette, DEFAULT_GLASS_FROST, pageOpacity(DEFAULT_GLASS_OPACITY), true);
      for (const [name, from] of Object.entries(PAGE_VARS)) expect(t[name], `${palette} ${name}`).toBe(["--dp-page-pane", "--dp-page-solid"].includes(name) ? vars[from] : `var(${from})`);
    }
  });
});

describe("the constants it starts from are the tokens'", () => {
  it("names each palette's canvas, ink, pane's color, lifted roles, marks, tints and boundary as tokens.css writes them", () => {
    expect(GLASS_SCHEMES).toEqual({ calm: CALM_GLASS, expressive: EXPRESSIVE_GLASS });
    for (const palette of PALETTE_IDS) {
      const scheme = GLASS_SCHEMES[palette];
      const t = tokensOf(palette);
      expect(scheme.canvas, palette).toBe(t["--dp-canvas"]);
      expect(scheme.ink, palette).toBe(t["--dp-text"]);
      expect(t["--dp-glass-pane"], palette).toBe(`rgba(${scheme.pane.join(",")},${DEFAULT_GLASS_OPACITY})`);
      for (const [role, value] of Object.entries(scheme.roles)) expect(t[role], `${palette} ${role}`).toBe(value);
      for (const [mark, value] of Object.entries(scheme.marks)) expect(t[mark], `${palette} ${mark}`).toBe(value);
      for (const [token, alpha] of Object.entries(scheme.tints)) expect(t[token], `${palette} ${token}`).toBe(`rgba(${rgb(scheme.ink)},${alpha})`);
      expect(t["--dp-line-strong"], palette).toBe(`rgba(${rgb(scheme.ink)},${scheme.lineStrong})`);
      expect(t["--dp-field-edge"], palette).toBe(`rgba(${rgb(scheme.ink)},${scheme.fieldEdge})`);
      expect(t["--dp-field-edge-hover"], palette).toBe(paletteLook(palette, DEFAULT_GLASS_FROST, DEFAULT_GLASS_OPACITY, true).vars["--dp-field-edge-hover"]);
      expect(cssBlock(css, ":root")["--dp-danger-on-soft"]).toBe(`color-mix(in srgb, var(--dp-danger) ${scheme.dangerOnSoft * 100}%, var(--dp-accent-ink))`);
      expect(t["--dp-glass-hover-alpha"], palette).toBe(String(scheme.tints["--dp-glass-hover"]));
      expect(t["--dp-glass-hover-tone"], palette).toBe(scheme.ink);
    }
    // Their worst pictures: white under the dark one's ink, black under the light one's.
    expect([EXPRESSIVE_GLASS.picture, CALM_GLASS.picture]).toEqual(["#FFFFFF", "#000000"]);
  });

  it("is the palette's own look on a plain background, at every opacity: the tints at full strength, no role lifted, the boundary as written", () => {
    for (const palette of PALETTE_IDS) {
      const scheme = GLASS_SCHEMES[palette];
      for (const opacity of OPACITIES) {
        const { vars, strength, selection, short } = paletteLook(palette, 20, opacity, true);
        expect([strength, selection, short], `${palette} at ${opacity}`).toEqual([1, 1, []]);
        for (const role of LIFTED_ROLES) expect(vars[role], `${palette} ${role} at ${opacity}`).toBe(scheme.roles[role]);
        for (const [token, alpha] of Object.entries(scheme.tints)) expect(vars[token as keyof typeof vars], `${palette} ${token} at ${opacity}`).toBe(`rgba(${rgb(scheme.ink)},${alpha})`);
        expect(vars["--dp-line-strong"], palette).toBe(tokensOf(palette)["--dp-line-strong"]);
        expect(vars["--dp-field-edge"], palette).toBe(tokensOf(palette)["--dp-field-edge"]);
      }
    }
  });

  it("is today's look where the pane is dense over a picture: from 85 % up in Expressive, at 95 % and up in Calm", () => {
    for (const [palette, from] of [["expressive", 0.85], ["calm", 0.95]] as const) {
      const scheme = GLASS_SCHEMES[palette];
      for (const opacity of OPACITIES.filter((o) => o >= from)) {
        const { vars, strength } = paletteLook(palette, 20, opacity, false);
        expect(strength, `${palette} at ${opacity}`).toBe(1);
        for (const role of LIFTED_ROLES) expect(vars[role], `${palette} ${role} at ${opacity}`).toBe(scheme.roles[role]);
      }
    }
  });
});

describe("the legibility it holds over the worst picture (legibility.test.ts composes the same through the page's own tokens)", () => {
  /** A ground with a token's rgba over it. */
  const over = (ground: string, value: string) => {
    const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(value)!;
    return blend(ground, "#" + m.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, "0")).join(""), Number(m[4]));
  };

  for (const palette of PALETTE_IDS) {
    const scheme = GLASS_SCHEMES[palette];
    const worst = blend(scheme.picture, scheme.canvas, scheme.dimMin);

    it(`${palette}: reads every lifted role at 4.5:1, the boundary and the marks at 3:1, on the bare pane at each opacity, with nothing short`, () => {
      for (const opacity of OPACITIES) {
        const { vars, short } = paletteLook(palette, 20, opacity, false);
        const pane = over(worst, vars["--dp-glass-pane"]);
        expect(short, `${opacity}`).toEqual([]);
        for (const role of LIFTED_ROLES) expect(contrast(vars[role], pane), `${role} at ${opacity}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(scheme.ink, pane), `text at ${opacity}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(over(pane, vars["--dp-line-strong"]), pane), `boundary at ${opacity}`).toBeGreaterThanOrEqual(3);
        for (const mark of MARK_TOKENS) expect(contrast(scheme.marks[mark], pane), `${mark} at ${opacity}`).toBeGreaterThanOrEqual(3);
      }
    });

    it(`${palette}: tells cards, hovers, fields, a selected row and a selected tab from their pane over the canvas alone, at every opacity: the ink's veils, never the canvas's`, () => {
      for (const opacity of OPACITIES) {
        const { vars, strength, selection } = paletteLook(palette, 20, opacity, false);
        expect([strength > 0, selection > 0], `ink veils at ${opacity}`).toEqual([true, true]);
        const pane = over(scheme.canvas, vars["--dp-glass-pane"]);
        for (const tint of ["--dp-glass-inner-2", "--dp-glass-hover", "--dp-glass-field"] as const) {
          expect(contrast(over(pane, vars[tint]), pane), `${tint} at ${opacity}`).toBeGreaterThanOrEqual(1.05);
        }
        expect(contrast(over(pane, vars["--dp-glass-soft"]), pane), `soft at ${opacity}`).toBeGreaterThanOrEqual(1.1);
      }
    });

    it(`${palette}: lifts the quieter inks toward the ink, never past it`, () => {
      for (const role of LIFTED_ROLES) {
        for (const opacity of OPACITIES) {
          const lifted = paletteLook(palette, 20, opacity, false).vars[role];
          // Toward the ink: the lifted role is never further from it than the palette's own.
          expect(contrast(lifted, scheme.ink), `${role} at ${opacity}`).toBeLessThanOrEqual(contrast(scheme.roles[role], scheme.ink) + 1e-9);
        }
      }
    });
  }

  it("weakens Expressive's ink tints before it turns them, and a selected row stays lighter than a card while they are ink", () => {
    const strengths = OPACITIES.map((opacity) => look(opacity).strength);
    expect(strengths.every((s, i) => i === 0 || s >= strengths[i - 1]), `${strengths}`).toBe(true);
    const selections = OPACITIES.map((opacity) => look(opacity).selection);
    expect(selections.every((s, i) => i === 0 || s >= selections[i - 1]), `${selections}`).toBe(true);
    expect(look(0.75).strength).toBeGreaterThan(0);
    expect(look(0.75).strength).toBeLessThan(1);
    expect(look(0.75).vars["--dp-glass-inner-2"]).toMatch(/^rgba\(244,244,241,/);
    for (const opacity of OPACITIES) {
      const { vars, strength, selection } = look(opacity);
      if (strength <= 0 || selection <= 0) continue;
      const pane = over(EXPRESSIVE_GLASS.canvas, vars["--dp-glass-pane"]);
      expect(luminance(over(pane, vars["--dp-glass-soft"])), `${opacity}`).toBeGreaterThanOrEqual(luminance(over(pane, vars["--dp-glass-inner-2"])));
    }
  });

  it("tells a row under the pointer from its pane over a picture too, and a chosen one more than that", () => {
    for (const palette of PALETTE_IDS) {
      const scheme = GLASS_SCHEMES[palette];
      for (const opacity of OPACITIES) {
        const { vars } = paletteLook(palette, 20, opacity, false);
        const pane = over(scheme.canvas, vars["--dp-glass-pane"]);
        const seen = (tint: "--dp-glass-hover" | "--dp-glass-soft" | "--dp-glass-tab-on") => contrast(over(pane, vars[tint]), pane);
        // Calm's own veil is its most: its tertiary ink would not read on a stronger one.
        expect(seen("--dp-glass-hover"), `${palette} hover at ${opacity}`).toBeGreaterThanOrEqual(palette === "calm" ? 1.085 : 1.14);
        expect(seen("--dp-glass-soft"), `${palette} selected row at ${opacity}`).toBeGreaterThan(seen("--dp-glass-hover") + 0.04);
        expect(seen("--dp-glass-tab-on"), `${palette} selected tab at ${opacity}`).toBeGreaterThan(seen("--dp-glass-hover"));
      }
    }
  });

  it("names the role and the ground it cannot reach when it cannot, and writes the best it has: a white picture with no scrim at all", () => {
    const { short, vars } = glassLook(20, 0.55, 0);
    expect(short.length).toBeGreaterThan(0);
    expect(short.join(" ")).toMatch(/^--dp-[\w-]+ on the /);
    for (const name of GLASS_VARS) expect(vars[name], name).toMatch(/\S/);
  });

  it("keeps the two schemes' results apart", () => {
    expect(paletteLook("calm", 20, 1, false).vars["--dp-glass-inner"]).toMatch(/^rgba\(23,63,50,/);
    expect(paletteLook("expressive", 20, 1, false).vars["--dp-glass-pane"]).toBe("rgba(20,22,29,1)");
  });
});
