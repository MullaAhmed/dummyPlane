/**
 * xterm's colors: terminals stay dark in every palette, on the
 * node body's `--dp-terminal` (the palette's deepest color), and every color
 * xterm draws with is the palette's own, none left to xterm's defaults:
 *
 * - The text, the cursor and the selected text are the palette's light color:
 *   the off-white ink of the dark palette, calm's cream canvas (its green ink
 *   would not show on the green body). `white` and `brightBlack` (dim text,
 *   hints) are that color a step and two steps toward the terminal's body,
 *   mixed in OKLab, so calm's dim text is sage.
 *   `black` is the body a step lighter.
 * - The six hues are tuned per palette in OKLCH: calm's earthy and low in
 *   chroma (terracotta, leaf, wheat, slate, dusty rose, sea glass),
 *   expressive's matched to its status colors. In each, red, green and yellow sit within 10° of the hue of
 *   the palette's danger, ok and wait. Each reads at 5.4:1 at least on the body,
 *   its bright variant (bold text is drawn in it) lighter still, and no two of
 *   the six are closer than 0.07 in OKLab.
 * - The selection is the light color mixed into the body (30%, 18% when the
 *   terminal is unfocused), opaque, and its text is the light color: xterm draws
 *   a selected cell's text in it, whatever color the program chose.
 * - The scrollbar is the light color at the alphas of the app's own scrollbar
 *   thumbs (index.css): 28%, 44% under the pointer, 55% while dragged.
 * - Over a frosted body (./frost.ts) a bright picture shows through, and the colors above are for the opaque body:
 *   given the ground (the Terminal opacity, the Dim, plain or a picture), `terminalThemeFor` lifts each color that
 *   no longer reads 4.5:1 toward the light color, the least that holds, and leaves the others as they are
 *   (src/theme/terminalInk.ts), and writes the text in the color the user chose for it, when they did (Settings > Themes >
 *   Text). The palette's own theme, the one this file holds, is what the tests above read.
 *
 * terminalTheme.test.ts recomputes every ratio from these values.
 */
import type { ITheme } from "@xterm/xterm";
import type { StoreApi } from "zustand";
import type { ThemeChoice } from "@/app/theme";
import { liftTerminalTheme, LIFTED_INKS, terminalInkKey, type TerminalGround, type TerminalGroundFeed, type TerminalInkLook } from "@/theme/terminalInk";

/** Every color xterm draws with, but the overview ruler (off) and the 256-color cube (xterm's, by index). */
export type TerminalTheme = Required<Omit<ITheme, "overviewRulerBorder" | "extendedAnsi">>;

const EXPRESSIVE: TerminalTheme = {
  background: "#0B0B0E",
  foreground: "#F4F4F1",
  cursor: "#F4F4F1",
  cursorAccent: "#0B0B0E",
  selectionBackground: "#515152",
  selectionInactiveBackground: "#353537",
  selectionForeground: "#F4F4F1",
  scrollbarSliderBackground: "#F4F4F147",
  scrollbarSliderHoverBackground: "#F4F4F170",
  scrollbarSliderActiveBackground: "#F4F4F18C",
  black: "#1C1C1F",
  red: "#EA7572",
  green: "#5BA86D",
  yellow: "#D1A057",
  blue: "#6091D8",
  magenta: "#C481C2",
  cyan: "#38AAB4",
  white: "#C5C6C4",
  brightBlack: "#7F7F7F",
  brightRed: "#FE9792",
  brightGreen: "#78C488",
  brightYellow: "#E3B067",
  brightBlue: "#7AACF5",
  brightMagenta: "#E29CDF",
  brightCyan: "#5AC7D1",
  brightWhite: "#F4F4F1",
};

const TERMINAL_THEMES: Record<ThemeChoice, TerminalTheme> = {
  calm: {
    background: "#0F2921",
    foreground: "#EDE3CC",
    cursor: "#EDE3CC",
    cursorAccent: "#0F2921",
    selectionBackground: "#526154",
    selectionInactiveBackground: "#374A40",
    selectionForeground: "#EDE3CC",
    scrollbarSliderBackground: "#EDE3CC47",
    scrollbarSliderHoverBackground: "#EDE3CC70",
    scrollbarSliderActiveBackground: "#EDE3CC8C",
    black: "#223C33",
    red: "#E48A76",
    green: "#75B06F",
    yellow: "#D5AD67",
    blue: "#6B9ECE",
    magenta: "#CE8FB2",
    cyan: "#5BB3AD",
    white: "#BAB9A5",
    brightBlack: "#8E9482",
    brightRed: "#FEAC9A",
    brightGreen: "#94CF8D",
    brightYellow: "#E9C079",
    brightBlue: "#88BCED",
    brightMagenta: "#EFADD1",
    brightCyan: "#7BD3CD",
    brightWhite: "#EDE3CC",
  },
  expressive: { ...EXPRESSIVE },
};

const looks = new Map<string, TerminalInkLook<TerminalTheme>>();

/** The palette's theme held at 4.5:1 over a ground; the same look, kept, for the same ground, so a follower can tell nothing changed. */
export function terminalLookFor(palette: ThemeChoice, ground: TerminalGround): TerminalInkLook<TerminalTheme> {
  const key = terminalInkKey(palette, ground);
  let look = looks.get(key);
  if (!look) {
    if (looks.size > 400) looks.clear();
    looks.set(key, (look = liftTerminalTheme(TERMINAL_THEMES[palette], palette, ground)));
  }
  return look;
}

/**
 * A copy: xterm and its callers may keep or change the object they are given. With a ground, the colors that would
 * not read over it lifted; without, the palette's own (the opaque body's).
 */
export function terminalThemeFor(palette: ThemeChoice, ground?: TerminalGround): TerminalTheme {
  return { ...(ground ? terminalLookFor(palette, ground).theme : TERMINAL_THEMES[palette]) };
}

/** What a look writes of a theme, to tell whether two grounds give a terminal the same colors: lifts differ, a floor's clamp does not. */
function signatureOf(palette: ThemeChoice, look: TerminalInkLook<TerminalTheme>): string {
  return `${palette}|${look.theme.foreground}${LIFTED_INKS.map((name) => look.theme[name]).join("")}`;
}

/** What xterm takes from the palette: its colours, and whether its ground may be translucent. */
export interface XtermColors {
  allowTransparency: boolean;
  theme: TerminalTheme;
}

/**
 * The options xterm opens with and follows. Where terminals are frosted (./frost.ts) xterm paints no ground: its
 * background is the terminal colour at alpha 0, not `transparent`, as xterm writes inverse text in that colour made
 * opaque; allowTransparency has its WebGL renderer draw glyphs on nothing rather than on that colour. The body's CSS
 * lays the tint and the blur, so the opacity the user sets changes CSS alone. The palette's theme is left as it is:
 * the subagents' transcripts and the legibility tests read its background.
 */
/**
 * Terminals are frosted in every palette (the one gate, ./frost.ts). With a `ground`, the colours are lifted for it
 * (terminalThemeFor).
 */
export function xtermOptionsFor(palette: ThemeChoice, ground?: TerminalGround): XtermColors {
  const theme = terminalThemeFor(palette, ground);
  return { allowTransparency: true, theme: { ...theme, background: `${theme.background}00` } };
}

/**
 * Every terminal follows the palette: when the choice changes, each terminal
 * `terminals()` lists gets the new options at once, the whole theme (xterm
 * applies option changes live). xterm 6 takes allowTransparency live too: only
 * the WebGL renderer reads it, in its glyph atlas, which it builds again on any
 * option change. It goes first, so the theme's change builds the atlas with
 * both. Returns the unsubscribe function.
 *
 * With a `ground`, they follow it too: when the Terminal opacity, the Dim, the ground or the text's color changes, each
 * terminal gets the colors lifted for it, without being made again. A theme goes only to terminals whose colors would differ (xterm
 * builds its glyph atlas again on every theme, and a slider drag fires at every step).
 */
export function followPalette<S extends { choice: ThemeChoice }>(
  store: StoreApi<S>,
  terminals: () => Iterable<{ options: { theme?: ITheme; allowTransparency?: boolean } }>,
  ground?: TerminalGroundFeed,
): () => void {
  const signature = () => {
    const { choice } = store.getState();
    return ground ? signatureOf(choice, terminalLookFor(choice, ground.read())) : choice;
  };
  let applied = signature();
  const follow = () => {
    const now = signature();
    if (now === applied) return;
    applied = now;
    const { choice } = store.getState();
    for (const term of terminals()) {
      const { allowTransparency, theme } = xtermOptionsFor(choice, ground?.read());
      if ((term.options.allowTransparency ?? false) !== allowTransparency) term.options.allowTransparency = allowTransparency;
      term.options.theme = theme;
    }
  };
  const stopStore = store.subscribe(follow);
  const stopGround = ground?.subscribe(follow);
  return () => {
    stopStore();
    stopGround?.();
  };
}

export { TERMINAL_THEMES };
