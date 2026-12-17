import type { Theme } from "@openuidev/react-ui/ThemeProvider";
import type { ThemeChoice } from "@/app/theme";
import { TONE_SOFT_ALPHA } from "../tones";

/**
 * OpenUI's own kit, wearing dummyPlane's palette (card A3 of the output-nodes
 * plan, §2.4). The kit draws with `--openui-*` custom properties, which its
 * ThemeProvider writes from a theme object. Every colour of that object here
 * is a `var(--dp-*)` of the app's palette (or a `color-mix` of them), so the
 * palette switch reaches an open output through the cascade, and the
 * contrast `legibility.test.ts` measures on those inks holds by construction.
 * The kit's own defaults sheet (`openui-defaults.css`) is never loaded.
 *
 * Three things are not CSS variables of the palette and are written out here:
 * the kit's compound `font:` tokens (literal strings, one rewritten whole per
 * text style), the density of a compact surface, and the chart colours (the
 * kit reads their luminance, so they are hex).
 */

export type Density = "normal" | "compact";

const mix = (colour: string, percent: number, over = "transparent") => `color-mix(in srgb, ${colour} ${percent}%, ${over})`;

const TEXT = "var(--dp-text)";
const TEXT_2 = "var(--dp-text-2)";
const TEXT_3 = "var(--dp-text-3)";
const SURFACE = "var(--dp-surface)";
const ACCENT = "var(--dp-accent)";
/** The accent as an ink: the ground of nothing, the colour of links, selected marks and the tone `info`. */
const INK = "var(--dp-accent-ink)";
const OK = "var(--dp-ok)";
const WAIT = "var(--dp-wait)";
const DANGER = "var(--dp-danger)";
const SANS = "var(--font-sans)";
const MONO = "var(--font-mono)";

/**
 * The strength of a tone's ground (`TONE_SOFT_ALPHA`: 10 %, as the app's own
 * badges). On electric the success, warning and danger grounds are near-identical
 * blue, so only the ink's hue sets them apart: the same as today's Badges.
 */
const SOFT = TONE_SOFT_ALPHA * 100;

/** The colour tokens: what the kit's components paint with, by role. */
function colours(choice: ThemeChoice): Theme {
  // Text on a solid role fill (success, danger): calm's are dark (cream text), electric's and expressive's light (dark ink).
  const onRole = choice === "calm" ? "var(--dp-on-accent)" : "var(--dp-on-role)";
  const solid = (ink: string) => ({ rest: ink, hover: mix(ink, 88, SURFACE), pressed: mix(ink, 76, SURFACE), disabled: mix(TEXT_3, 40) });
  const accent = solid(ACCENT);
  const danger = solid(DANGER);
  return {
    // Grounds. The kit's sunk, elevated and highlight steps are black alpha over white: ink alpha over the palette's ground works on all three.
    background: SURFACE,
    foreground: "var(--dp-card)",
    popoverBackground: SURFACE,
    sunkLight: mix(TEXT, 2),
    sunk: mix(TEXT, 4),
    sunkDeep: mix(TEXT, 8),
    elevatedLight: mix(TEXT, 4),
    elevated: mix(TEXT, 8),
    elevatedStrong: mix(TEXT, 16),
    elevatedIntense: mix(TEXT, 32),
    highlightSubtle: mix(TEXT, 2),
    highlight: mix(TEXT, 4),
    highlightStrong: mix(TEXT, 8),
    highlightIntense: mix(TEXT, 32),
    overlay: "var(--dp-scrim)",
    invertedBackground: TEXT,
    // The tone grounds, by the tone's ink.
    infoBackground: mix(INK, SOFT),
    successBackground: mix(OK, SOFT),
    alertBackground: mix(WAIT, SOFT),
    dangerBackground: mix(DANGER, SOFT),
    purpleBackground: mix(TEXT_2, SOFT),
    pinkBackground: mix(TEXT_2, SOFT),
    // Text. The accent's ink equals the text colour in every palette, so kit.css underlines links.
    textNeutralPrimary: TEXT,
    textNeutralSecondary: TEXT_2,
    textNeutralTertiary: TEXT_3,
    textNeutralLink: INK,
    textBrand: INK,
    textAccentPrimary: "var(--dp-on-accent)",
    textSuccessPrimary: OK,
    textAlertPrimary: WAIT,
    textDangerPrimary: DANGER,
    textInfoPrimary: INK,
    textSuccessInverted: onRole,
    textAlertInverted: "var(--dp-on-wait)",
    textInfoInverted: "var(--dp-on-accent)",
    textDangerInvertedPrimary: onRole,
    textDangerInvertedSecondary: mix(onRole, 70),
    textDangerInvertedTertiary: mix(onRole, 60),
    textDangerSecondary: DANGER,
    textDangerTertiary: mix(DANGER, 60),
    // Borders.
    borderDefault: "var(--dp-line)",
    borderInteractive: "var(--dp-line-strong)",
    borderInteractiveEmphasis: "var(--dp-line-strong)",
    borderInteractiveSelected: "var(--dp-line-strong)",
    borderAccent: ACCENT,
    borderAccentEmphasis: ACCENT,
    borderInfo: INK,
    borderInfoEmphasis: INK,
    borderSuccess: OK,
    borderSuccessEmphasis: OK,
    borderAlert: WAIT,
    borderAlertEmphasis: WAIT,
    borderDanger: DANGER,
    borderDangerEmphasis: DANGER,
    // Buttons: the primary on the accent; the destructive grounds split in two, the faint (secondary, tertiary) and the solid.
    interactiveAccentDefault: accent.rest,
    interactiveAccentHover: accent.hover,
    interactiveAccentPressed: accent.pressed,
    interactiveAccentDisabled: accent.disabled,
    interactiveDestructiveDefault: mix(DANGER, 4),
    interactiveDestructiveHover: mix(DANGER, 10),
    interactiveDestructivePressed: mix(DANGER, 14),
    interactiveDestructiveDisabled: mix(DANGER, 2),
    interactiveDestructiveAccentDefault: danger.rest,
    interactiveDestructiveAccentHover: danger.hover,
    interactiveDestructiveAccentPressed: danger.pressed,
    interactiveDestructiveAccentDisabled: danger.disabled,
  };
}

/**
 * The kit's colour tokens dummyPlane leaves at the kit's defaults, because
 * nothing it draws reads them: white over a scrim on a picture (there are no
 * picture URLs), chat bubbles, and the pink and purple ink families.
 */
export const KIT_COLOURS_UNUSED: readonly string[] = [
  ...["white", "black", "accent-secondary", "accent-tertiary", "pink-primary", "pink-inverted", "purple-primary", "purple-inverted"].map((name) => `text-${name}`),
  "chat-user-response-bg",
  "chat-user-response-text",
];

/** A text style's size, in pixels, by density: body, labels and numbers share it, headings have their own. */
const SIZES: Record<Density, { xs: number; sm: number; md: number; lg: number; heading: [number, number, number, number, number]; numbers: [number, number, number, number] }> = {
  // Reading text 13, meta 12, a step up 14 (D-1a); headings 13 to 20 at 500 (the kit's 600 shouts in a small panel).
  normal: { xs: 12, sm: 12, md: 13, lg: 14, heading: [13, 14, 16, 18, 20], numbers: [16, 18, 20, 24] },
  // One step down: body 12, headings 13 and 14.
  compact: { xs: 11, sm: 11, md: 12, lg: 13, heading: [12, 13, 14, 16, 18], numbers: [14, 16, 18, 20] },
};

/** The kit's text tokens are literal `font:` strings (`400 16px/1.5 "Inter"`): setting a family or a size alone changes nothing, each is written whole. */
function typography(density: Density): Theme {
  const { xs, sm, md, lg, heading, numbers } = SIZES[density];
  const t: Record<string, string> = {
    fontBody: SANS,
    fontHeading: SANS,
    fontLabel: SANS,
    // Code and numbers are mono: figures align, and a column of them reads as one.
    fontCode: MONO,
    fontNumbers: MONO,
    fontSize2xs: "10px",
    fontSizeXs: `${xs}px`,
    fontSizeSm: `${sm}px`,
    fontSizeMd: `${md}px`,
    fontSizeLg: `${lg}px`,
    fontSizeXl: `${heading[2]}px`,
    fontSize2xl: `${heading[3]}px`,
    fontSize3xl: `${heading[4]}px`,
    fontSize4xl: `${heading[4] + 2}px`,
    fontSize5xl: `${heading[4] + 4}px`,
    fontWeightRegular: "400",
    fontWeightMedium: "500",
    fontVariationRegular: '"wght" 400',
    fontVariationMedium: '"wght" 500',
  };
  const set = (key: string, weight: number, size: number, line: number, family: string) => (t[key] = `${weight} ${size}px/${line} ${family}`);
  const steps: [string, number][] = [["Xs", xs], ["Sm", sm], ["Default", md], ["Lg", lg]];
  for (const [step, size] of steps) {
    set(`textBody${step}`, 400, size, 1.5, SANS);
    set(`textBody${step}Heavy`, 500, size, 1.5, SANS);
    set(`textLabel${step}`, 400, size, 1.25, SANS);
    set(`textLabel${step}Heavy`, 500, size, 1.25, SANS);
  }
  for (const [step, size] of steps) {
    set(`textNumbers${step}`, 400, size, 1.5, MONO);
    set(`textNumbers${step}Heavy`, 500, size, 1.5, MONO);
  }
  ["Xs", "Sm", "Md", "Lg", "Xl"].forEach((step, i) => set(`textHeading${step}`, 500, heading[i], 1.25, SANS));
  ["Sm", "Md", "Lg", "Xl"].forEach((step, i) => set(`textNumbersHeading${step}`, 500, numbers[i], 1.25, MONO));
  for (const step of ["Sm", "Default"]) {
    set(`textCode${step}`, 400, sm, 1.5, MONO);
    set(`textCode${step}Heavy`, 700, sm, 1.5, MONO);
  }
  return t;
}

/** The kit's spacing scale, in pixels; a compact surface takes 75 % of each. */
const SPACE: Record<string, number> = { space000: 0, space3xs: 2, space2xs: 4, spaceXs: 6, spaceS: 8, spaceSM: 10, spaceM: 12, spaceML: 16, spaceL: 18, spaceXl: 24, space2xl: 36, space3xl: 48 };

function layout(density: Density): Theme {
  const t: Record<string, string> = {
    radius3xs: "1px",
    radius2xs: "2px",
    radiusXs: "3px",
    radiusS: "4px",
    radiusM: "6px",
    radiusL: "8px",
    radiusXl: "12px",
    radius2xl: "12px",
    radius3xl: "12px",
    radius4xl: "16px",
    radius5xl: "16px",
    radius6xl: "16px",
    radius7xl: "20px",
    radius8xl: "20px",
    radius9xl: "24px",
    // Shadows: the app's surfaces are opaque and flat; an edge is a line.
    shadow0: "none",
    shadowS: "none",
    shadowM: "none",
    shadowL: "none",
    shadowXl: "none",
    shadow2xl: "none",
    shadow3xl: "none",
  };
  if (density === "compact") for (const [key, px] of Object.entries(SPACE)) t[key] = `${Math.round(px * 0.75)}px`;
  return t;
}

/** The kit's chart palette keys: one per chart type, and the default. */
export const CHART_KEYS = ["defaultChartPalette", "barChartPalette", "lineChartPalette", "areaChartPalette", "pieChartPalette", "radarChartPalette", "radialChartPalette", "horizontalBarChartPalette"] as const;

/** Expressive's series colours, which Frosted Glass keeps (its surfaces differ, not its colours). */
const EXPRESSIVE_CHART = ["#38AAB4", "#926392", "#6B9DE5", "#F4F4F1", "#DEBCDB", "#919191", "#2E7E86"] as const;

/**
 * The series colours, **laid out from the centre outward**. The kit picks a
 * chart's series with `getDistributedColors`: the middle entry for one series,
 * the middle one and its neighbours for two, a window centred on the middle
 * for more; a split bar (`SingleStackedBarChart`) reads the array in order.
 * Each array has seven entries, `[s0 … s6]`, the middle `s3` the palette's ink
 * (a single series is the accent, as every other mark of the app), `s2` and
 * `s4` two strong hues (two series), then the weaker ones outward. They are
 * the palette's syntax hues without the status ones (green, red, and yellow,
 * which is the warning), then ink mixes; every colour reads 3:1 on the
 * surface, none is near a status ink, and any two that can share a chart are
 * 15 ΔE2000 apart or more (`theme.test.ts` checks all of it, for one to six
 * series under both pickers). Hex, because the kit computes luminance.
 */
export const CHART_COLOURS: Record<ThemeChoice, readonly string[]> = {
  //          s0         s1         s2 (hue)   s3 = ink   s4 (hue)   s5         s6
  calm: ["#6C8EAA", "#A87F93", "#316390", "#173F32", "#864D6E", "#4F4650", "#4D948D"],
  electric: ["#AE94F0", "#45ACE6", "#56E2F1", "#F4F4F1", "#F0DAF8", "#C1DEFB", "#939BE0"],
  expressive: [...EXPRESSIVE_CHART],
  // Frosted Glass keeps expressive's ink and hues (its surfaces differ, not its colours).
  glass: [...EXPRESSIVE_CHART],
};

/** Expressive's status inks, the base of Frosted Glass's. */
const EXPRESSIVE_STATUS = { success: "#7CC492", warning: "#DDAA62", danger: "#E26D6A", info: "#F4F4F1", neutral: "#949494" };

/**
 * The ink of each tone as a chart colour, hex because the kit computes luminance: the palette's ok, wait and danger, its accent ink for info
 * and its third text ink for neutral. A split bar whose parts are states (done, running, waiting, failed) takes these, so Failed reads as
 * danger; `theme.test.ts` ties each to `tokens.css` and measures it at 3:1 on the surface.
 */
export const STATUS_COLOURS: Record<ThemeChoice, Record<"success" | "warning" | "danger" | "info" | "neutral", string>> = {
  calm: { success: "#356A44", warning: "#7A5418", danger: "#9A3B2C", info: "#173F32", neutral: "#4D6859" },
  electric: { success: "#AEEBBC", warning: "#F7DCA2", danger: "#FFC9C6", info: "#F4F4F1", neutral: "#CBCFF2" },
  expressive: { ...EXPRESSIVE_STATUS },
  // Frosted Glass keeps expressive's inks but for the two its tokens lift to read on the glass: danger and the third text ink.
  glass: { ...EXPRESSIVE_STATUS, danger: "#F09591", neutral: "#ADAFB5" },
};

/** The kit's whole theme for a palette, at normal or compact density. The mode (light or dark) follows the palette's scheme. */
export function kitTheme(choice: ThemeChoice, density: Density = "normal"): Theme {
  const chart = Object.fromEntries(CHART_KEYS.map((key) => [key, [...CHART_COLOURS[choice]]]));
  return { ...colours(choice), ...typography(density), ...layout(density), ...chart };
}
