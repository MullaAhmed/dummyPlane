import type { ThemeChoice } from "@/app/theme";
import { blend, contrast, fromOklch, oklch } from "./colorMath";
import { GLASS_SCHEMES, hex, TEXT_FLOOR, type GlassLook } from "./glass";

/*
 * The colour a person chose for the text (Settings > Themes > Text, src/app/textColor.ts), made readable.
 *
 * A colour is kept as it was chosen as long as it reads 4.5:1 on every ground it is written on. One that does not is
 * moved in lightness alone, at its own hue, the least that holds: darker on calm's light panes, lighter on a dark
 * ground. Mixing it toward the palette's ink, as glass.ts lifts the palette's own quieter roles, would turn a pink grey
 * on its way to calm's green. The end of the way is black or white, which always reads where the palette's ink does.
 *
 * Two texts are fitted with it: the app's here, a terminal's in terminalInk.ts. Of the app's, the two quieter roles are
 * steps of the colour toward the canvas, as the palette's are of its ink, held at 4.5:1 the same way. The veils, the
 * boundaries, the status colours and the accent are the palette's own whatever is chosen: glass.ts works them out
 * first, and only then is the text fitted on the grounds they make. Nothing chosen, nothing here is written.
 */

/** Which way a colour moves to be read: darker on a light ground, lighter on a dark one. */
export type InkMove = "darker" | "lighter";

export interface FittedInk {
  /** The colour to write in. */
  color: string;
  /** How the colour chosen was moved, or null when it stands as chosen. */
  moved: InkMove | null;
}

/** The least move of `color` in lightness, at its own hue, for which `holds` is true; black or white when none short of it is. */
export function fitInk(color: string, way: InkMove, holds: (candidate: string) => boolean): FittedInk {
  const chosen = color.toUpperCase();
  if (holds(chosen)) return { color: chosen, moved: null };
  const { l, c, h } = oklch(chosen);
  const end = way === "darker" ? 0 : 1;
  const at = (step: number) => fromOklch(l + (end - l) * step, c, h);
  let [low, high] = [0, 1];
  for (let i = 0; i < 12; i++) {
    const mid = (low + high) / 2;
    if (holds(at(mid))) high = mid;
    else low = mid;
  }
  return { color: at(high), moved: way };
}

/** What `holds` asks of a text: its floor (4.5:1 unless said) on every ground of a list. */
export const readsOn = (grounds: readonly string[], floor = TEXT_FLOOR) => (candidate: string) => grounds.every((ground) => contrast(candidate, ground) >= floor);

type Tint = readonly [color: string, alpha: number];

/** What the app's text stands on outside the panes, as tokens.css writes it (textInk.test.ts checks that it does). */
export interface TextScheme {
  way: InkMove;
  /** The opaque grounds: the canvas, a surface, a card, a terminal's head. */
  grounds: readonly string[];
  /** What a hovered and a selected row lay over them (--dp-hover, --dp-accent-soft). */
  hover: Tint;
  soft: Tint;
  /** How far text-2 and text-3 step from the ink toward the canvas: the palette's own steps. */
  quiet: readonly [number, number];
  /** The radial dial's glass: what its filter makes of a colour (each channel, 0 to 1, times `gain` and no more than 1, then `scale` times that plus `lift`, then saturated), the tint over that; then its fills' tints, and the terminal's body it may open over. */
  dial: { lens: readonly [gain: number, scale: number, lift: number, saturation: number]; disc: Tint; wedge: Tint; off: Tint; hub: Tint };
  terminal: string;
}

export const TEXT_SCHEMES: Record<ThemeChoice, TextScheme> = {
  calm: {
    way: "darker",
    grounds: ["#EDE3CC", "#F7F2E8", "#F2EBDB", "#F6F1E6"],
    hover: ["#173F32", 0.06],
    soft: ["#173F32", 0.12],
    quiet: [0.12, 0.25],
    dial: { lens: [1, 0.5, 0.5, 1.8], disc: ["#FFFDF8", 0.1], wedge: ["#FFFFFF", 0.4], off: ["#F4EEE0", 0.84], hub: ["#F2EBDB", 0.55] },
    terminal: "#0F2921",
  },
  expressive: {
    way: "lighter",
    grounds: ["#0E1016", "#17191F", "#1F2128", "#1A1C22"],
    hover: ["#F4F4F1", 0.06],
    soft: ["#F4F4F1", 0.12],
    quiet: [0.19, 0.31],
    dial: { lens: [1.6, 0.37, 0, 1.8], disc: ["#0E0E11", 0.06], wedge: ["#E4E8FF", 0.1], off: ["#FFFFFF", 0.03], hub: ["#0E0E11", 0.4] },
    terminal: "#0B0B0E",
  },
};

/** What the dial's fills lie on over `ground`: its glass (`--dp-dial-glass`, the blur aside) under its tint. */
export function dialGround(ground: string, { lens: [gain, scale, lift, saturation], disc }: Pick<TextScheme["dial"], "lens" | "disc">): string {
  const clip = (tone: number) => Math.min(1, Math.max(0, tone));
  const [r, g, b] = [1, 3, 5].map((at) => clip(clip((parseInt(ground.slice(at, at + 2), 16) / 255) * gain) * scale + lift));
  // CSS's saturate(): each channel's distance from the colour's grey, by the filter's own weights.
  const grey = 0.213 * r + 0.715 * g + 0.072 * b;
  const seen = [r, g, b].map((tone) => Math.round(clip(grey + saturation * (tone - grey)) * 255));
  return blend(`#${seen.map((tone) => tone.toString(16).padStart(2, "0")).join("")}`, ...disc);
}

/** What a chosen text colour writes on <html>; with none chosen they are the tokens' own (tokens.css, glass.ts). */
export const TEXT_VARS = ["--dp-text", "--dp-text-2", "--dp-text-3", "--dp-dial-text", "--dp-dial-text-2", "--dp-dial-text-3"] as const;
export type TextVar = (typeof TEXT_VARS)[number];

export interface AppInk extends FittedInk {
  vars: Record<TextVar, string>;
}

/**
 * The app's text in the colour chosen, in a palette whose panes are `panes` (glass.ts).
 *
 * Two grounds lie darker than the panes' own under calm's ink. A pane over a terminal (the Settings page, a menu) lets its
 * dark body through: the text reads there as far as the palette's ink does, 4.5:1 at the panes' default. The dial opens
 * over anything, a terminal under its light wedges included: its words are fitted on its own tints, further than the app's.
 */
export function appInk(palette: ThemeChoice, chosen: string, { grounds: panes, opacity }: Pick<GlassLook, "grounds" | "opacity">): AppInk {
  const { way, grounds, hover, soft, quiet, dial, terminal } = TEXT_SCHEMES[palette];
  const over = (ground: string, [color, alpha]: Tint) => blend(ground, color, alpha);
  const { canvas, ink: own, pane, terminalOpacityMin } = GLASS_SCHEMES[palette];
  const rest = [...panes.plain, ...grounds];
  const everywhere = [...rest, ...panes.hovered, ...grounds.map((ground) => over(ground, hover)), ...panes.selected, ...grounds.map((ground) => over(ground, soft))];
  const onTerminal = blend(blend(canvas, terminal, terminalOpacityMin), hex(pane), opacity);
  const [onPanes, overTerminal] = [readsOn(everywhere), readsOn([onTerminal], Math.min(TEXT_FLOOR, contrast(own, onTerminal)))];
  const ink = fitInk(chosen, way, (candidate) => onPanes(candidate) && overTerminal(candidate));
  const [second, third] = quiet.map((share) => blend(ink.color, canvas, share));
  // Text-3 is written neither on a selection's tint nor on a hovered row: both step it up to text-2 (index.css, dp-on-soft and bg-dp-hover).
  const text2 = fitInk(second, way, onPanes).color;
  const text3 = fitInk(third, way, readsOn(rest)).color;

  const under = [...grounds, terminal];
  const lit = (behind: readonly string[]) => behind.map((ground) => dialGround(ground, dial)).flatMap((ground) => [over(ground, dial.wedge), over(ground, dial.hub)]);
  const off = under.map((ground) => over(dialGround(ground, dial), dial.off));
  return {
    ...ink,
    vars: {
      "--dp-text": ink.color,
      "--dp-text-2": text2,
      "--dp-text-3": text3,
      "--dp-dial-text": fitInk(ink.color, way, readsOn(lit([...under, "#000000", "#FFFFFF"]))).color,
      "--dp-dial-text-2": fitInk(text2, way, readsOn([...lit(under), ...off.map((ground) => over(ground, soft))])).color,
      "--dp-dial-text-3": fitInk(text3, way, readsOn(off)).color,
    },
  };
}
