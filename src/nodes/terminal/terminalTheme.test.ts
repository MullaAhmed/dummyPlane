import { describe, expect, it } from "vitest";
import type { ITheme } from "@xterm/xterm";
import { createStore } from "zustand";
import type { ThemeChoice } from "@/app/theme";
import { blend, contrast, luminance, oklabDistance, oklch } from "@/theme/colorMath";
import { cssBlock, readSource } from "@/theme/cssBlocks";
import type { TerminalGround, TerminalGroundFeed } from "@/theme/terminalInk";
import { frostsTerminals } from "./frost";
import { followPalette, TERMINAL_THEMES, terminalThemeFor, xtermOptionsFor, type TerminalTheme } from "./terminalTheme";

const tokens = readSource("theme/tokens.css");
const PALETTE_NAMES: ThemeChoice[] = ["calm", "expressive"];
/** The token blocks of tokens.css, one per palette (expressive's is also the default `:root`). */
const SELECTORS: Record<ThemeChoice, string> = {
  calm: ':root[data-palette="calm"]',
  expressive: ':root, :root[data-palette="expressive"]',
};
const HUES = ["red", "green", "yellow", "blue", "magenta", "cyan"] as const;
const bright = (name: string) => `bright${name[0].toUpperCase()}${name.slice(1)}` as keyof TerminalTheme;
/** The 16 ANSI colors, in xterm's order. */
const ANSI = [
  "black", ...HUES, "white",
  "brightBlack", ...HUES.map(bright), "brightWhite",
] as (keyof TerminalTheme)[];
/** xterm draws faint text (SGR 2) at half opacity (addon-webgl's DIM_OPACITY). */
const FAINT = 0.5;

it("draws xterm on the node's body color in every palette, dark in each", () => {
  for (const palette of PALETTE_NAMES) {
    expect(cssBlock(tokens, SELECTORS[palette])["--dp-terminal"], palette).toBe(terminalThemeFor(palette).background);
    expect(luminance(terminalThemeFor(palette).background), palette).toBeLessThan(0.05);
  }
  expect(Object.keys(TERMINAL_THEMES).sort()).toEqual([...PALETTE_NAMES].sort());
});

it("leaves none of xterm's default colors: each palette sets the same full theme, in hex", () => {
  const keys = Object.keys(terminalThemeFor("expressive")).sort();
  expect(keys).toHaveLength(26);
  for (const palette of PALETTE_NAMES) {
    const theme = terminalThemeFor(palette);
    expect(Object.keys(theme).sort(), palette).toEqual(keys);
    for (const [key, value] of Object.entries(theme)) {
      // Only the scrollbar is translucent; the rest is opaque, so the ratios below are the ones drawn.
      expect(value, `${palette} ${key}`).toMatch(key.startsWith("scrollbar") ? /^#[0-9A-F]{8}$/ : /^#[0-9A-F]{6}$/);
    }
  }
});

it("writes the text, the cursor and the selected text in the palette's light color", () => {
  const light = { calm: "#EDE3CC", expressive: "#F4F4F1" };
  for (const palette of PALETTE_NAMES) {
    const t = terminalThemeFor(palette);
    expect([t.foreground, t.cursor, t.selectionForeground, t.brightWhite], palette).toEqual(Array(4).fill(light[palette]));
    expect(t.cursorAccent, palette).toBe(t.background);
  }
});

describe("legibility on the terminal's body (WCAG AA, 4.5:1)", () => {
  it("keeps every ANSI color but black at 4.5:1 at least, dim text (bright black) included", () => {
    for (const palette of PALETTE_NAMES) {
      const t = terminalThemeFor(palette);
      for (const name of ANSI.filter((name) => name !== "black")) {
        expect(contrast(t[name], t.background), `${palette} ${name}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(t.foreground, t.background), `${palette} foreground`).toBeGreaterThanOrEqual(7);
    }
  });

  it("makes black a background the text reads on, a step off the body", () => {
    for (const palette of PALETTE_NAMES) {
      const t = terminalThemeFor(palette);
      expect(contrast(t.foreground, t.black), `${palette} text on black`).toBeGreaterThanOrEqual(7);
      expect(luminance(t.black), `${palette} black above the body`).toBeGreaterThan(luminance(t.background));
      expect(contrast(t.black, t.background), `${palette} black stays dark`).toBeLessThan(1.5);
    }
  });

  it("keeps faint text (SGR 2) readable in expressive, and near it in calm", () => {
    for (const palette of PALETTE_NAMES) {
      const t = terminalThemeFor(palette);
      const faint = blend(t.background, t.foreground, FAINT);
      // Calm's cream is its lightest color: at half opacity on the green body it reaches 4.1:1, no more.
      expect(contrast(faint, t.background), `${palette} faint text`).toBeGreaterThanOrEqual(palette === "calm" ? 4 : 4.5);
    }
  });

  it("keeps the selected text readable, focused or not, and the selection visible", () => {
    for (const palette of PALETTE_NAMES) {
      const t = terminalThemeFor(palette);
      for (const selection of [t.selectionBackground, t.selectionInactiveBackground]) {
        expect(contrast(t.selectionForeground, selection), `${palette} text on ${selection}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(t.selectionBackground, t.background), `${palette} selection`).toBeGreaterThanOrEqual(2);
      expect(contrast(t.selectionInactiveBackground, t.background), `${palette} unfocused selection`).toBeGreaterThanOrEqual(1.4);
      expect(luminance(t.selectionInactiveBackground), `${palette} unfocused is quieter`).toBeLessThan(luminance(t.selectionBackground));
    }
  });

  it("shows the cursor at 3:1 (a UI part), and the letter under a block cursor at 4.5:1", () => {
    for (const palette of PALETTE_NAMES) {
      const t = terminalThemeFor(palette);
      expect(contrast(t.cursor, t.background), palette).toBeGreaterThanOrEqual(3);
      expect(contrast(t.cursorAccent, t.cursor), palette).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("colors made for each palette, still red, green, yellow…", () => {
  // OKLCH hue bands: wide enough for each palette's tuning, apart enough that a red never reads magenta.
  const BANDS: Record<(typeof HUES)[number], [number, number]> = {
    red: [10, 45],
    yellow: [65, 100],
    green: [135, 165],
    cyan: [180, 215],
    blue: [235, 270],
    magenta: [305, 355],
  };

  it("keeps each of the six hues, normal and bright, in its own band", () => {
    for (const palette of PALETTE_NAMES) {
      const t = terminalThemeFor(palette);
      for (const name of HUES) {
        for (const key of [name, bright(name)]) {
          const { h, c } = oklch(t[key]);
          expect(h, `${palette} ${key} hue`).toBeGreaterThanOrEqual(BANDS[name][0]);
          expect(h, `${palette} ${key} hue`).toBeLessThanOrEqual(BANDS[name][1]);
          expect(c, `${palette} ${key} is a color, not a grey`).toBeGreaterThanOrEqual(0.06);
        }
      }
    }
  });

  it("gives red, green and yellow, normal and bright, the hue of the palette's danger, ok and wait (within 10°)", () => {
    const STATUS = { red: "--dp-danger", green: "--dp-ok", yellow: "--dp-wait" } as const;
    for (const palette of PALETTE_NAMES) {
      const t = terminalThemeFor(palette);
      const block = cssBlock(tokens, SELECTORS[palette]);
      for (const [name, token] of Object.entries(STATUS) as [keyof typeof STATUS, string][]) {
        for (const key of [name, bright(name)]) {
          const gap = Math.abs(oklch(t[key]).h - oklch(block[token]).h);
          expect(Math.min(gap, 360 - gap), `${palette} ${key} against ${token}`).toBeLessThanOrEqual(10);
        }
      }
    }
  });

  it("keeps the six hues apart from one another, in normal and in bright", () => {
    for (const palette of PALETTE_NAMES) {
      const t = terminalThemeFor(palette);
      for (const set of [HUES.map((name) => t[name]), HUES.map((name) => t[bright(name)])]) {
        for (let i = 0; i < set.length; i++) {
          for (let j = i + 1; j < set.length; j++) {
            expect(oklabDistance(set[i], set[j]), `${palette} ${set[i]} / ${set[j]}`).toBeGreaterThanOrEqual(0.07);
          }
        }
      }
    }
  });

  it("makes every bright variant lighter than its normal one (bold text is drawn in it)", () => {
    for (const palette of PALETTE_NAMES) {
      const t = terminalThemeFor(palette);
      for (const name of ["black", ...HUES, "white"] as const) {
        expect(luminance(t[bright(name)]), `${palette} ${name}`).toBeGreaterThan(luminance(t[name]));
      }
    }
  });

  it("tunes each palette's colors its own way: no color is shared by two palettes but the off-white", () => {
    for (const name of ANSI.filter((name) => name !== "brightWhite")) {
      const values = PALETTE_NAMES.map((palette) => terminalThemeFor(palette)[name]);
      expect(new Set(values).size, name).toBe(PALETTE_NAMES.length);
    }
  });

  it("draws the scrollbar in the light color at the alphas of the app's own scrollbars", () => {
    for (const palette of PALETTE_NAMES) {
      const t = terminalThemeFor(palette);
      expect([t.scrollbarSliderBackground, t.scrollbarSliderHoverBackground, t.scrollbarSliderActiveBackground], palette).toEqual(
        ["47", "70", "8C"].map((alpha) => `${t.foreground}${alpha}`),
      );
    }
  });
});

describe("terminals follow the palette chosen in Settings", () => {
  function fakeTerminal() {
    return { options: { theme: terminalThemeFor("expressive") as ITheme } };
  }

  it("gives every existing terminal the new palette's whole theme when the palette changes", () => {
    const store = createStore<{ choice: ThemeChoice }>()(() => ({ choice: "expressive" }));
    const terminals = [fakeTerminal(), fakeTerminal()];
    const stop = followPalette(store, () => terminals);
    store.setState({ choice: "calm" });
    for (const term of terminals) {
      expect(term.options.theme).toEqual(xtermOptionsFor("calm").theme);
      expect(term.options.theme?.red).toBe(TERMINAL_THEMES.calm.red);
    }
    expect(terminals[0].options.theme, "each terminal has its own copy").not.toBe(terminals[1].options.theme);
    stop();
  });

  it("leaves terminals alone when the palette does not change", () => {
    const store = createStore<{ choice: ThemeChoice; transparency: boolean }>()(() => ({ choice: "calm", transparency: true }));
    const term = fakeTerminal();
    const stop = followPalette(store, () => [term]);
    store.setState({ transparency: false });
    expect(term.options.theme).toEqual(terminalThemeFor("expressive"));
    stop();
  });

  it("stops updating once unsubscribed, and never holds the terminals it is given", () => {
    const store = createStore<{ choice: ThemeChoice }>()(() => ({ choice: "expressive" }));
    const term = fakeTerminal();
    const stop = followPalette(store, () => [term]);
    stop();
    store.setState({ choice: "calm" });
    expect(term.options.theme).toEqual(terminalThemeFor("expressive"));
  });

  it("hands out copies: changing one leaves the palette's theme as it was", () => {
    const theme = terminalThemeFor("calm");
    theme.red = "#000000";
    expect(terminalThemeFor("calm").red).toBe(TERMINAL_THEMES.calm.red);
  });
});

describe("terminals follow the ground their colours are held over (src/theme/terminalInk.ts)", () => {
  const PICTURE: TerminalGround = { opacity: 0.5, dim: 0.45, plain: false };
  /** A ground the test moves, as app/ground.ts gives it. */
  function groundFeed(start: TerminalGround) {
    let ground = start;
    const listeners = new Set<() => void>();
    const feed: TerminalGroundFeed = {
      read: () => ground,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    };
    return {
      feed,
      move(next: Partial<TerminalGround>) {
        ground = { ...ground, ...next };
        for (const listener of [...listeners]) listener();
      },
      listening: () => listeners.size,
    };
  }
  /** A terminal that counts the themes it is given: xterm builds its glyph atlas again for each. */
  function countingTerminal(theme: ITheme) {
    const given: ITheme[] = [];
    let current: ITheme | undefined = theme;
    const options = {
      get theme() {
        return current;
      },
      set theme(value: ITheme | undefined) {
        current = value;
        if (value) given.push(value);
      },
    };
    return { options, given };
  }

  it("opens with the colours lifted for the ground: brightBlack over a bright picture is lighter than the palette's, a plain ground leaves them", () => {
    expect(xtermOptionsFor("expressive", PICTURE).theme.brightBlack).not.toBe(TERMINAL_THEMES.expressive.brightBlack);
    expect(xtermOptionsFor("expressive", { ...PICTURE, plain: true }).theme.brightBlack).toBe(TERMINAL_THEMES.expressive.brightBlack);
    expect(xtermOptionsFor("expressive").theme.brightBlack).toBe(TERMINAL_THEMES.expressive.brightBlack);
    // Still a frosted ground: its background at alpha 0, in the terminal's own colour.
    expect(xtermOptionsFor("expressive", PICTURE).theme.background).toBe(`${TERMINAL_THEMES.expressive.background}00`);
    expect(terminalThemeFor("expressive", PICTURE).background).toBe(TERMINAL_THEMES.expressive.background);
  });

  it("gives every open terminal the lifted theme when the Terminal opacity, the Dim or the ground moves, without making it again", () => {
    const store = createStore<{ choice: ThemeChoice }>()(() => ({ choice: "expressive" }));
    const { feed, move } = groundFeed({ opacity: 0.85, dim: 0.45, plain: true });
    const terminals = [countingTerminal(terminalThemeFor("expressive")), countingTerminal(terminalThemeFor("expressive"))];
    const stop = followPalette(store, () => terminals, feed);
    move({ plain: false, opacity: 0.5 });
    for (const term of terminals) expect(term.options.theme).toEqual(xtermOptionsFor("expressive", PICTURE).theme);
    expect(terminals[0].options.theme, "each terminal has its own copy").not.toBe(terminals[1].options.theme);
    move({ opacity: 0.7 });
    for (const term of terminals) expect(term.options.theme).toEqual(xtermOptionsFor("expressive", { ...PICTURE, opacity: 0.7 }).theme);
    move({ dim: 0.8 });
    for (const term of terminals) expect(term.options.theme).toEqual(xtermOptionsFor("expressive", { ...PICTURE, opacity: 0.7, dim: 0.8 }).theme);
    move({ plain: true });
    for (const term of terminals) expect(term.options.theme?.brightBlack).toBe(TERMINAL_THEMES.expressive.brightBlack);
    stop();
  });

  it("gives every open terminal the text's chosen colour at once, in the palette it was chosen for, and the palette's own back", () => {
    const store = createStore<{ choice: ThemeChoice }>()(() => ({ choice: "calm" }));
    const { feed, move } = groundFeed({ opacity: 0.85, dim: 0.55, plain: true });
    const term = countingTerminal(terminalThemeFor("calm"));
    const stop = followPalette(store, () => [term], feed);
    move({ text: { calm: "#B5E3BE" } });
    expect(term.options.theme).toMatchObject({ foreground: "#B5E3BE", cursor: "#B5E3BE", brightWhite: "#B5E3BE", selectionForeground: TERMINAL_THEMES.calm.foreground });
    // A colour for the other palette changes nothing here, and costs no new atlas.
    move({ text: { calm: "#B5E3BE", expressive: "#F5CF8A" } });
    expect(term.given).toHaveLength(1);
    store.setState({ choice: "expressive" });
    expect(term.options.theme?.foreground).toBe("#F5CF8A");
    move({ text: {} });
    expect(term.options.theme?.foreground).toBe(TERMINAL_THEMES.expressive.foreground);
    stop();
  });

  it("follows the palette too, lifted for the ground it is over", () => {
    const store = createStore<{ choice: ThemeChoice }>()(() => ({ choice: "expressive" }));
    const { feed } = groundFeed({ opacity: 0.85, dim: 0.55, plain: false });
    const term = countingTerminal(terminalThemeFor("expressive"));
    const stop = followPalette(store, () => [term], feed);
    store.setState({ choice: "calm" });
    expect(term.options.theme).toEqual(xtermOptionsFor("calm", { opacity: 0.85, dim: 0.55, plain: false }).theme);
    expect(term.options.theme?.red).not.toBe(TERMINAL_THEMES.calm.red);
    stop();
  });

  it("gives a theme only when the colours would differ: a slider's drag over a ground that lifts nothing never builds xterm's atlas again", () => {
    const store = createStore<{ choice: ThemeChoice }>()(() => ({ choice: "expressive" }));
    const { feed, move } = groundFeed({ opacity: 0.85, dim: 0.45, plain: true });
    const term = countingTerminal(terminalThemeFor("expressive"));
    const stop = followPalette(store, () => [term], feed);
    for (const opacity of [0.8, 0.75, 0.6, 0.5, 1]) move({ opacity });
    move({ dim: 0.7 });
    expect(term.given, "plain Expressive lifts nothing").toHaveLength(0);
    move({ plain: false, opacity: 0.5 });
    expect(term.given).toHaveLength(1);
    // Calm's floor: below it the opacity is the floor's, the same look.
    const calm = createStore<{ choice: ThemeChoice }>()(() => ({ choice: "calm" }));
    const other = groundFeed({ opacity: 0.85, dim: 0.55, plain: false });
    const held = countingTerminal(terminalThemeFor("calm"));
    const stopCalm = followPalette(calm, () => [held], other.feed);
    other.move({ opacity: 0.7 });
    other.move({ opacity: 0.5 });
    expect(held.given).toHaveLength(0);
    stop();
    stopCalm();
  });

  it("stops following the ground once unsubscribed", () => {
    const store = createStore<{ choice: ThemeChoice }>()(() => ({ choice: "expressive" }));
    const { feed, move, listening } = groundFeed({ opacity: 0.85, dim: 0.45, plain: true });
    const term = countingTerminal(terminalThemeFor("expressive"));
    const stop = followPalette(store, () => [term], feed);
    expect(listening()).toBe(1);
    stop();
    expect(listening()).toBe(0);
    move({ plain: false, opacity: 0.5 });
    expect(term.given).toHaveLength(0);
  });
});

describe("frosted terminals: xterm leaves its ground to the body's CSS where the gate holds (./frost.ts)", () => {
  it("frosts every palette's terminals", () => {
    expect(PALETTE_NAMES.filter(frostsTerminals)).toEqual(PALETTE_NAMES);
  });

  it("opens xterm with a ground at alpha 0 in the terminal's own colour, and allowTransparency", () => {
    for (const palette of PALETTE_NAMES) {
      const { allowTransparency, theme } = xtermOptionsFor(palette);
      expect(allowTransparency, palette).toBe(true);
      // Not `transparent`: xterm writes inverse text in the background made opaque, the terminal colour.
      expect(theme.background, palette).toBe(`${TERMINAL_THEMES[palette].background}00`);
      // Every colour it draws is the palette's: the cursor, the selection, the ANSI colours.
      expect({ ...theme, background: TERMINAL_THEMES[palette].background }, palette).toEqual(terminalThemeFor(palette));
    }
    expect(xtermOptionsFor("expressive").theme.background).toBe("#0B0B0E00");
  });

  it("leaves the palette's own theme opaque: the subagents' inks and the ratios above read it", () => {
    expect(TERMINAL_THEMES.expressive.background).toBe("#0B0B0E");
    expect(terminalThemeFor("expressive").background).toBe("#0B0B0E");
  });

  /** A terminal that records the order its options are set in, as xterm applies each at once. */
  function recordingTerminal() {
    const set: string[] = [];
    const values: { theme?: ITheme; allowTransparency?: boolean } = { theme: terminalThemeFor("expressive"), allowTransparency: false };
    const options = {
      get theme() {
        return values.theme;
      },
      set theme(theme: ITheme | undefined) {
        set.push("theme");
        values.theme = theme;
      },
      get allowTransparency() {
        return values.allowTransparency;
      },
      set allowTransparency(allow: boolean | undefined) {
        set.push(`allowTransparency=${String(allow)}`);
        values.allowTransparency = allow;
      },
    };
    return { options, set };
  }

  it("turns a terminal that was opaque translucent, live, allowTransparency before the theme, then leaves it so", () => {
    const store = createStore<{ choice: ThemeChoice }>()(() => ({ choice: "expressive" }));
    const term = recordingTerminal();
    const stop = followPalette(store, () => [term]);
    store.setState({ choice: "calm" });
    expect(term.set).toEqual(["allowTransparency=true", "theme"]);
    expect(term.options.allowTransparency).toBe(true);
    expect(term.options.theme).toEqual(xtermOptionsFor("calm").theme);
    store.setState({ choice: "expressive" });
    expect(term.set).toEqual(["allowTransparency=true", "theme", "theme"]);
    expect(term.options.theme).toEqual(xtermOptionsFor("expressive").theme);
    stop();
  });
});
