import { describe, expect, it } from "vitest";
import type { ThemeChoice } from "@/app/theme";
import { TERMINAL_THEMES } from "@/nodes/terminal/terminalTheme";
import { blend, contrast, luminance, oklabDistance } from "./colorMath";
import { GLASS_SCHEMES, hex, TEXT_FLOOR } from "./glass";
import { FAINT_ALPHA, LIFTED_INKS, liftTerminalTheme, terminalInkKey, type LiftedInk, type TerminalGround } from "./terminalInk";

const PALETTES: ThemeChoice[] = ["calm", "expressive"];
const HUES = ["red", "green", "yellow", "blue", "magenta", "cyan"] as const;
const BRIGHT_HUES = HUES.map((hue) => `bright${hue[0].toUpperCase()}${hue.slice(1)}` as LiftedInk);

/**
 * The grounds a body lies on, composed here from the pieces (the canvas, a picture under the Dim scrim, the body at its
 * opacity) and not by the module: the lightest picture is white, a darker one only darkens the body.
 */
function grounds(palette: ThemeChoice, { opacity, dim, plain }: TerminalGround): string[] {
  const { canvas, pane, terminalBody } = GLASS_SCHEMES[palette];
  // Expressive's body is the pane itself; Calm's its own dark colour.
  const body = terminalBody === "pane" ? hex(pane) : TERMINAL_THEMES[palette].background;
  const behind = plain ? [canvas] : ["#FFFFFF", "#000000"].map((picture) => blend(picture, canvas, dim));
  return behind.map((ground) => blend(ground, body, opacity));
}
const reads = (color: string, over: string[]) => Math.min(...over.map((ground) => contrast(color, ground)));

/** The opacities the slider offers from a palette's floor. */
const opacitiesFrom = (floor: number) => Array.from({ length: Math.round((1 - floor) / 0.05) + 1 }, (_, i) => Math.round((floor + i * 0.05) * 100) / 100);
const floorOf = (palette: ThemeChoice) => GLASS_SCHEMES[palette].terminalOpacityMin;
/** A picture's Dim: the palette's floor, and the most the setting gives. */
const dimsOf = (palette: ThemeChoice) => [GLASS_SCHEMES[palette].dimMin, 0.65, 0.85];

const minDistance = (theme: Record<string, string>, names: readonly string[]) => {
  let least = Infinity;
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) least = Math.min(least, oklabDistance(theme[names[i]], theme[names[j]]));
  return least;
};

describe("a terminal's colours over its frosted body (terminalInk.ts)", () => {
  it("lifts nothing on Expressive's plain background, at any Opacity: the colours are the palette's own, byte for byte", () => {
    for (const opacity of opacitiesFrom(floorOf("expressive"))) {
      const look = liftTerminalTheme(TERMINAL_THEMES.expressive, "expressive", { opacity, dim: 0.45, plain: true });
      expect(look.theme, `at ${opacity}`).toEqual(TERMINAL_THEMES.expressive);
      expect(look.steps).toEqual({});
      expect(look.short.filter((name) => name !== "faint foreground")).toEqual([]);
    }
  });

  it("holds every ANSI colour but black, and the foreground, at 4.5:1 over the worst ground, at every opacity, Dim and ground, in both palettes", () => {
    for (const palette of PALETTES) {
      for (const plain of [true, false]) {
        for (const dim of plain ? [1] : dimsOf(palette)) {
          for (const opacity of opacitiesFrom(floorOf(palette))) {
            const ground = { opacity, dim, plain };
            const look = liftTerminalTheme(TERMINAL_THEMES[palette], palette, ground);
            const over = grounds(palette, ground);
            const where = `${palette} ${plain ? "plain" : `picture at Dim ${dim}`}, opacity ${opacity}`;
            expect(reads(look.theme.foreground, over), `foreground, ${where}`).toBeGreaterThanOrEqual(4.5);
            for (const name of LIFTED_INKS) expect(reads(look.theme[name], over), `${name}, ${where}`).toBeGreaterThanOrEqual(4.5);
            expect(look.reads, where).toBeGreaterThanOrEqual(TEXT_FLOOR);
            expect(look.short.filter((name) => name !== "faint foreground"), where).toEqual([]);
          }
        }
      }
    }
  });

  it("lifts only what fails, the least toward the foreground; what already holds stays byte-identical; ground colours and the rest are untouched", () => {
    for (const palette of PALETTES) {
      const base = TERMINAL_THEMES[palette];
      for (const [plain, dim] of [[true, 1], [false, GLASS_SCHEMES[palette].dimMin]] as const) {
        for (const opacity of [floorOf(palette), 0.9, 0.95]) {
          const ground = { opacity, dim, plain };
          const look = liftTerminalTheme(base, palette, ground);
          const over = grounds(palette, ground);
          for (const name of LIFTED_INKS) {
            const held = reads(base[name], over) >= TEXT_FLOOR;
            const where = `${palette} ${name} at ${opacity}${plain ? " plain" : ""}`;
            if (held) {
              expect(look.theme[name], where).toBe(base[name]);
              expect(look.steps[name], where).toBeUndefined();
              continue;
            }
            const step = look.steps[name]!;
            expect(look.theme[name], where).toBe(blend(base[name], base.foreground, step));
            expect(reads(look.theme[name], over), where).toBeGreaterThanOrEqual(TEXT_FLOOR);
            expect(luminance(look.theme[name]), `${where} lifts lighter`).toBeGreaterThan(luminance(base[name]));
            expect(luminance(look.theme[name]), `${where} never past the foreground`).toBeLessThanOrEqual(luminance(base.foreground));
            // The least: a hair less of the lift reads under the floor.
            expect(reads(blend(base[name], base.foreground, Math.max(0, step - 0.02)), over), `${where} is the least`).toBeLessThan(TEXT_FLOOR);
          }
          const lifted = new Set<string>(LIFTED_INKS);
          for (const name of Object.keys(base) as (keyof typeof base)[]) if (!lifted.has(name)) expect(look.theme[name], `${palette} ${name} untouched`).toBe(base[name]);
        }
      }
    }
  });

  it("lifts less as the opacity rises and as the Dim rises: a drag of either never flips a colour back and forth", () => {
    for (const palette of PALETTES) {
      for (const [plain, dim] of [[true, 1], [false, GLASS_SCHEMES[palette].dimMin]] as const) {
        const looks = opacitiesFrom(floorOf(palette)).map((opacity) => liftTerminalTheme(TERMINAL_THEMES[palette], palette, { opacity, dim, plain }));
        for (const name of LIFTED_INKS) {
          const steps = looks.map((look) => look.steps[name] ?? 0);
          steps.forEach((step, i) => i > 0 && expect(step, `${palette} ${name} ${plain ? "plain" : "picture"} at step ${i}`).toBeLessThanOrEqual(steps[i - 1] + 1e-9));
        }
      }
      const darker = dimsOf(palette).map((dim) => liftTerminalTheme(TERMINAL_THEMES[palette], palette, { opacity: floorOf(palette), dim, plain: false }));
      for (const name of LIFTED_INKS) {
        const steps = darker.map((look) => look.steps[name] ?? 0);
        steps.forEach((step, i) => i > 0 && expect(step, `${palette} ${name} at Dim ${i}`).toBeLessThanOrEqual(steps[i - 1] + 1e-9));
      }
    }
  });

  it("holds the palette's floor: a lower opacity than it is the floor's look, and a Dim under its floor the floor's Dim", () => {
    for (const palette of PALETTES) {
      const { dimMin, terminalOpacityMin } = GLASS_SCHEMES[palette];
      expect(terminalInkKey(palette, { opacity: 0, dim: 0, plain: false })).toBe(terminalInkKey(palette, { opacity: terminalOpacityMin, dim: dimMin, plain: false }));
      expect(terminalInkKey(palette, { opacity: terminalOpacityMin, dim: 0.3, plain: true })).toBe(terminalInkKey(palette, { opacity: terminalOpacityMin, dim: 0.9, plain: true }));
      expect(terminalInkKey(palette, { opacity: 0.9, dim: 0.5, plain: false })).not.toBe(terminalInkKey(palette, { opacity: 0.95, dim: 0.5, plain: false }));
    }
  });

  it("keeps the hues told apart after the lifts: no two of the six, nor of their brights, closer than 0.05 in OKLab, at each palette's floor", () => {
    for (const palette of PALETTES) {
      for (const [plain, dim] of [[true, 1], [false, GLASS_SCHEMES[palette].dimMin]] as const) {
        const { theme } = liftTerminalTheme(TERMINAL_THEMES[palette], palette, { opacity: floorOf(palette), dim, plain });
        expect(minDistance(theme, HUES), `${palette} ${plain ? "plain" : "picture"} hues`).toBeGreaterThanOrEqual(0.05);
        expect(minDistance(theme, BRIGHT_HUES), `${palette} ${plain ? "plain" : "picture"} bright hues`).toBeGreaterThanOrEqual(0.05);
      }
    }
  });

  it("names Calm's floor: 85 % is the least slider step that keeps the hues 0.05 apart over the lightest picture, 80 % is not", () => {
    const worst = (opacity: number) => {
      const spread = [true, false].map((plain) => {
        // Past the clamp of the palette's floor: the floor is what is being chosen, so the opacity is given raw to a palette with none.
        const theme = liftRaw("calm", opacity, plain);
        return minDistance(theme, HUES);
      });
      return Math.min(...spread);
    };
    expect(worst(0.8)).toBeLessThan(0.05);
    expect(worst(0.85)).toBeGreaterThanOrEqual(0.05);
    expect(GLASS_SCHEMES.calm.terminalOpacityMin).toBe(0.85);
  });

  it("leaves black alone at any ground: it is a ground the text reads on (7:1 at least), never a text colour", () => {
    for (const palette of PALETTES) {
      for (const plain of [true, false]) {
        const look = liftTerminalTheme(TERMINAL_THEMES[palette], palette, { opacity: floorOf(palette), dim: GLASS_SCHEMES[palette].dimMin, plain });
        expect(look.theme.black).toBe(TERMINAL_THEMES[palette].black);
        expect(LIFTED_INKS as readonly string[]).not.toContain("black");
        expect(contrast(look.theme.foreground, look.theme.black)).toBeGreaterThanOrEqual(7);
      }
    }
  });

  it("returns a copy: the palette's own theme is never changed", () => {
    const before = { ...TERMINAL_THEMES.expressive };
    const look = liftTerminalTheme(TERMINAL_THEMES.expressive, "expressive", { opacity: 0.5, dim: 0.45, plain: false });
    expect(look.theme).not.toBe(TERMINAL_THEMES.expressive);
    expect(look.theme.brightBlack).not.toBe(before.brightBlack);
    expect(TERMINAL_THEMES.expressive).toEqual(before);
  });
});

/** Calm with its floor taken off (opacity given as is), to find where the hues stay apart: the clamp would hide the answer. */
function liftRaw(palette: ThemeChoice, opacity: number, plain: boolean) {
  const { canvas, dimMin } = GLASS_SCHEMES[palette];
  const base = TERMINAL_THEMES[palette];
  const behind = plain ? canvas : blend("#FFFFFF", canvas, dimMin);
  const ground = blend(behind, base.background, opacity);
  const theme: Record<string, string> = { ...base };
  for (const name of LIFTED_INKS) {
    if (contrast(base[name], ground) >= TEXT_FLOOR) continue;
    let [low, high] = [0, 1];
    for (let i = 0; i < 14; i++) {
      const mid = (low + high) / 2;
      if (contrast(blend(base[name], base.foreground, mid), ground) >= TEXT_FLOOR) high = mid;
      else low = mid;
    }
    theme[name] = blend(base[name], base.foreground, high);
  }
  return theme;
}

describe("faint text (SGR 2) is not held, and the shortfalls are pinned", () => {
  /**
   * xterm draws faint text at half the alpha of its colour (addon-webgl's DIM_OPACITY; the DOM renderer's .xterm-dim): over
   * the frosted body the foreground, the lightest colour a palette has, reads about half as far from the ground as at
   * full alpha, which no lift can repair. `short` names it: the opacity that would hold it is Expressive's ~90 % over the
   * lightest picture, and none at all for Calm, whose foreground reads 4.1:1 faint on its opaque body.
   */
  const figure = (palette: ThemeChoice, opacity: number, plain: boolean) => {
    const dim = GLASS_SCHEMES[palette].dimMin;
    const look = liftTerminalTheme(TERMINAL_THEMES[palette], palette, { opacity, dim, plain });
    const over = grounds(palette, { opacity, dim, plain });
    const measured = Math.min(...over.map((ground) => contrast(blend(ground, TERMINAL_THEMES[palette].foreground, FAINT_ALPHA), ground)));
    expect(look.faint, `${palette} ${opacity} ${plain ? "plain" : "picture"}`).toBeCloseTo(measured, 6);
    return look;
  };

  it("is half alpha, as xterm draws it", () => {
    expect(FAINT_ALPHA).toBe(0.5);
  });

  it("Expressive: short over a picture (3.2:1 at its floor, 3.4 at the default), held from about 90 % up, never short on plain", () => {
    expect(figure("expressive", 0.55, false).faint).toBeCloseTo(3.2, 1);
    expect(figure("expressive", 0.55, false).short).toEqual(["faint foreground"]);
    expect(figure("expressive", 0.55, true).faint).toBeCloseTo(4.96, 1);
    expect(figure("expressive", 0.55, true).short).toEqual([]);
    // The default Opacity, 60 %: a terminal is the glass every pane is.
    expect(figure("expressive", 0.6, false).faint).toBeCloseTo(3.4, 1);
    expect(figure("expressive", 0.6, false).short).toEqual(["faint foreground"]);
    expect(figure("expressive", 0.85, false).short).toEqual(["faint foreground"]);
    expect(figure("expressive", 0.9, false).short).toEqual([]);
    expect(figure("expressive", 0.9, true).short).toEqual([]);
  });

  it("Calm: short at its floor and its default, plain and over a picture (3.3 and 3.2:1), and even opaque (4.1:1)", () => {
    expect(figure("calm", 0.85, true).faint).toBeCloseTo(3.3, 1);
    expect(figure("calm", 0.85, false).faint).toBeCloseTo(3.2, 1);
    expect(figure("calm", 1, true).faint).toBeCloseTo(4.1, 1);
    for (const plain of [true, false]) for (const opacity of [0.85, 1]) expect(figure("calm", opacity, plain).short, `calm ${opacity} ${plain}`).toEqual(["faint foreground"]);
  });

  it("is never lifted for: a colour is lifted for its normal weight only, so the foreground is the palette's at every ground", () => {
    for (const palette of PALETTES) {
      for (const opacity of opacitiesFrom(floorOf(palette))) {
        expect(liftTerminalTheme(TERMINAL_THEMES[palette], palette, { opacity, dim: GLASS_SCHEMES[palette].dimMin, plain: false }).theme.foreground).toBe(TERMINAL_THEMES[palette].foreground);
      }
    }
  });
});
