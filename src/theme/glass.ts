import type { ThemeChoice } from "@/app/theme";
import { blend, luminance } from "./colorMath";

/** WCAG contrast between two colors, with each color's luminance kept: the solver asks the same few colors again and again. */
const lumCache = new Map<string, number>();
const lum = (color: string) => {
  let value = lumCache.get(color);
  if (value === undefined) {
    value = luminance(color);
    if (lumCache.size > 20_000) lumCache.clear();
    lumCache.set(color, value);
  }
  return value;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/*
 * The glass chrome's panes, in both palettes, as the sliders of Settings > Background shape them (src/app/ground.ts):
 *
 *   Frost: the blur of the panes' backdrop, in px. 0 draws none.
 *   Opacity: the alpha of the pane's tint, 55 % to 100 %. The lower it is, the more of the picture shows through. Its
 *   floor is the least at which the status marks still hold 3:1 on the bare pane over the worst picture (2.8:1 at 50 %
 *   in Expressive), and a selected row and a card are still told from their pane while the ink holds 4.5:1.
 *   A page, a pane that fills the window (Settings, Memory, Code, an output's tab, the Chat view: .dp-page), is read at
 *   length and lets much less through: pageOpacity, 86 % where a bar is at 60 %. The same slider moves both.
 *   Terminal opacity: how much of the picture a terminal's body lets through (read by the terminal, not measured here).
 *
 * A lighter pane lets a bright picture through, and the inks the palette writes on it (tokens.css) would stop reading.
 * This module is the one place that decides what each token becomes, as plain strings: ground.ts writes them on <html>,
 * public/first-paint.js paints the same ones before the app loads, and legibility.test.ts measures them. Nothing here
 * touches the page.
 *
 * What it holds: over the worst picture the least Dim allows (white under that scrim for a dark scheme, black for a
 * light one), or over the canvas itself when the background is plain, every text role and the status colours read at
 * 4.5:1 on the pane, and on every ground inside it (a surface, a card, a card on a surface, a field, a hovered row, a
 * selected row and tab), and a control's boundary and the status marks (a dot, a badge, never lifted) read at 3:1. On a
 * plain background nothing is lifted: the inks are the palette's own. It reaches that in two steps:
 *   1. The tints inside a pane (the ink's thin veils that lift a card off its pane) lose strength as the pane gets
 *      lighter, since they are what moves the ground a text stands on toward the text, but never below what is still
 *      seen over the canvas (VISIBLE_CARD, VISIBLE_SELECTION). A selected row or tab keeps the lightest veil the roles
 *      can bear, so it reads more chosen than its neighbours. A tint of the canvas stands in only for a scheme and an
 *      opacity where no ink veil is both legible and seen: none within GLASS_DARK's range.
 *   2. The quieter inks (text-2, text-3, ok, wait, danger) are lifted toward the ink, the least that holds 4.5:1,
 *      never past it; a role that cannot reach it is named in `short`. Text-3 is written neither on a selection's tint
 *      nor on a hovered row: both step it up to text-2 (index.css: dp-on-soft, and the hover fill itself, bg-dp-hover),
 *      so a hover that can be seen costs the greys at rest nothing.
 *
 * The edge of a field (--dp-field-edge: inputs, text areas, selects, the message field) is worked out apart, since it aims
 * at 3:1 and stops there: 3:1 over a white picture would be past 4:1 over a dark one, brighter than the words inside. So it
 * is held on the grounds a field stands on, over the picture's own worst place when that has been read (PictureEnds,
 * src/app/pictureEnds.ts), over the worst picture there is otherwise.
 *
 * The maths takes a scheme: the ink, the pane's base colour, the canvas and the worst picture, with the roles' own
 * values. EXPRESSIVE_GLASS and CALM_GLASS are the two palettes'.
 */

export const GLASS_OPACITY_MIN = 0.55;
export const GLASS_OPACITY_MAX = 1;
export const DEFAULT_GLASS_OPACITY = 0.6;
export const GLASS_FROST_MAX = 40;
export const DEFAULT_GLASS_FROST = 20;
export const TERMINAL_OPACITY_MIN = 0.5;
export const TERMINAL_OPACITY_MAX = 1;
export const DEFAULT_TERMINAL_OPACITY = 0.85;
/** What the terminal's body reads (a number, 0.5 to 1). */
export const TERMINAL_OPACITY_VAR = "--dp-terminal-opacity";

/** WCAG's floors, and the room kept over them for the browser's own 8-bit rounding of each layer it composes. */
const MARGIN = 0.02;
export const TEXT_FLOOR = 4.5 + MARGIN;
const BOUNDARY_FLOOR = 3 + MARGIN;

type RGB = readonly [number, number, number];

/** The roles that are lifted. */
export const LIFTED_ROLES = ["--dp-text-2", "--dp-text-3", "--dp-ok", "--dp-wait", "--dp-danger"] as const;
type Role = (typeof LIFTED_ROLES)[number];
/** The tints inside a pane. */
export const PANE_TINTS = ["--dp-glass-inner", "--dp-glass-inner-2", "--dp-glass-hover", "--dp-glass-soft", "--dp-glass-tab-on", "--dp-glass-field"] as const;
type TintToken = (typeof PANE_TINTS)[number];

/** What a palette gives the maths. */
export interface GlassScheme {
  /** Names the scheme in what is remembered. */
  name: string;
  /** The palette's canvas, and its ink (text, and the veils that lift a card). */
  canvas: string;
  ink: string;
  /** The pane's base color: the tint a pane is, before its opacity. */
  pane: RGB;
  /** The worst picture a pane can lie over, before the scrim: white under a dark scheme's ink, black under a light one's. */
  picture: string;
  /** The roles that are lifted, as tokens.css gives them before any lift. */
  roles: Record<Role, string>;
  /** The tints inside a pane, as the ink's alpha at full strength. */
  tints: Record<TintToken, number>;
  /** A control's boundary: the ink's alpha before any lift. */
  lineStrong: number;
  /** The edge of a field: the ink's alpha that reads 3:1 at least on every opaque ground and on a pane over the canvas. */
  fieldEdge: number;
  /** How much of danger a selected row writes it in (--dp-danger-on-soft: danger at this share, the ink for the rest). */
  dangerOnSoft: number;
  /** The status marks (--dp-wait-mark, --dp-ok-mark, --dp-danger-mark): never lifted, held at 3:1 by the tints. */
  marks: Record<MarkToken, string>;
  /** The least Dim over a picture: the scrim under which every role and mark can still be held at the Opacity floor. */
  dimMin: number;
  /** The least opacity of a terminal's body: where its ink holds 4.5:1 over the brightest picture and the lifts that keep every colour at it leave the hues apart (terminalInk.ts). */
  terminalOpacityMin: number;
}

/** The status marks, as tokens.css names them. */
export const MARK_TOKENS = ["--dp-wait-mark", "--dp-ok-mark", "--dp-danger-mark"] as const;
type MarkToken = (typeof MARK_TOKENS)[number];

/**
 * Expressive's glass, as tokens.css writes it (glass.test.ts checks that it does): a dark pane, its worst picture white.
 * Its Dim floor is 45%: under it, at the Opacity floor, no ink veil both keeps the marks at 3:1 and is seen.
 */
export const EXPRESSIVE_GLASS: GlassScheme = {
  name: "expressive",
  canvas: "#0E1016",
  ink: "#F4F4F1",
  pane: [20, 22, 29],
  picture: "#FFFFFF",
  roles: { "--dp-text-2": "#C9CACD", "--dp-text-3": "#ADAFB5", "--dp-ok": "#7CC492", "--dp-wait": "#DDAA62", "--dp-danger": "#F09591" },
  tints: { "--dp-glass-inner": 0.04, "--dp-glass-inner-2": 0.06, "--dp-glass-hover": 0.06, "--dp-glass-soft": 0.12, "--dp-glass-tab-on": 0.1, "--dp-glass-field": 0.06 },
  lineStrong: 0.45,
  fieldEdge: 0.33,
  dangerOnSoft: 0.7,
  marks: { "--dp-wait-mark": "#DDAA62", "--dp-ok-mark": "#7CC492", "--dp-danger-mark": "#F09591" },
  dimMin: 0.45,
  terminalOpacityMin: 0.5,
};

/**
 * Calm's glass: a cream pane (its surface) with veils of the deep green ink, its worst picture black under the cream
 * scrim. Its Dim floor is higher than Expressive's: under 55% the bare pane over a black picture holds the marks under
 * 3:1 at the Opacity floor. Its terminals are dark under a cream ink, which a bright picture or the cream canvas shows
 * through: their body keeps 85% at least. Under it the lifts that hold every colour at 4.5:1 (terminalInk.ts) take the
 * hues within 0.05 of each other in OKLab (0.047 at 80%, 0.009 at 70%), and the colours turn to cream.
 */
export const CALM_GLASS: GlassScheme = {
  name: "calm",
  canvas: "#EDE3CC",
  ink: "#173F32",
  pane: [247, 242, 232],
  picture: "#000000",
  roles: { "--dp-text-2": "#315344", "--dp-text-3": "#4D6859", "--dp-ok": "#356A44", "--dp-wait": "#7A5418", "--dp-danger": "#9A3B2C" },
  tints: { "--dp-glass-inner": 0.025, "--dp-glass-inner-2": 0.04, "--dp-glass-hover": 0.05, "--dp-glass-soft": 0.09, "--dp-glass-tab-on": 0.07, "--dp-glass-field": 0.04 },
  lineStrong: 0.6,
  fieldEdge: 0.56,
  dangerOnSoft: 0.7,
  marks: { "--dp-wait-mark": "#7A5418", "--dp-ok-mark": "#356A44", "--dp-danger-mark": "#9A3B2C" },
  dimMin: 0.55,
  terminalOpacityMin: 0.85,
};

/** Each palette's glass. */
export const GLASS_SCHEMES: Record<ThemeChoice, GlassScheme> = { calm: CALM_GLASS, expressive: EXPRESSIVE_GLASS };

/** The tints below the point where they would be ink veils: a canvas tint reads about this much weaker, so it is given more. */
const CANVAS_GAIN = 1.5;
/** The ink veils keep at least this much of their strength; under it they give way to a canvas tint. */
const INK_STRENGTH_MIN = 0.25;
/** How far past the lift the bare pane needs a role may be lifted more, so that a card or a row holds it: past this the tints weaken instead. */
const EXTRA_LIFT_MAX = 0.1;
/**
 * What the tints must be told by, over the canvas alone (the ground of every built-in picture, all of them dark): a
 * card, a hovered row and a field from their pane at least this much (contrast), a selected row and tab at least the
 * second. A canvas tint cannot reach it there, since it adds nothing to a pane that already reads as the canvas.
 */
const VISIBLE_CARD = 1.05;
const VISIBLE_SELECTION = 1.1;
/**
 * A row under the pointer is its own feedback (menu rows, agent rows: nothing else changes), so it is not weakened with
 * the cards: it is raised to the least that is told from the pane at this contrast, up to the palette's own veil (Calm's
 * reads about 1.1 at full strength). A selected row and tab are raised in step, so a
 * chosen row still weighs more than one pointed at.
 */
const AIMED_HOVER = 1.14;
const AIMED_SELECTION = 1.24;
/**
 * A selected row or tab stays an ink veil, lighter than the cards and the pane it lies on (a darker one reads as less
 * chosen than its neighbours), as long as lifting the roles it holds costs no more than this beyond the rest. Its veil
 * weakens to the least that is still seen, then gives way to a stronger canvas tint (SELECTION_CANVAS_GAIN).
 */
const SELECTION_EXTRA_LIFT_MAX = 0.25;
const SELECTION_INK_MIN = 0.25;
const SELECTION_CANVAS_GAIN = 2.5;

/** A field's edge under the pointer: this much more of the ink than at rest, a step that is seen (3:1 to about 5:1). */
const FIELD_HOVER_STEP = 0.16;

/** The lightest and the darkest place of a picture as a pane sees it (blurred), before the scrim. */
export interface PictureEnds {
  light: string;
  dark: string;
}

/** Everything this module writes on <html>, in the order it is documented. */
export const GLASS_VARS = [
  "--dp-glass-opacity",
  "--dp-glass-frost",
  "--dp-glass-pane",
  "--dp-glass-solid",
  "--dp-glass-blur",
  "--dp-glass-blur-node",
  "--dp-glass-group-blur",
  "--dp-glass-inner",
  "--dp-glass-inner-2",
  "--dp-glass-hover",
  "--dp-glass-hover-tone",
  "--dp-glass-hover-alpha",
  "--dp-glass-soft",
  "--dp-glass-tab-on",
  "--dp-glass-field",
  "--dp-line-strong",
  "--dp-field-edge",
  "--dp-field-edge-hover",
  "--dp-text-2",
  "--dp-text-3",
  "--dp-ok",
  "--dp-wait",
  "--dp-danger",
] as const;
export type GlassVar = (typeof GLASS_VARS)[number];

/** What public/first-paint.js cannot work out itself: the inks, the tints and the boundary (it derives the pane's own tokens from Frost and Opacity). */
const PANE_VARS: readonly GlassVar[] = ["--dp-glass-opacity", "--dp-glass-frost", "--dp-glass-pane", "--dp-glass-solid", "--dp-glass-blur", "--dp-glass-blur-node", "--dp-glass-group-blur"];
export const GLASS_LOOK_VARS: readonly GlassVar[] = GLASS_VARS.filter((name) => !PANE_VARS.includes(name));

/** The part of a look that the first paint takes as written. */
export function mirroredLook(look: GlassLook): Record<string, string> {
  return Object.fromEntries(GLASS_LOOK_VARS.map((name) => [name, look.vars[name]]));
}

export interface GlassLook {
  vars: Record<GlassVar, string>;
  /** The pane's alpha, as held to its range. */
  opacity: number;
  /** 1 is today's ink veils, 0 none; -1 the canvas's tints (cards, hovers, fields): chosen by opacity. */
  strength: number;
  /** The same for a selected row and tab: 1 to 0.25 of the ink veil, or -1 for a stronger canvas tint. */
  selection: number;
  /** The roles that could not reach their floor on a ground, as `role on ground`: empty when all hold. */
  short: string[];
  /** What a text stands on inside a pane over the worst ground, and on a selection's tint: what a chosen text colour is fitted on (textInk.ts). */
  grounds: { plain: string[]; hovered: string[]; selected: string[] };
}

/** An opacity from a slider or a saved setting: held to its range, to two decimals (the step is 0.05). */
export function clampOpacity(value: unknown): number {
  const v = typeof value === "number" && Number.isFinite(value) ? value : DEFAULT_GLASS_OPACITY;
  return Math.round(Math.min(GLASS_OPACITY_MAX, Math.max(GLASS_OPACITY_MIN, v)) * 100) / 100;
}

/** How much of what a bar lets through a page still does. */
const PAGE_SHARE = 0.35;

/** The opacity of a page for the panes': 0.86 at the default 0.6, 0.84 at the least, solid where they are. */
export function pageOpacity(opacity: number): number {
  return clampOpacity(1 - (1 - clampOpacity(opacity)) * PAGE_SHARE);
}

/** A page's own tokens, each with the token of the look worked out at its opacity: index.css hands them to what a page holds (.dp-page). */
export const PAGE_VARS = {
  "--dp-page-pane": "--dp-glass-pane",
  "--dp-page-solid": "--dp-glass-solid",
  "--dp-page-inner": "--dp-glass-inner",
  "--dp-page-inner-2": "--dp-glass-inner-2",
  "--dp-page-hover": "--dp-glass-hover",
  "--dp-page-hover-alpha": "--dp-glass-hover-alpha",
  "--dp-page-soft": "--dp-glass-soft",
  "--dp-page-tab-on": "--dp-glass-tab-on",
  "--dp-page-field": "--dp-glass-field",
  "--dp-page-line-strong": "--dp-line-strong",
  "--dp-page-field-edge": "--dp-field-edge",
  "--dp-page-field-edge-hover": "--dp-field-edge-hover",
  "--dp-page-text-2": "--dp-text-2",
  "--dp-page-text-3": "--dp-text-3",
  "--dp-page-ok": "--dp-ok",
  "--dp-page-wait": "--dp-wait",
  "--dp-page-danger": "--dp-danger",
} as const satisfies Record<string, GlassVar>;
export type PageVar = keyof typeof PAGE_VARS;

/** A terminal's opacity from a slider or a saved setting: held to its range, to two decimals. */
export function clampTerminalOpacity(value: unknown): number {
  const v = typeof value === "number" && Number.isFinite(value) ? value : DEFAULT_TERMINAL_OPACITY;
  return Math.round(Math.min(TERMINAL_OPACITY_MAX, Math.max(TERMINAL_OPACITY_MIN, v)) * 100) / 100;
}

/** A frost from a slider or a saved setting: held to its range, whole pixels. */
export function clampFrost(value: unknown): number {
  const v = typeof value === "number" && Number.isFinite(value) ? value : DEFAULT_GLASS_FROST;
  return Math.round(Math.min(GLASS_FROST_MAX, Math.max(0, v)));
}

export const hex = ([r, g, b]: RGB) => "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
const rgbOf = (color: string): RGB => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) as unknown as RGB;
/** An alpha as CSS carries it: three decimals at most, no trailing zeros. */
const alphaText = (alpha: number) => String(Math.round(alpha * 1000) / 1000);
const rgba = (rgb: RGB, alpha: number) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alphaText(alpha)})`;
const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** The opacities the slider offers, from its least to its most. */
export const OPACITY_STEPS = Array.from({ length: Math.round((GLASS_OPACITY_MAX - GLASS_OPACITY_MIN) / 0.05) + 1 }, (_, i) => Math.round((GLASS_OPACITY_MIN + i * 0.05) * 100) / 100);

/**
 * The first of `candidates`, ordered from the strongest tint to the weakest, that `holds`. A weaker tint only makes a
 * ground darker, so what holds for one holds for every weaker: a bisection finds it, and the last always stands.
 */
function firstThatHolds<T>(candidates: readonly T[], holds: (candidate: T) => boolean): T {
  let [low, high] = [0, candidates.length - 1];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (holds(candidates[mid])) high = mid;
    else low = mid + 1;
  }
  return candidates[low];
}

/** What a selected row and a selected tab are tinted with: a veil of the ink or of the canvas, as an alpha each. */
interface Selection {
  /** 1 to SELECTION_INK_MIN of the ink veil's full strength; -1 for the canvas's. */
  scale: number;
  rgb: RGB;
  soft: number;
  tab: number;
}

interface Grounds {
  /** Roles that stand on a plain ground. */
  plain: Record<string, string>;
  /** Roles that stand on a row under the pointer: its tertiary text is lifted to text-2. */
  hovered: Record<string, string>;
  /** Roles that stand on a selection's tint: a selected row lifts its tertiary text to text-2 and writes danger its own way. */
  selected: Record<string, string>;
}

/** Everything the maths needs of one scheme, closed over it, with its own memory. */
function solverFor(scheme: GlassScheme) {
  const [canvasRgb, inkRgb] = [rgbOf(scheme.canvas), rgbOf(scheme.ink)];
  const paneHex = hex(scheme.pane);

  /** The pane over the canvas, opaque: what must hide what scrolls under it. */
  const solidPane = (opacity: number) => hex([0, 1, 2].map((i) => Math.round(canvasRgb[i] + (scheme.pane[i] - canvasRgb[i]) * opacity)) as unknown as RGB);

  /** The tints at a strength: the ink's veils (1 to 0), or the canvas's (under 0). */
  const tintsAt = (strength: number) => {
    const rgb = strength >= 0 ? inkRgb : canvasRgb;
    const gain = strength >= 0 ? strength : -strength * CANVAS_GAIN;
    const alpha = Object.fromEntries(Object.entries(scheme.tints).map(([token, base]) => [token, round3(base * gain)])) as Record<TintToken, number>;
    return { rgb, alpha };
  };

  const selectionAt = (scale: number): Selection => {
    const gain = scale >= 0 ? scale : SELECTION_CANVAS_GAIN;
    return { scale, rgb: scale >= 0 ? inkRgb : canvasRgb, soft: round3(scheme.tints["--dp-glass-soft"] * gain), tab: round3(scheme.tints["--dp-glass-tab-on"] * gain) };
  };

  /** The grounds a text can stand on inside a pane that lies over `picture`, each as the browser composes it. */
  const groundsAt = (picture: string, opacity: number, strength: number, selection: Selection, hover = strength): Grounds => {
    const { rgb, alpha } = tintsAt(strength);
    const tint = hex(rgb);
    const pane = blend(picture, paneHex, opacity);
    const surface = blend(pane, tint, alpha["--dp-glass-inner"]);
    return {
      plain: {
        pane,
        surface,
        card: blend(pane, tint, alpha["--dp-glass-inner-2"]),
        "card on a surface": blend(surface, tint, alpha["--dp-glass-inner-2"]),
        field: blend(pane, tint, alpha["--dp-glass-field"]),
        "field on a surface": blend(surface, tint, alpha["--dp-glass-field"]),
      },
      hovered: {
        "hovered row": blend(pane, tint, tintsAt(hover).alpha["--dp-glass-hover"]),
        "hovered row on a surface": blend(surface, tint, tintsAt(hover).alpha["--dp-glass-hover"]),
      },
      selected: { "selected row": blend(pane, hex(selection.rgb), selection.soft), "selected tab": blend(pane, hex(selection.rgb), selection.tab) },
    };
  };

  /**
   * The least step of `color` toward the ink that reaches `floor` on every ground; the ink itself, and the ground it
   * misses, when none does. `soft` are grounds where the role is written as danger-on-soft, danger mixed toward the ink.
   */
  const lift = (color: string, grounds: Record<string, string>, floor: number, soft: Record<string, string> = {}) => {
    const at = (step: number) => blend(color, scheme.ink, step);
    const plain = Object.entries(grounds);
    const mixed = Object.entries(soft);
    const least = (candidate: string) => {
      let low = Infinity;
      for (const [, ground] of plain) low = Math.min(low, contrast(candidate, ground));
      if (mixed.length > 0) {
        const written = blend(scheme.ink, candidate, scheme.dangerOnSoft);
        for (const [, ground] of mixed) low = Math.min(low, contrast(written, ground));
      }
      return low;
    };
    if (least(color) >= floor) return { color, step: 0, missed: null as string | null };
    if (least(at(1)) < floor) {
      const full = at(1);
      const written = blend(scheme.ink, full, scheme.dangerOnSoft);
      const reads = [...plain.map(([name, ground]) => [name, contrast(full, ground)] as const), ...mixed.map(([name, ground]) => [name, contrast(written, ground)] as const)];
      const worst = reads.sort(([, a], [, b]) => a - b)[0][0];
      return { color: full, step: 1, missed: worst as string | null };
    }
    let [low, high] = [0, 1];
    for (let i = 0; i < 12; i++) {
      const mid = (low + high) / 2;
      if (least(at(mid)) >= floor) high = mid;
      else low = mid;
    }
    return { color: at(high), step: high, missed: null as string | null };
  };

  /** The least ink alpha, from `from` up, whose boundary reaches `floor` on every ground; painted over a `fill` of its own, when it has one. */
  const liftBoundary = (grounds: string[], from: number, floor: number, fill = (ground: string) => ground) => {
    const reads = (alpha: number) => grounds.every((ground) => contrast(blend(fill(ground), scheme.ink, alpha), ground) >= floor);
    if (reads(from)) return { alpha: from, reached: true };
    if (!reads(1)) return { alpha: 1, reached: false };
    let [low, high] = [from, 1];
    for (let i = 0; i < 12; i++) {
      const mid = (low + high) / 2;
      if (reads(round3(mid))) high = mid;
      else low = mid;
    }
    return { alpha: Math.ceil(high * 1000) / 1000, reached: true };
  };

  /** The roles lifted on the grounds they stand on, the boundary lifted on all of them. */
  const inks = (g: Grounds) => {
    const pointed = { ...g.plain, ...g.hovered };
    const everywhere = { ...pointed, ...g.selected };
    const colors = {} as Record<Role, string>;
    const steps = {} as Record<Role, number>;
    const short: string[] = [];
    for (const role of LIFTED_ROLES) {
      const base = scheme.roles[role];
      // text-3 is written neither on a hovered row nor on a selection's tint: both lift it to text-2. Danger is, as danger-on-soft, danger mixed toward the ink.
      const result = role === "--dp-text-3" ? lift(base, g.plain, TEXT_FLOOR) : role === "--dp-danger" ? lift(base, pointed, TEXT_FLOOR, g.selected) : lift(base, everywhere, TEXT_FLOOR);
      colors[role] = result.color;
      steps[role] = result.step;
      if (result.missed) short.push(`${role} on the ${result.missed}`);
    }
    const boundary = liftBoundary(Object.values(everywhere), scheme.lineStrong, BOUNDARY_FLOOR);
    if (!boundary.reached) short.push("--dp-line-strong on a ground of the pane");
    // The marks are never lifted: a ground they do not hold 3:1 on is one the tints must not make.
    for (const mark of MARK_TOKENS) {
      for (const [name, ground] of Object.entries(everywhere)) {
        if (contrast(scheme.marks[mark], ground) < BOUNDARY_FLOOR) {
          short.push(`${mark} on the ${name}`);
          break;
        }
      }
    }
    return { colors, steps, boundary: boundary.alpha, short };
  };
  type Inks = ReturnType<typeof inks>;

  /** The strengths tried, from today's veils down to the weakest ink one, then the canvas's. */
  const STRENGTHS = [...Array.from({ length: Math.round((1 - INK_STRENGTH_MIN) / 0.05) + 1 }, (_, i) => Math.round((1 - i * 0.05) * 100) / 100), -1];
  /** The selection's tints tried, from the ink veil at full strength to its least, then the canvas's. */
  const SELECTIONS = [...Array.from({ length: Math.round((1 - SELECTION_INK_MIN) / 0.05) + 1 }, (_, i) => selectionAt(Math.round((1 - i * 0.05) * 100) / 100)), selectionAt(-1)];

  const strengthMemo = new Map<string, number>();
  const scaleMemo = new Map<string, number>();

  /** How well a veil of `alpha` in `rgb` is told from a pane over the canvas alone, as a contrast. */
  const seen = (opacity: number, rgb: RGB, alpha: number) => {
    const pane = blend(scheme.canvas, paneHex, opacity);
    return contrast(blend(pane, hex(rgb), alpha), pane);
  };
  const cardSeen = (opacity: number, strength: number) => {
    const { rgb, alpha } = tintsAt(strength);
    return seen(opacity, rgb, alpha["--dp-glass-inner-2"]);
  };
  const selectionSeen = (opacity: number, selection: Selection) => seen(opacity, selection.rgb, selection.soft);

  /**
   * The inner tints for this opacity: the strongest ink veil whose roles can be lifted within the budget, but never
   * weaker than the least that is seen over the canvas (the lifts are the price of that), and a canvas tint when no ink
   * veil both holds the roles over the worst picture and is seen: the cards, hovers and fields.
   */
  const plainStrengthAt = (opacity: number, picture: string): number => {
    const key = `${opacity}|${picture}`;
    const known = strengthMemo.get(key);
    if (known !== undefined) return known;
    const bare = inks({ plain: { pane: blend(picture, paneHex, opacity) }, hovered: {}, selected: {} });
    // The selection asks nothing here: a canvas tint is always darker than what it lies on.
    const darker = selectionAt(-1);
    const tried = new Map<number, { legible: boolean; roomy: boolean }>();
    const holds = (strength: number) => {
      let result = tried.get(strength);
      if (!result) {
        const g = groundsAt(picture, opacity, strength, darker);
        const look = inks(g);
        const text = Object.values({ ...g.plain, ...g.hovered }).every((ground) => contrast(scheme.ink, ground) >= TEXT_FLOOR);
        const roomy = LIFTED_ROLES.every((role) => look.steps[role] - bare.steps[role] <= EXTRA_LIFT_MAX + 1e-9);
        tried.set(strength, (result = { legible: text && look.short.length === 0, roomy }));
      }
      return result;
    };
    // The last strength (the canvas's) holds by itself: every ground is then darker than the bare pane.
    const legible = firstThatHolds(STRENGTHS, (strength) => strength === -1 || holds(strength).legible);
    const roomy = firstThatHolds(STRENGTHS, (strength) => strength === -1 || (holds(strength).legible && holds(strength).roomy));
    const inkStrengths = STRENGTHS.slice(0, -1);
    const faintest = [...inkStrengths].reverse().find((strength) => cardSeen(opacity, strength) >= VISIBLE_CARD);
    const found = legible === -1 || faintest === undefined || legible < faintest ? -1 : Math.max(roomy, faintest);
    strengthMemo.set(key, found);
    return found;
  };

  /**
   * The selection's tint for this opacity, as the inner tints': the lightest ink veil the roles can bear within the
   * budget, never weaker than the least that is seen over the canvas, and the canvas's when none both holds and is seen.
   */
  const selectionScaleAt = (opacity: number, picture: string, strength: number): number => {
    const key = `${opacity}|${picture}|${strength}`;
    const known = scaleMemo.get(key);
    if (known !== undefined) return known;
    const base = inks(groundsAt(picture, opacity, strength, selectionAt(-1)));
    const tried = new Map<number, { legible: boolean; roomy: boolean }>();
    const holds = (selection: Selection) => {
      let result = tried.get(selection.scale);
      if (!result) {
        const g = groundsAt(picture, opacity, strength, selection);
        const look = inks(g);
        const text = Object.values(g.selected).every((ground) => contrast(scheme.ink, ground) >= TEXT_FLOOR);
        const roomy = LIFTED_ROLES.every((role) => look.steps[role] - base.steps[role] <= SELECTION_EXTRA_LIFT_MAX + 1e-9);
        tried.set(selection.scale, (result = { legible: text && look.short.length === 0, roomy }));
      }
      return result;
    };
    const legible = firstThatHolds(SELECTIONS, (selection) => selection.scale === -1 || holds(selection).legible).scale;
    const roomy = firstThatHolds(SELECTIONS, (selection) => selection.scale === -1 || (holds(selection).legible && holds(selection).roomy)).scale;
    const inkSelections = SELECTIONS.slice(0, -1);
    const faintest = [...inkSelections].reverse().find((selection) => selectionSeen(opacity, selection) >= VISIBLE_SELECTION)?.scale;
    const found = legible === -1 || faintest === undefined || legible < faintest ? -1 : Math.max(roomy, faintest);
    scaleMemo.set(key, found);
    return found;
  };

  /** The least ink strength, from the weakest up, that `seenAt` tells from the pane at `aim`; full strength when none does. */
  const aimed = (seenAt: (strength: number) => number, aim: number) => [...STRENGTHS.slice(0, -1)].reverse().find((strength) => seenAt(strength) >= aim) ?? 1;

  /**
   * The tints and the lifts for an opacity. Each is never stronger than the next step up the slider has (a weaker tint
   * is a darker ground, so it holds wherever the stronger did), so a drag never flips back and forth.
   */
  const solve = (opacity: number, picture: string): { strength: number; hover: number; selection: Selection; grounds: Grounds; look: Inks } => {
    const steps = [opacity, ...OPACITY_STEPS.filter((step) => step > opacity)];
    const strength = Math.min(...steps.map((step) => plainStrengthAt(step, picture)));
    const scale = Math.min(...steps.map((step) => selectionScaleAt(step, picture, strength)));
    // Neither is raised past what every ink and mark still holds on it: it steps back down until they do.
    const raise = (from: number, to: number, grounds: (at: number) => Grounds) => {
      for (const step of STRENGTHS) {
        if (step > to || step <= from) continue;
        const g = grounds(step);
        if (inks(g).short.length === 0 && Object.values({ ...g.plain, ...g.hovered, ...g.selected }).every((ground) => contrast(scheme.ink, ground) >= TEXT_FLOOR)) return step;
      }
      return from;
    };
    // Under 0 the tints are the canvas's, which no floor of the ink's applies to.
    const picked = scale < 0 ? scale : raise(scale, aimed((s) => selectionSeen(opacity, selectionAt(s)), AIMED_SELECTION), (s) => groundsAt(picture, opacity, strength, selectionAt(s)));
    const selection = selectionAt(picked);
    const hover = strength < 0 ? strength : raise(strength, aimed((s) => seen(opacity, inkRgb, tintsAt(s).alpha["--dp-glass-hover"]), AIMED_HOVER), (s) => groundsAt(picture, opacity, strength, selection, s));
    const grounds = groundsAt(picture, opacity, strength, selection, hover);
    return { strength, hover, selection, grounds, look: inks(grounds) };
  };

  /**
   * The edge of a field for a look: over its own fill, against the ground it stands on, a pane, a surface or a card. Over
   * the picture's own worst place when it is known; the canvas alone always counts (a picture not
   * read yet, and the plain background).
   */
  const fieldEdge = (opacity: number, strength: number, selection: Selection, dim: number, seen: string) => {
    const { rgb, alpha } = tintsAt(strength);
    const under = [blend(seen, scheme.canvas, dim), scheme.canvas].flatMap((ground) => {
      const { pane, surface, card, "card on a surface": nested } = groundsAt(ground, opacity, strength, selection).plain;
      return [pane, surface, card, nested];
    });
    return liftBoundary(under, scheme.fieldEdge, BOUNDARY_FLOOR, (ground) => blend(ground, hex(rgb), alpha["--dp-glass-field"])).alpha;
  };

  const memo = new Map<string, GlassLook>();

  return (frost: number, opacity: number, dim: number, seen: string = scheme.picture): GlassLook => {
    const key = `${frost}|${opacity}|${dim}|${seen}`;
    const known = memo.get(key);
    if (known) return known;
    const picture = blend(scheme.picture, scheme.canvas, dim);
    const { strength, hover, selection, grounds, look } = solve(opacity, picture);
    const { rgb, alpha } = tintsAt(strength);
    // On a plain background the edge is the palette's own, as every ink is.
    const edge = dim === 1 ? scheme.fieldEdge : fieldEdge(opacity, strength, selection, dim, seen);
    const hoverAlpha = tintsAt(hover).alpha["--dp-glass-hover"];
    const vars = {
      "--dp-glass-opacity": alphaText(opacity),
      "--dp-glass-frost": `${frost}px`,
      "--dp-glass-pane": rgba(scheme.pane, opacity),
      "--dp-glass-solid": solidPane(opacity),
      "--dp-glass-blur": frost === 0 ? "none" : `blur(${frost}px) saturate(1.5)`,
      "--dp-glass-blur-node": frost === 0 ? "none" : `blur(${Math.round(frost * 0.6)}px) saturate(1.3)`,
      // A blur of 0 px is still a filter, drawn at each frame: none, as the panes'.
      "--dp-glass-group-blur": frost === 0 ? "none" : `blur(${frost * 0.5}px) saturate(1.4)`,
      "--dp-glass-inner": rgba(rgb, alpha["--dp-glass-inner"]),
      "--dp-glass-inner-2": rgba(rgb, alpha["--dp-glass-inner-2"]),
      "--dp-glass-hover": rgba(rgb, hoverAlpha),
      "--dp-glass-hover-tone": hex(rgb),
      "--dp-glass-hover-alpha": alphaText(hoverAlpha),
      "--dp-glass-soft": rgba(selection.rgb, selection.soft),
      "--dp-glass-tab-on": rgba(selection.rgb, selection.tab),
      "--dp-glass-field": rgba(rgb, alpha["--dp-glass-field"]),
      "--dp-line-strong": rgba(inkRgb, look.boundary),
      "--dp-field-edge": rgba(inkRgb, edge),
      "--dp-field-edge-hover": rgba(inkRgb, Math.min(1, edge + FIELD_HOVER_STEP)),
      "--dp-text-2": look.colors["--dp-text-2"],
      "--dp-text-3": look.colors["--dp-text-3"],
      "--dp-ok": look.colors["--dp-ok"],
      "--dp-wait": look.colors["--dp-wait"],
      "--dp-danger": look.colors["--dp-danger"],
    } satisfies Record<GlassVar, string>;
    const result: GlassLook = { vars, opacity, strength, selection: selection.scale, short: look.short, grounds: { plain: Object.values(grounds.plain), hovered: Object.values(grounds.hovered), selected: Object.values(grounds.selected) } };
    memo.set(key, result);
    return result;
  };
}

const solvers = new Map<string, ReturnType<typeof solverFor>>();

/**
 * Every glass token for a frost (px) and an opacity, held to what `legibility.test.ts` measures. `dim` is the least
 * Dim the picture can have (the scheme's dimMin): the worst ground a pane can lie over is the scheme's worst picture
 * under that scrim; 1 is the canvas alone, a plain background. The scheme is Expressive's unless another is given. `ends`
 * are the picture's own, when they were read: the edge of a field alone is worked out over them.
 */
export function glassLook(frostRaw: number, opacityRaw: number, dim: number, scheme: GlassScheme = EXPRESSIVE_GLASS, ends: PictureEnds | null = null): GlassLook {
  const key = JSON.stringify(scheme);
  let solve = solvers.get(key);
  if (!solve) solvers.set(key, (solve = solverFor(scheme)));
  // The worst place is the lightest under a light ink, the darkest under a dark one.
  const seen = ends ? (luminance(scheme.ink) > luminance(scheme.canvas) ? ends.light : ends.dark) : undefined;
  return solve(clampFrost(frostRaw), clampOpacity(opacityRaw), dim, seen);
}

/**
 * A palette's glass for its background: over a picture, held over the worst one the Dim the user set lets through (the
 * picture is never drawn lighter than that: `dimFor`), so a darker picture lifts the quiet inks less and keeps them
 * apart; without a Dim, the palette's floor. On a plain background, over the canvas alone, where nothing is lifted.
 */
export function paletteLook(palette: ThemeChoice, frost: number, opacity: number, plain: boolean, dim: number = GLASS_SCHEMES[palette].dimMin, ends: PictureEnds | null = null): GlassLook {
  return glassLook(frost, opacity, plain ? 1 : Math.min(1, dimFor(palette, dim)), GLASS_SCHEMES[palette], plain ? null : ends);
}

/** The Dim a picture is drawn at in a palette: the setting, never under the palette's floor. */
export function dimFor(palette: ThemeChoice, dim: number): number {
  return Math.max(dim, GLASS_SCHEMES[palette].dimMin);
}

/** The opacity a terminal's body is drawn at in a palette: the setting, never under the palette's floor. */
export function terminalOpacityFor(palette: ThemeChoice, opacity: number): number {
  return Math.max(opacity, GLASS_SCHEMES[palette].terminalOpacityMin);
}
