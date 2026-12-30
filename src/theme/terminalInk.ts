import type { ThemeChoice } from "@/app/theme";
import { blend, contrast } from "./colorMath";
import { dimFor, GLASS_SCHEMES, hex, TEXT_FLOOR, terminalOpacityFor } from "./glass";
import { fitInk, readsOn, type InkMove } from "./textInk";

/*
 * The terminal's ANSI colours over a frosted body, held at 4.5:1.
 *
 * A terminal's body is glass like every pane, at the one Opacity over a blur of what lies behind it: the canvas on a plain
 * background, or a picture under the Dim scrim. Expressive's body is the pane itself; Calm's keeps its own dark colour
 * (the theme's `background`), at its floor at least, as its ink is cream. The palette's colours are tuned
 * against the opaque body (terminalTheme.ts), but a bright picture shows through a translucent body, and the lighter
 * ground takes the quieter colours under 4.5:1 (brightBlack, which Claude Code writes its hints in, first).
 *
 * This module is the one place that decides what each colour becomes, as plain strings, with nothing touching the
 * page or xterm: terminalTheme.ts applies it live, legibility.test.ts measures it. Over the lightest ground the body
 * can lie on, every colour that fails is lifted toward the foreground, the least that holds, in the same sRGB mix
 * glass.ts lifts the app's inks with; the ones that already hold are returned byte for byte. The foreground is the
 * ceiling of a lift: no colour is ever brighter than it, which the floor of the body's opacity keeps at 4.5:1 itself.
 *
 * The ground: a terminal's text is light in both palettes, so the worst picture is white in both (a black one only
 * darkens the body), under the Dim the user sets (never under the palette's floor); a plain background is the
 * palette's canvas alone, which is cream in Calm (a light ground too), dark in Expressive. xterm's own
 * `minimumContrastRatio` is not used: it measures against the theme's bare background colour, not the frosted ground,
 * so it never sees the picture, and it lifts toward black or white, not toward the palette's foreground.
 *
 * The text's own colour may be one the user chose (Settings > Themes > Text, `TerminalGround.text`): it is fitted on the
 * same ground at its own hue (textInk.ts) and written as the foreground, the cursor and the bright white, which is the
 * foreground in both palettes and what Claude Code writes its text in. The other colours stay the palette's, lifted toward
 * the palette's own foreground as if none were chosen, and so do the selection's. It reads 4.5:1 on the panels Claude
 * lays under a message too (`black`), and 3:1 on its diff lines' dark green and red: 4.5:1 there would leave pastels alone.
 *
 * Not held, by design: `black` is a ground (text written on it reads 7:1), and faint text (SGR 2). xterm draws faint
 * at half the colour's alpha, so even the foreground reads far lower than a lift could repair at the floors: `faint`
 * says how much, and `short` names it.
 */

/** xterm draws faint text (SGR 2) at this alpha of its colour (addon-webgl's DIM_OPACITY, the DOM renderer's .xterm-dim). */
export const FAINT_ALPHA = 0.5;

/** The colours that are lifted: every ANSI colour that is a text colour (`black` is a ground), the foreground aside. */
export const LIFTED_INKS = [
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;
export type LiftedInk = (typeof LIFTED_INKS)[number];

/** What the maths reads of a terminal theme. */
export type TerminalInks = Record<LiftedInk | "foreground" | "background" | "black" | "cursor", string>;

/** The grounds of Claude's added and removed lines (claude_theme.json: 22 and 52 of the 256 colours), and what a chosen text reads at there. */
export const DIFF_GROUNDS = ["#005F00", "#5F0000"] as const;
export const DIFF_FLOOR = 3;

/** What a terminal's body lies over: the user's settings, held to the palette's floors here. */
export interface TerminalGround {
  /** The panes' Opacity (the palette's floor holds it here). */
  opacity: number;
  /** The Dim of a picture, 0 to 1. */
  dim: number;
  /** The background is the palette's canvas, no picture. */
  plain: boolean;
  /** The colour the user chose for the terminals' text, per palette; none is the theme's own. */
  text?: Partial<Record<ThemeChoice, string>>;
}

export interface TerminalInkLook<T extends TerminalInks> {
  /** terminalInkKey of what this was worked out for. */
  key: string;
  /** The theme given, its failing colours lifted; a copy. */
  theme: T;
  /** How the text's chosen colour was moved to be read; null when it stands, or when none is chosen. */
  moved: InkMove | null;
  /** How far each lifted colour went toward the foreground, 0 to 1; colours that held are not here. */
  steps: Partial<Record<LiftedInk, number>>;
  /** What could not be held: the colours that miss 4.5:1 even as the foreground, and faint text when it does. */
  short: string[];
  /** How the foreground reads at half alpha (faint text) over the worst ground, as a contrast. */
  faint: number;
  /** The reading of the least-reading colour, after the lifts, as a contrast: at least 4.5 unless `short` names a colour. */
  reads: number;
}

/** What a terminal's colours follow: the ground as it is now, and a way to hear when it changes (app/ground.ts gives it). */
export interface TerminalGroundFeed {
  read(): TerminalGround;
  subscribe(listener: () => void): () => void;
}

/** Names the palette and the ground a look is worked out for, after the palette's floors: equal keys give equal looks. */
export function terminalInkKey(palette: ThemeChoice, ground: TerminalGround): string {
  const opacity = terminalOpacityFor(palette, ground.opacity);
  return `${palette}|${ground.plain ? "plain" : `picture@${Math.min(1, dimFor(palette, ground.dim))}`}|${opacity}|${ground.text?.[palette] ?? "own"}`;
}

/** The grounds a body can lie on: its colour at the opacity over what is behind it, over the lightest picture and the darkest. */
function groundsFor(palette: ThemeChoice, own: string, { opacity, dim, plain }: TerminalGround): string[] {
  const { canvas, pane, terminalBody } = GLASS_SCHEMES[palette];
  const body = terminalBody === "pane" ? hex(pane) : own;
  const held = terminalOpacityFor(palette, opacity);
  if (plain) return [blend(canvas, body, held)];
  const scrim = Math.min(1, dimFor(palette, dim));
  return [blend("#FFFFFF", canvas, scrim), blend("#000000", canvas, scrim)].map((behind) => blend(behind, body, held));
}

/**
 * The theme with every failing colour lifted toward the foreground, the least that reads 4.5:1 (glass.ts's floor, with
 * its margin for 8-bit rounding) over the worst ground; nothing lifts where all hold, the colours that hold stay as given.
 * The text's chosen colour, when the ground names one for this palette, is written last.
 */
export function liftTerminalTheme<T extends TerminalInks>(theme: T, palette: ThemeChoice, ground: TerminalGround): TerminalInkLook<T> {
  const grounds = groundsFor(palette, theme.background, ground);
  const reads = (color: string) => Math.min(...grounds.map((behind) => contrast(color, behind)));
  const lifted: T = { ...theme };
  const steps: Partial<Record<LiftedInk, number>> = {};
  const short: string[] = [];
  const ceiling = reads(theme.foreground);
  if (ceiling < TEXT_FLOOR) short.push("foreground");
  for (const name of LIFTED_INKS) {
    const color = theme[name];
    if (reads(color) >= TEXT_FLOOR) continue;
    if (ceiling < TEXT_FLOOR) {
      // Not even the foreground reads: the most a lift can do.
      (lifted as TerminalInks)[name] = theme.foreground;
      steps[name] = 1;
      short.push(name);
      continue;
    }
    let [low, high] = [0, 1];
    for (let i = 0; i < 14; i++) {
      const mid = (low + high) / 2;
      if (reads(blend(color, theme.foreground, mid)) >= TEXT_FLOOR) high = mid;
      else low = mid;
    }
    (lifted as TerminalInks)[name] = blend(color, theme.foreground, high);
    steps[name] = high;
  }
  let moved: InkMove | null = null;
  const chosen = ground.text?.[palette];
  if (chosen) {
    const [onBody, onDiffs] = [readsOn([...grounds, theme.black]), readsOn(DIFF_GROUNDS, DIFF_FLOOR)];
    const fitted = fitInk(chosen, "lighter", (candidate) => onBody(candidate) && onDiffs(candidate));
    Object.assign(lifted, { foreground: fitted.color, cursor: fitted.color, brightWhite: fitted.color });
    delete steps.brightWhite;
    moved = fitted.moved;
  }
  const faint = Math.min(...grounds.map((behind) => contrast(blend(behind, lifted.foreground, FAINT_ALPHA), behind)));
  if (faint < TEXT_FLOOR) short.push("faint foreground");
  const worst = Math.min(reads(lifted.foreground), ...LIFTED_INKS.map((name) => reads(lifted[name])));
  return { key: terminalInkKey(palette, ground), theme: lifted, moved, steps, short, faint, reads: worst };
}
