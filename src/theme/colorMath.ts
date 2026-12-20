/**
 * Test helpers: colour math for the opaque `#RRGGBB` colours the palettes and
 * the terminal themes use. WCAG 2 contrast, an sRGB mix (how xterm blends a
 * translucent color), and OKLab/OKLCH (Björn Ottosson's), to tell hues apart.
 */

function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
}

/** WCAG relative luminance. */
export function luminance(hex: string): number {
  const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = channels(hex).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Black or white, whichever reads better on a color that can be any: the mark on a swatch of the user's own. */
export function markOn(color: string): string {
  return contrast(color, "#000000") > contrast(color, "#FFFFFF") ? "#000000" : "#FFFFFF";
}

/** `top` at `alpha` over `bottom`, per sRGB channel, rounded as xterm does. */
export function blend(bottom: string, top: string, alpha: number): string {
  const [b, t] = [channels(bottom), channels(top)];
  return "#" + b.map((v, i) => Math.round((v + (t[i] - v) * alpha) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** OKLab: lightness, then the green–red and blue–yellow axes. */
export function oklab(hex: string): [number, number, number] {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = channels(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** OKLCH: lightness, chroma and hue in degrees (0–360). */
export function oklch(hex: string): { l: number; c: number; h: number } {
  const [l, a, b] = oklab(hex);
  return { l, c: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
}

/**
 * The sRGB color of an OKLCH one (`h` in degrees). One outside sRGB keeps its lightness and its hue and gives up the
 * chroma that does not fit, the least.
 */
export function fromOklch(l: number, c: number, h: number): string {
  const [x, y] = [Math.cos((h * Math.PI) / 180), Math.sin((h * Math.PI) / 180)];
  const linear = (chroma: number) => {
    const [a, b] = [chroma * x, chroma * y];
    const [lms1, lms2, lms3] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3);
    return [
      4.0767416621 * lms1 - 3.3077115913 * lms2 + 0.2309699292 * lms3,
      -1.2684380046 * lms1 + 2.6097574011 * lms2 - 0.3413193965 * lms3,
      -0.0041960863 * lms1 - 0.7034186147 * lms2 + 1.707614701 * lms3,
    ];
  };
  const fits = (chroma: number) => linear(chroma).every((v) => v >= -1e-4 && v <= 1 + 1e-4);
  let chroma = c;
  if (!fits(c)) {
    let [low, high] = [0, c];
    for (let i = 0; i < 16; i++) {
      const mid = (low + high) / 2;
      if (fits(mid)) low = mid;
      else high = mid;
    }
    chroma = low;
  }
  const gamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  return "#" + linear(chroma).map((v) => Math.round(gamma(Math.min(1, Math.max(0, v))) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** Euclidean distance in OKLab: about 0.02 is the least the eye tells apart side by side. */
export function oklabDistance(a: string, b: string): number {
  const [x, y] = [oklab(a), oklab(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}
