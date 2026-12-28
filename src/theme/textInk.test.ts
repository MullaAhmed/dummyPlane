import { describe, expect, it, vi } from "vitest";
import type { ThemeChoice } from "@/app/theme";
import { TERMINAL_THEMES } from "@/nodes/terminal/terminalTheme";
import { blend, contrast, fromOklch, oklch } from "./colorMath";
import { cssBlock, readSource } from "./cssBlocks";
import { DEFAULT_GLASS_FROST, DEFAULT_GLASS_OPACITY, GLASS_SCHEMES, OPACITY_STEPS, paletteLook } from "./glass";
import { DIFF_FLOOR, DIFF_GROUNDS, LIFTED_INKS, liftTerminalTheme, type TerminalGround } from "./terminalInk";
import { appInk, fitInk, readsOn, dialGround, TEXT_SCHEMES, TEXT_VARS } from "./textInk";
import { APP_TEXT_SWATCHES, TERMINAL_TEXT_SWATCHES } from "./textSwatches";

// Slow under the load of the full suite: this file's tests get their own timeout.
vi.setConfig({ testTimeout: 30_000 });

const PALETTES: ThemeChoice[] = ["calm", "expressive"];
const tokens = readSource("theme/tokens.css");
const tokensOf = (palette: ThemeChoice): Record<string, string> => cssBlock(tokens, palette === "calm" ? ':root[data-palette="calm"]' : ':root, :root[data-palette="expressive"]');
/** Colours a person may pick: the hard ones of each palette, the primaries, greys, black and white. */
const PICKED = ["#FFF3B0", "#0A1F66", "#FFB0C0", "#D02060", "#2E6BD0", "#FF0000", "#00FF00", "#0000FF", "#FFFF00", "#808080", "#000000", "#FFFFFF"];
const least = (color: string, grounds: readonly string[]) => Math.min(...grounds.map((ground) => contrast(color, ground)));
const rgba = ([color, alpha]: readonly [string, number]) => `rgba(${[1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)).join(",")},${alpha})`;

describe("fromOklch", () => {
  it("gives back the colour oklch read", () => {
    for (const color of [...PICKED, "#173F32", "#F4F4F1", "#5A2A4A"]) {
      const { l, c, h } = oklch(color);
      expect(fromOklch(l, c, h)).toBe(color);
    }
  });

  it("keeps the lightness and the hue of one sRGB cannot show, and gives up chroma alone", () => {
    const shown = oklch(fromOklch(0.3, 0.3, 100));
    expect(shown.l).toBeCloseTo(0.3, 1);
    expect(Math.abs(shown.h - 100)).toBeLessThan(4);
    expect(shown.c).toBeLessThan(0.3);
  });
});

describe("fitInk", () => {
  it("leaves a colour that reads as it was chosen, and says it did not move", () => {
    expect(fitInk("#1e3a5f", "darker", readsOn(["#EDE3CC"]))).toEqual({ color: "#1E3A5F", moved: null });
  });

  it("moves one that does not the least that holds, at its own hue, and says which way", () => {
    const pink = fitInk("#FFB0C0", "darker", readsOn(["#EDE3CC"]));
    expect(pink.moved).toBe("darker");
    expect(contrast(pink.color, "#EDE3CC")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(pink.color, "#EDE3CC")).toBeLessThan(4.7);
    // Still a rose, not the grey a mix toward calm's green would give.
    expect(Math.abs(oklch(pink.color).h - oklch("#FFB0C0").h)).toBeLessThan(6);
    expect(oklch(pink.color).c).toBeGreaterThan(0.07);
    const navy = fitInk("#0A1F66", "lighter", readsOn(["#0E1016"]));
    expect(navy.moved).toBe("lighter");
    expect(contrast(navy.color, "#0E1016")).toBeGreaterThanOrEqual(4.5);
  });

  it("ends on black or white where nothing short of it holds", () => {
    expect(fitInk("#FF0000", "darker", (c) => c === "#000000").color).toBe("#000000");
    expect(fitInk("#FF0000", "lighter", (c) => c === "#FFFFFF").color).toBe("#FFFFFF");
  });
});

describe("the app's text in a chosen colour", () => {
  it("starts from the tokens' own grounds, tints and steps", () => {
    for (const palette of PALETTES) {
      const t = tokensOf(palette);
      const scheme = TEXT_SCHEMES[palette];
      expect(scheme.grounds).toEqual(["--dp-canvas", "--dp-surface", "--dp-card", "--dp-terminal-head"].map((name) => t[name].toUpperCase()));
      expect(scheme.terminal).toBe(t["--dp-terminal"]);
      for (const [name, tint] of Object.entries({ "--dp-hover": scheme.hover, "--dp-accent-soft": scheme.soft, "--dp-dial-disc": scheme.dial.disc, "--dp-dial-wedge": scheme.dial.wedge, "--dp-dial-wedge-off": scheme.dial.off, "--dp-dial-hub": scheme.dial.hub })) {
        expect(t[name], `${palette} ${name}`).toBe(rgba(tint));
      }
      // The dial's glass, as its filter works a colour out: its gain (expressive's), its contrast, its brightness, then its saturation.
      const parts = (name: string) => [...t["--dp-dial-glass"].matchAll(new RegExp(`${name}\\(([\\d.]+)\\)`, "g"))].map((found) => Number(found[1]));
      const part = (name: string) => parts(name).at(-1) ?? 1;
      expect(t["--dp-dial-glass"]).toMatch(/^blur\(\d+px\)( contrast\([\d.]+\)| brightness\([\d.]+\))? brightness\([\d.]+\) saturate\([\d.]+\)$/);
      const lens = [parts("brightness").length > 1 ? parts("brightness")[0] : 1, part("contrast") * part("brightness"), ((1 - part("contrast")) / 2) * part("brightness"), part("saturate")];
      for (const [i, value] of lens.entries()) expect(scheme.dial.lens[i]).toBeCloseTo(value, 3);
      // The palette's own quieter roles, by the same steps: within a shade of what tokens.css writes.
      for (const [i, role] of ["--dp-text-2", "--dp-text-3"].entries()) expect(contrast(blend(t["--dp-text"], t["--dp-canvas"], scheme.quiet[i]), t[role]), `${palette} ${role}`).toBeLessThan(1.06);
    }
  });

  for (const palette of PALETTES) {
    it(`${palette}: reads at 4.5:1 in each role on every ground, whatever is picked, at every Opacity, plain or over a picture`, () => {
      const t = tokensOf(palette);
      const { grounds, soft, hover } = TEXT_SCHEMES[palette];
      for (const plain of [true, false]) {
        for (const opacity of OPACITY_STEPS) {
          const look = paletteLook(palette, DEFAULT_GLASS_FROST, opacity, plain);
          const rest = [...look.grounds.plain, ...grounds];
          // A hovered and a selected row step text-3 up to text-2 (index.css).
          const selected = [...look.grounds.hovered, ...grounds.map((ground) => blend(ground, ...hover)), ...look.grounds.selected, ...grounds.map((ground) => blend(ground, ...soft))];
          for (const picked of PICKED) {
            const { vars, moved, color } = appInk(palette, picked, look);
            const where = `${picked} at ${opacity}${plain ? "" : " over a picture"}`;
            expect(least(vars["--dp-text"], [...rest, ...selected]), where).toBeGreaterThanOrEqual(4.5);
            expect(least(vars["--dp-text-2"], [...rest, ...selected]), `text-2, ${where}`).toBeGreaterThanOrEqual(4.5);
            expect(least(vars["--dp-text-3"], rest), `text-3, ${where}`).toBeGreaterThanOrEqual(4.5);
            expect(color === picked, where).toBe(moved === null);
            // The quieter roles are no louder than the text (a shade of 8-bit rounding aside).
            for (const role of ["--dp-text-2", "--dp-text-3"] as const) expect(contrast(vars[role], t["--dp-canvas"]), `${role}, ${where}`).toBeLessThanOrEqual(contrast(color, t["--dp-canvas"]) * 1.03);
          }
        }
      }
    });

    it(`${palette}: reads on the dial at 4.5:1 over a terminal, black and white, as the palette's ink does`, () => {
      const { grounds, terminal, dial, soft } = TEXT_SCHEMES[palette];
      const look = paletteLook(palette, DEFAULT_GLASS_FROST, DEFAULT_GLASS_OPACITY, true);
      for (const picked of PICKED) {
        const { vars } = appInk(palette, picked, look);
        for (const ground of [...grounds, terminal, "#000000", "#FFFFFF"]) {
          for (const tint of [dial.wedge, dial.hub]) expect(contrast(vars["--dp-dial-text"], blend(dialGround(ground, dial), ...tint)), `${picked} over ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
        for (const ground of [...grounds, terminal]) {
          const off = blend(dialGround(ground, dial), ...dial.off);
          expect(contrast(vars["--dp-dial-text-3"], off), `${picked} greyed over ${ground}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(vars["--dp-dial-text-2"], blend(off, ...soft)), `${picked} greyed and pointed at over ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it(`${palette}: draws every colour offered as it is, at the glass's defaults, plain or over a picture`, () => {
      for (const plain of [true, false]) {
        const look = paletteLook(palette, DEFAULT_GLASS_FROST, DEFAULT_GLASS_OPACITY, plain);
        for (const { id, color } of APP_TEXT_SWATCHES[palette]) expect(appInk(palette, color, look).moved, `${id}${plain ? "" : " over a picture"}`).toBeNull();
      }
    });
  }

  it("reads on a pane over a terminal as well as calm's own ink: the Settings page lies on them", () => {
    const { canvas, pane, ink, terminalOpacityMin } = GLASS_SCHEMES.calm;
    const look = paletteLook("calm", DEFAULT_GLASS_FROST, DEFAULT_GLASS_OPACITY, true);
    const under = blend(blend(canvas, TEXT_SCHEMES.calm.terminal, terminalOpacityMin), `#${pane.map((v) => v.toString(16)).join("")}`, DEFAULT_GLASS_OPACITY);
    expect(contrast(ink, under)).toBeGreaterThanOrEqual(4.5);
    for (const picked of PICKED) expect(contrast(appInk("calm", picked, look).color, under), picked).toBeGreaterThanOrEqual(4.5);
  });

  it("writes the text's own roles alone: never a status, the accent, a veil or a boundary", () => {
    expect([...TEXT_VARS]).toEqual(["--dp-text", "--dp-text-2", "--dp-text-3", "--dp-dial-text", "--dp-dial-text-2", "--dp-dial-text-3"]);
    const shared = cssBlock(tokens, ":root");
    // Unless one is chosen the dial's words are the app's; the dial alone reads them.
    for (const step of ["", "-2", "-3"]) expect(shared[`--dp-dial-text${step}`]).toBe(`var(--dp-text${step})`);
    expect(cssBlock(readSource("index.css"), ".dp-dial")).toEqual({ "--dp-text": "var(--dp-dial-text)", "--dp-text-2": "var(--dp-dial-text-2)", "--dp-text-3": "var(--dp-dial-text-3)" });
    // What is mixed or tinted with the ink is the palette's own: danger on a selection, the selection, the tooltip.
    expect(shared["--dp-danger-on-soft"]).toContain("var(--dp-accent-ink)");
  });
});

describe("the terminals' text in a chosen colour", () => {
  const grounds = (palette: ThemeChoice): TerminalGround[] => {
    const { dimMin, terminalOpacityMin } = GLASS_SCHEMES[palette];
    return [true, false].flatMap((plain) => [terminalOpacityMin, 0.85, 1].map((opacity) => ({ opacity, dim: dimMin, plain })));
  };
  /** The grounds a body lies on, composed again here. */
  const bodies = (palette: ThemeChoice, { opacity, dim, plain }: TerminalGround) => {
    const { canvas } = GLASS_SCHEMES[palette];
    return (plain ? [canvas] : ["#FFFFFF", "#000000"].map((picture) => blend(picture, canvas, dim))).map((behind) => blend(behind, TERMINAL_THEMES[palette].background, opacity));
  };

  it("reads at 4.5:1 on the body and on Claude's panels, 3:1 on its diff lines and its selection, whatever is picked", () => {
    for (const palette of PALETTES) {
      const base = TERMINAL_THEMES[palette];
      for (const ground of grounds(palette)) {
        for (const picked of PICKED) {
          const { theme, moved } = liftTerminalTheme(base, palette, { ...ground, text: { [palette]: picked } });
          const where = `${palette} ${picked} at ${ground.opacity}${ground.plain ? "" : " over a picture"}`;
          expect(least(theme.foreground, [...bodies(palette, ground), base.black]), where).toBeGreaterThanOrEqual(4.5);
          expect(least(theme.foreground, DIFF_GROUNDS), where).toBeGreaterThanOrEqual(DIFF_FLOOR);
          // And on the highlight Claude lays under selected text (claude_theme.json: 238 of the 256 colours).
          expect(contrast(theme.foreground, "#444444"), where).toBeGreaterThanOrEqual(DIFF_FLOOR);
          expect(theme.foreground === picked, where).toBe(moved === null);
        }
      }
    }
  });

  it("is the foreground, the cursor and the bright white Claude writes in; every other colour is what it is with none chosen", () => {
    for (const palette of PALETTES) {
      for (const ground of grounds(palette)) {
        const own = liftTerminalTheme(TERMINAL_THEMES[palette], palette, ground);
        const { theme } = liftTerminalTheme(TERMINAL_THEMES[palette], palette, { ...ground, text: { [palette]: "#BFD9F7" } });
        expect([theme.foreground, theme.cursor, theme.brightWhite]).toEqual(["#BFD9F7", "#BFD9F7", "#BFD9F7"]);
        expect({ ...theme, foreground: "", cursor: "", brightWhite: "" }).toEqual({ ...own.theme, foreground: "", cursor: "", brightWhite: "" });
        expect(own.moved).toBeNull();
      }
      // Both were one colour before: the bright white is the palette's text.
      expect(TERMINAL_THEMES[palette].brightWhite).toBe(TERMINAL_THEMES[palette].foreground);
      expect(LIFTED_INKS).toContain("brightWhite");
    }
  });

  it("is the palette's own where the colour was chosen for the other palette", () => {
    const ground = { opacity: 1, dim: 1, plain: true };
    expect(liftTerminalTheme(TERMINAL_THEMES.calm, "calm", { ...ground, text: { expressive: "#BFD9F7" } }).theme).toEqual(liftTerminalTheme(TERMINAL_THEMES.calm, "calm", ground).theme);
  });

  it("draws every colour offered as it is, at the default Terminal opacity, plain or over a picture", () => {
    for (const palette of PALETTES) {
      for (const plain of [true, false]) {
        for (const { id, color } of TERMINAL_TEXT_SWATCHES[palette]) {
          expect(liftTerminalTheme(TERMINAL_THEMES[palette], palette, { opacity: 0.85, dim: GLASS_SCHEMES[palette].dimMin, plain, text: { [palette]: color } }).moved, `${palette} ${id}`).toBeNull();
        }
      }
    }
  });
});
