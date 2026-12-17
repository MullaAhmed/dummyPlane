import { describe, expect, it } from "vitest";
import { blend, contrast, luminance } from "./colorMath";
import { cssBlock, readSource } from "./cssBlocks";
import {
  clampFrost,
  clampOpacity,
  clampTerminalOpacity,
  DEFAULT_TERMINAL_OPACITY,
  TERMINAL_OPACITY_MAX,
  TERMINAL_OPACITY_MIN,
  TERMINAL_OPACITY_VAR,
  DEFAULT_GLASS_FROST,
  DEFAULT_GLASS_OPACITY,
  GLASS_DARK,
  GLASS_FROST_MAX,
  GLASS_LOOK_VARS,
  GLASS_OPACITY_MAX,
  GLASS_OPACITY_MIN,
  GLASS_VARS,
  type GlassScheme,
  glassLook,
  mirroredLook,
  OPACITY_STEPS,
} from "./glass";

const DIM_MIN = 0.35;
const tokens = cssBlock(readSource("theme/tokens.css"), ':root[data-palette="glass"]');
/** Every Opacity the slider offers. */
const OPACITIES = OPACITY_STEPS;
const COLOR = /^(#[0-9A-F]{6}|rgba\(\d{1,3},\d{1,3},\d{1,3},[\d.]+\))$/;
const look = (opacity: number, frost = DEFAULT_GLASS_FROST, dim = DIM_MIN) => glassLook(frost, opacity, dim);

describe("the ranges", () => {
  it("holds an opacity to 0.5-1 in two decimals, and anything that is no number to the default", () => {
    expect([clampOpacity(0), clampOpacity(3), clampOpacity(0.5 - 1e-12), clampOpacity(0.35000000000000003 + 0.2), clampOpacity(0.97)]).toEqual([0.5, 1, 0.5, 0.55, 0.97]);
    expect([clampOpacity(Number.NaN), clampOpacity("0.7"), clampOpacity(undefined), clampOpacity(Number.POSITIVE_INFINITY)]).toEqual([0.6, 0.6, 0.6, 0.6]);
    expect([GLASS_OPACITY_MIN, GLASS_OPACITY_MAX, DEFAULT_GLASS_OPACITY]).toEqual([0.5, 1, 0.6]);
    expect(OPACITY_STEPS).toEqual([0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1]);
  });

  it("holds a terminal's opacity to 0.50-1 in two decimals, 0.85 by default", () => {
    expect([clampTerminalOpacity(0), clampTerminalOpacity(2), clampTerminalOpacity(0.7), clampTerminalOpacity(0.5 - 1e-12)]).toEqual([0.5, 1, 0.7, 0.5]);
    expect([clampTerminalOpacity(Number.NaN), clampTerminalOpacity("0.9"), clampTerminalOpacity(undefined)]).toEqual([0.85, 0.85, 0.85]);
    expect([TERMINAL_OPACITY_MIN, TERMINAL_OPACITY_MAX, DEFAULT_TERMINAL_OPACITY, TERMINAL_OPACITY_VAR]).toEqual([0.5, 1, 0.85, "--dp-terminal-opacity"]);
    expect(tokens[TERMINAL_OPACITY_VAR]).toBe(String(DEFAULT_TERMINAL_OPACITY));
  });

  it("holds a frost to 0-40 px, whole, and anything that is no number to the default", () => {
    expect([clampFrost(-3), clampFrost(99), clampFrost(12.4), clampFrost(12.5)]).toEqual([0, 40, 12, 13]);
    expect([clampFrost(Number.NaN), clampFrost("8"), clampFrost(undefined)]).toEqual([20, 20, 20]);
    expect([GLASS_FROST_MAX, DEFAULT_GLASS_FROST]).toEqual([40, 20]);
  });
});

describe("the pane", () => {
  it("is the tokens' own at the defaults: 20 px of frost, 60 % of tint", () => {
    const { vars } = look(0.6);
    expect(vars["--dp-glass-opacity"]).toBe(tokens["--dp-glass-opacity"]);
    expect(vars["--dp-glass-frost"]).toBe(tokens["--dp-glass-frost"]);
    expect(vars["--dp-glass-pane"]).toBe(tokens["--dp-glass-pane"]);
    expect(vars["--dp-glass-solid"]).toBe(tokens["--dp-glass-solid"]);
    expect(vars["--dp-glass-blur"]).toBe(tokens["--dp-glass-blur"]);
    expect(vars["--dp-glass-blur-node"]).toBe(tokens["--dp-glass-blur-node"]);
  });

  it("blurs by the frost, a node's by 0.6 of it, and not at all at 0: the string none", () => {
    expect(look(0.6, 0).vars).toMatchObject({ "--dp-glass-frost": "0px", "--dp-glass-blur": "none", "--dp-glass-blur-node": "none" });
    expect(look(0.6, 1).vars).toMatchObject({ "--dp-glass-blur": "blur(1px) saturate(1.5)", "--dp-glass-blur-node": "blur(1px) saturate(1.3)" });
    expect(look(0.6, 40).vars).toMatchObject({ "--dp-glass-blur": "blur(40px) saturate(1.5)", "--dp-glass-blur-node": "blur(24px) saturate(1.3)" });
    expect(look(0.6, 99).vars["--dp-glass-frost"]).toBe("40px");
  });

  it("tints by the opacity, and rounds the solid the way the browser composes the pane over the canvas", () => {
    expect(look(0.5).vars).toMatchObject({ "--dp-glass-opacity": "0.5", "--dp-glass-pane": "rgba(20,22,29,0.5)", "--dp-glass-solid": "#11131A" });
    // Under the floor is the floor.
    expect(look(0.2).vars["--dp-glass-pane"]).toBe("rgba(20,22,29,0.5)");
    expect(look(0.95).vars).toMatchObject({ "--dp-glass-opacity": "0.95", "--dp-glass-pane": "rgba(20,22,29,0.95)", "--dp-glass-solid": "#14161D" });
    // 100 %: solid panes, the pane's own color.
    expect(look(1).vars).toMatchObject({ "--dp-glass-opacity": "1", "--dp-glass-pane": "rgba(20,22,29,1)", "--dp-glass-solid": "#14161D" });
    expect(look(0.85).vars["--dp-glass-solid"]).toBe("#13151C");
    for (const opacity of OPACITIES) {
      expect(contrast(look(opacity).vars["--dp-glass-solid"], blend(GLASS_DARK.canvas, "#141620", opacity)), `${opacity}`).toBeGreaterThan(1);
    }
  });

  it("writes exactly the tokens it declares, each as a color or a length the page can read, and the same ones every time", () => {
    for (const opacity of OPACITIES) {
      const { vars } = look(opacity);
      expect(Object.keys(vars).sort()).toEqual([...GLASS_VARS].sort());
      for (const name of GLASS_LOOK_VARS) {
        if (name === "--dp-glass-hover-alpha") expect(vars[name], name).toMatch(/^[\d.]+$/);
        else expect(vars[name], name).toMatch(COLOR);
      }
    }
    expect(look(0.6)).toBe(look(0.6));
    expect(mirroredLook(look(0.6))).toEqual(Object.fromEntries(GLASS_LOOK_VARS.map((name) => [name, look(0.6).vars[name]])));
    // What first-paint.js works out itself is not mirrored.
    expect(Object.keys(mirroredLook(look(0.6)))).not.toContain("--dp-glass-pane");
  });
});

describe("the constants it starts from are the tokens'", () => {
  it("names the canvas, the ink, the pane's color, the lifted roles, the tints and the boundary as tokens.css writes them", () => {
    expect(GLASS_DARK.canvas).toBe(tokens["--dp-canvas"]);
    expect(GLASS_DARK.ink).toBe(tokens["--dp-text"]);
    expect(tokens["--dp-glass-pane"]).toBe(`rgba(${GLASS_DARK.pane.join(",")},${DEFAULT_GLASS_OPACITY})`);
    for (const [role, value] of Object.entries(GLASS_DARK.roles)) expect(tokens[role], role).toBe(value);
    for (const [token, alpha] of Object.entries(GLASS_DARK.tints)) expect(tokens[token], token).toBe(`rgba(244,244,241,${alpha})`);
    expect(tokens["--dp-line-strong"]).toBe(`rgba(244,244,241,${GLASS_DARK.lineStrong})`);
    expect(cssBlock(readSource("theme/tokens.css"), ":root")["--dp-danger-on-soft"]).toBe(`color-mix(in srgb, var(--dp-danger) ${GLASS_DARK.dangerOnSoft * 100}%, var(--dp-text))`);
    expect(tokens["--dp-glass-hover-alpha"]).toBe(String(GLASS_DARK.tints["--dp-glass-hover"]));
    expect(tokens["--dp-glass-hover-tone"]).toBe(GLASS_DARK.ink);
  });

  it("is today's look where the pane is dense: from 85 % up the tints are the ink's at full strength and no role is lifted", () => {
    for (const opacity of [0.85, 0.9, 0.95, 1]) {
      const { vars, strength } = look(opacity);
      expect(strength, `${opacity}`).toBe(1);
      for (const [role, value] of Object.entries(GLASS_DARK.roles)) expect(vars[role as keyof typeof vars], `${role} at ${opacity}`).toBe(value);
      for (const [token, alpha] of Object.entries(GLASS_DARK.tints)) expect(vars[token as keyof typeof vars], `${token} at ${opacity}`).toBe(`rgba(244,244,241,${alpha})`);
      expect(vars["--dp-line-strong"]).toBe(tokens["--dp-line-strong"]);
    }
  });
});

describe("the legibility it holds (legibility.test.ts composes the same through the page's own tokens)", () => {
  /** A pane's ground over the brightest picture, composed from the emitted tokens alone. */
  const over = (ground: string, value: string) => {
    const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(value)!;
    return blend(ground, "#" + m.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, "0")).join(""), Number(m[4]));
  };
  const white = blend("#FFFFFF", GLASS_DARK.canvas, DIM_MIN);

  it("reads every lifted role at 4.5:1 and the boundary at 3:1 on the bare pane at each opacity, with nothing short", () => {
    for (const opacity of OPACITIES) {
      const { vars, short } = look(opacity);
      const pane = over(white, vars["--dp-glass-pane"]);
      expect(short, `${opacity}`).toEqual([]);
      for (const role of ["--dp-text-2", "--dp-text-3", "--dp-ok", "--dp-wait", "--dp-danger"] as const) expect(contrast(vars[role], pane), `${role} at ${opacity}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(GLASS_DARK.ink, pane), `text at ${opacity}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(over(pane, vars["--dp-line-strong"]), pane), `boundary at ${opacity}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("tells cards, hovers, fields, a selected row and a selected tab from their pane over the canvas alone, at every opacity: the ink's veils, lighter than the pane, never the canvas's", () => {
    const canvasPane = (vars: Record<string, string>) => over(GLASS_DARK.canvas, vars["--dp-glass-pane"]);
    for (const opacity of OPACITIES) {
      const { vars, strength, selection } = look(opacity);
      expect([strength > 0, selection > 0], `ink veils at ${opacity}`).toEqual([true, true]);
      const pane = canvasPane(vars);
      for (const tint of ["--dp-glass-inner-2", "--dp-glass-hover", "--dp-glass-field"] as const) {
        expect(vars[tint], tint).toMatch(/^rgba\(244,244,241,/);
        expect(contrast(over(pane, vars[tint]), pane), `${tint} at ${opacity}`).toBeGreaterThanOrEqual(1.05);
      }
      for (const tint of ["--dp-glass-soft", "--dp-glass-tab-on"] as const) {
        expect(contrast(over(pane, vars[tint]), pane), `${tint} at ${opacity}`).toBeGreaterThanOrEqual(tint === "--dp-glass-soft" ? 1.1 : 1.07);
      }
      // A selected row is lighter than a card, so it reads more chosen than its neighbours.
      expect(luminance(over(pane, vars["--dp-glass-soft"])), `${opacity}`).toBeGreaterThan(luminance(over(pane, vars["--dp-glass-inner-2"])));
    }
  });

  it("weakens the ink's tints before it turns them: from 85 % up the ink's at full strength, a step lower weaker, then the canvas's", () => {
    const strengths = OPACITIES.map((opacity) => look(opacity).strength);
    expect(strengths.every((s, i) => i === 0 || s >= strengths[i - 1]), `${strengths}`).toBe(true);
    const selections = OPACITIES.map((opacity) => look(opacity).selection);
    expect(selections.every((s, i) => i === 0 || s >= selections[i - 1]), `${selections}`).toBe(true);
    expect(look(0.75).strength).toBeGreaterThan(0);
    expect(look(0.75).strength).toBeLessThan(1);
    expect(look(0.75).vars["--dp-glass-inner-2"]).toMatch(/^rgba\(244,244,241,/);
  });

  it("lifts the quieter inks the further the opacity falls (but for the step where the tints turn ink), and never past the ink itself", () => {
    for (const role of ["--dp-text-2", "--dp-text-3", "--dp-ok", "--dp-wait", "--dp-danger"] as const) {
      const lum = OPACITIES.map((opacity) => luminance(look(opacity).vars[role]));
      // Where a tint turns from the canvas's to the ink's, or grows, it lightens the ground again: a role is lifted a little more than the step below it.
      const lighter = (i: number) => look(OPACITIES[i]).strength > look(OPACITIES[i - 1]).strength || look(OPACITIES[i]).selection > look(OPACITIES[i - 1]).selection;
      expect(lum.every((v, i) => i === 0 || lighter(i) || v <= lum[i - 1] + 1e-9), `${role}: ${lum}`).toBe(true);
      expect(Math.max(...lum), role).toBeLessThanOrEqual(luminance(GLASS_DARK.ink) + 1e-6);
    }
  });

  it("names the role and the ground it cannot reach when it cannot, and writes the best it has: a white picture with no scrim at all", () => {
    const { short, vars } = glassLook(20, 0.4, 0);
    expect(short.length).toBeGreaterThan(0);
    expect(short.join(" ")).toMatch(/^--dp-[\w-]+ on the /);
    for (const name of GLASS_VARS) expect(vars[name], name).toMatch(/\S/);
  });
});

describe("the maths takes a scheme: a light one, over a black picture (Calm's cream, with its deep green ink)", () => {
  const calmTokens = cssBlock(readSource("theme/tokens.css"), ':root[data-palette="calm"]');
  const CALM: GlassScheme = {
    name: "calm",
    canvas: calmTokens["--dp-canvas"],
    ink: calmTokens["--dp-text"],
    pane: [247, 242, 232],
    picture: "#000000",
    roles: {
      "--dp-text-2": calmTokens["--dp-text-2"],
      "--dp-text-3": calmTokens["--dp-text-3"],
      "--dp-ok": calmTokens["--dp-ok"],
      "--dp-wait": calmTokens["--dp-wait"],
      "--dp-danger": calmTokens["--dp-danger"],
    },
    tints: GLASS_DARK.tints,
    lineStrong: 0.6,
    dangerOnSoft: 0.7,
  };
  const over = (ground: string, value: string) => {
    const m = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(value)!;
    return blend(ground, "#" + m.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, "0")).join(""), Number(m[4]));
  };
  const black = blend("#000000", CALM.canvas, DIM_MIN);

  it("starts from Calm's own tokens: the cream, the ink, the pane's color and the roles", () => {
    expect(CALM.canvas).toBe("#EDE3CC");
    expect(CALM.ink).toBe("#173F32");
    expect(calmTokens["--dp-surface"]).toBe("#F7F2E8");
    expect(calmTokens["--dp-line-strong"]).toBe(`rgba(23,63,50,${CALM.lineStrong})`);
  });

  it("lifts toward the deep green where the pane lets the black picture through, and reaches 4.5:1 on the bare pane wherever the ink itself does", () => {
    let reachable = 0;
    for (const opacity of OPACITIES) {
      const { vars, short } = glassLook(20, opacity, DIM_MIN, CALM);
      const pane = over(black, vars["--dp-glass-pane"]);
      const inkReads = contrast(CALM.ink, pane) >= 4.52;
      if (!inkReads) {
        // The ink itself cannot read: no lift can help, and the module says so rather than pretending.
        expect(short.length, `${opacity}`).toBeGreaterThan(0);
        continue;
      }
      reachable++;
      expect(short, `${opacity}`).toEqual([]);
      for (const role of ["--dp-text-2", "--dp-text-3", "--dp-ok", "--dp-wait", "--dp-danger"] as const) {
        expect(contrast(vars[role], pane), `${role} at ${opacity}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(over(pane, vars["--dp-line-strong"]), pane), `boundary at ${opacity}`).toBeGreaterThanOrEqual(3);
    }
    expect(reachable).toBeGreaterThan(0);
  });

  it("is Calm's own look where the pane is solid: its roles and veils untouched at 100 %, and the tint is the pane's cream", () => {
    const { vars, strength, selection } = glassLook(20, 1, DIM_MIN, CALM);
    expect([strength, selection]).toEqual([1, 1]);
    for (const [role, value] of Object.entries(CALM.roles)) expect(vars[role as keyof typeof vars], role).toBe(value);
    expect(vars["--dp-glass-pane"]).toBe("rgba(247,242,232,1)");
    expect(vars["--dp-glass-solid"]).toBe("#F7F2E8");
    // An ink veil is the green's, and the two schemes' results are kept apart.
    expect(vars["--dp-glass-inner"]).toMatch(/^rgba\(23,63,50,/);
    expect(glassLook(20, 1, DIM_MIN).vars["--dp-glass-pane"]).toBe("rgba(20,22,29,1)");
  });
});
