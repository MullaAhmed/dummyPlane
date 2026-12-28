import { describe, expect, it } from "vitest";
import { blend, contrast } from "@/theme/colorMath";
import { cssBlock, readSource } from "@/theme/cssBlocks";
import { DEFAULT_GLASS_FROST, DEFAULT_GLASS_OPACITY, GLASS_OPACITY_MIN, paletteLook } from "@/theme/glass";
import { clientColours } from "./colours";

/**
 * The colours the chat page is given (`clientColours`), in every palette, plain and under glass at its default and its least
 * opacity, read as the page reads them: every text the page writes on each surface it draws holds 4.5:1.
 */
const tokens = readSource("theme/tokens.css");
const PALETTES = { calm: ':root[data-palette="calm"]', expressive: ':root, :root[data-palette="expressive"]' } as const;

/** A colour as `#RRGGBB` over `under`: hex, rgba() or a color-mix of two of them (in srgb). */
function solid(value: string, under: string): string {
  const v = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v;
  const rgba = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i.exec(v);
  if (rgba) {
    const hex = "#" + rgba.slice(1, 4).map((n) => Math.round(Number(n)).toString(16).padStart(2, "0")).join("");
    return blend(under, hex, rgba[4] === undefined ? 1 : Number(rgba[4]));
  }
  const mix = /^color-mix\(in srgb, (.+) (\d+)%, (.+)\)$/.exec(v);
  if (mix) return blend(solid(mix[3]!, under), solid(mix[1]!, under), Number(mix[2]) / 100);
  throw new Error(`not a colour: ${v}`);
}

const LOOKS = [
  { name: "plain", look: null },
  { name: "glass", look: { opacity: DEFAULT_GLASS_OPACITY } },
  { name: "glass, least opacity", look: { opacity: GLASS_OPACITY_MIN } },
];

/** Text on surface, as the page pairs its roles. */
const PAIRS: [string, string][] = [
  ...["canvas", "surface", "surface-raised", "surface-overlay", "chrome", "toolbar", "secondary", "muted", "accent-surface", "code-background", "message-surface"].flatMap((bg) => [
    ["text", bg] as [string, string],
    ["muted-foreground", bg] as [string, string],
    ["placeholder", bg] as [string, string],
  ]),
  ["toolbar-foreground", "toolbar"],
  ["toolbar-control-foreground", "toolbar-control"],
  ["secondary-foreground", "secondary"],
  ["accent-surface-foreground", "accent-surface"],
  ["message-foreground", "message-surface"],
  ["message-action-foreground", "message-action"],
  ["accent-foreground", "accent"],
  ["update-foreground", "update"],
  ["code-foreground", "code-background"],
  ["error-foreground", "error-surface"],
  ["warning-foreground", "warning-surface"],
  ...["sidebar", "sidebar-row-hover", "sidebar-row-active", "surface", "canvas"].flatMap((bg) => [
    ["error-foreground", bg] as [string, string],
    ["warning-foreground", bg] as [string, string],
  ]),
  ["search-match-foreground", "search-match-background"],
  ["search-match-active-foreground", "search-match-active-background"],
  ...["sidebar", "sidebar-row-hover", "sidebar-row-active", "sidebar-row-selected", "sidebar-control-surface"].flatMap((bg) => [
    ["sidebar-foreground", bg] as [string, string],
    ["sidebar-muted-foreground", bg] as [string, string],
  ]),
];

describe("the colours of the chat page", () => {
  for (const [palette, selector] of Object.entries(PALETTES))
    for (const { name, look } of LOOKS)
      it(`hold 4.5:1 for every text on every surface: ${palette}, ${name}`, () => {
        const block = { ...cssBlock(tokens, ":root"), ...cssBlock(tokens, selector) };
        const glass = look ? paletteLook(palette as keyof typeof PALETTES, DEFAULT_GLASS_FROST, look.opacity, true).vars : {};
        // The root as the app sets it: its palette's tokens, and the glass's own variables beside them.
        const token = (name: string): string => {
          const value = (glass as Record<string, string>)[name] ?? block[name] ?? "";
          const other = /^var\((--[\w-]+)\)$/.exec(value.trim());
          return other ? token(other[1]!) : value;
        };
        const colours = clientColours(token);
        // The page's sidebar and header stand on the ground of the docked bar and rail round the page: one frame.
        for (const role of ["sidebar", "toolbar", "chrome"]) expect(colours[`--app-theme-${role}`]).toBe(token("--dp-page-solid"));
        const role = (r: string) => colours[`--app-theme-${r}`];
        const canvas = solid(role("canvas")!, "#000000");
        // Every role the page has is given, so none keeps the page's own theme.
        expect(Object.keys(colours).filter((k) => k.startsWith("--app-theme-")).length).toBeGreaterThanOrEqual(52);
        // An opened file lays its ground several times over itself: opaque, it is the same however often.
        expect(solid(role("code-background")!, "#000000")).toBe(solid(role("code-background")!, "#ffffff"));
        for (const [ink, bg] of PAIRS) {
          const ground = solid(role(bg)!, canvas);
          expect(contrast(solid(role(ink)!, ground), ground), `${ink} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      });
});
