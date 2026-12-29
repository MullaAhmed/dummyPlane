// The page's dark code colours, made to read on dummyPlane's own grounds. Upstream darkens its light ones until they read
// (its lib/readableSyntaxTheme.ts) and leaves the dark ones as they come: brackets at 2.8:1 on a code block, comments
// at 3.6:1, functions at 3.4:1 on a changed word. A patch of that file (t3/manifest.json) passes them through here.

export { inAppHues } from "./codeHues";

/** The brightest ground dark code stands on, a changed word on an added line (#0e3d30, luminance 0.036), with a margin. */
const BRIGHTEST_GROUND = 0.038;
const LEAST = 4.5;
/** Comments and brackets differ in lightness alone, and would meet at one floor: comments go further, and stay the brighter. */
const COMMENT = "#737373";
const COMMENT_LEAST = 5.2;

const light = (channel: number) => (channel / 255 <= 0.04045 ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4);

/** A `#rrggbb(aa)` colour, lightened in steps that keep its hue until it reads on every ground of dark code. */
export function readableOnDarkCode(color: string): string {
  const found = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(color);
  if (!found) return color;
  const least = `#${found[1]}`.toLowerCase() === COMMENT ? COMMENT_LEAST : LEAST;
  let rgb = [0, 2, 4].map((at) => parseInt(found[1].slice(at, at + 2), 16));
  const reads = () => (0.2126 * light(rgb[0]) + 0.7152 * light(rgb[1]) + 0.0722 * light(rgb[2]) + 0.05) / (BRIGHTEST_GROUND + 0.05) >= least;
  if (reads()) return color;
  while (!reads()) rgb = rgb.map((channel) => Math.ceil(channel + (255 - channel) * 0.04));
  return `#${rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}${found[2] ?? ""}`;
}
