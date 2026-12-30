import { describe, expect, it } from "vitest";
import { blend, contrast } from "@/theme/colorMath";
import { cssBlock, readSource } from "@/theme/cssBlocks";
import { DEFAULT_GLASS_FROST, DEFAULT_GLASS_OPACITY, GLASS_OPACITY_MIN, GLASS_SCHEMES, OPACITY_STEPS, paletteLook } from "@/theme/glass";
import { clientColours } from "./colours";

/**
 * The colours the chat page is given (`clientColours`), in every palette, plain and under glass at its default and its least
 * opacity, read as the page reads them: every text the page writes on each surface it draws holds 4.5:1.
 */
const tokens = readSource("theme/tokens.css");
const PALETTES = { calm: ':root[data-palette="calm"]', expressive: ':root, :root[data-palette="expressive"]' } as const;

/** A colour as `#RRGGBB` over `under`: hex, rgba() or a color-mix of two of them (in srgb), one of them see-through or not. */
function solid(value: string, under: string): string {
  const v = value.trim();
  if (v === "transparent") return under;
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

/** The amber and the green of a chosen row, as t3/framed.css mixes them. */
const onChosen = (colours: Record<string, string>) => ({ amber: `color-mix(in srgb, ${colours["--dp-wait"]} 75%, ${colours["--dp-ink"]})`, green: `color-mix(in srgb, ${colours["--dp-ok"]} 75%, ${colours["--dp-ink"]})` });

/** The root's tokens as the app sets them: its palette's, and the glass's own variables over them. */
function reader(palette: keyof typeof PALETTES, glass: Record<string, string>) {
  const block: Record<string, string> = { ...cssBlock(tokens, ":root"), ...cssBlock(tokens, PALETTES[palette]) };
  const token = (name: string): string => (glass[name] ?? block[name] ?? "").replace(/var\((--[\w-]+)\)/g, (_, other: string) => token(other));
  return token;
}

describe("the colours of the chat page on the app's background (./ground.ts)", () => {
  for (const palette of ["calm", "expressive"] as const)
    it(`hold 4.5:1 for every text on every ground the page lays, over the lightest and the darkest picture, at every Opacity and down to the least Dim: ${palette}`, () => {
      const { canvas, dimMin } = GLASS_SCHEMES[palette];
      for (const dim of [dimMin, 0.6, 0.85])
        for (const opacity of OPACITY_STEPS) {
          const token = reader(palette, paletteLook(palette, DEFAULT_GLASS_FROST, opacity, false, dim).vars);
          const colours = clientColours(token, "picture");
          const role = (name: string) => colours[name] ?? colours[`--app-theme-${name}`]!;
          for (const picture of ["#FFFFFF", "#000000", canvas]) {
            const pane = solid(token("--dp-glass-pane"), blend(picture, canvas, dim));
            const list = solid(colours["--dp-side"]!, pane);
            // What floats lies over the page, which it blurs: the pane again, or its opaque reading.
            const over = solid(colours["--dp-over"]!, pane);
            const states = ["error-foreground", "warning-foreground", "--dp-ok"];
            // Settings, Usage and a phone's list: a pane over the page, under the veil a dialog lays (t3/framed.css).
            const window = solid(colours["--dp-pane"]!, solid(colours["--dp-scrim"]!, pane));
            const on: Record<string, [ground: string, inks: string[]]> = {
              "the conversation and its header": [pane, ["text", "muted-foreground", "placeholder", "toolbar-foreground", "--dp-ink", ...states]],
              "a message": [solid(role("message-surface"), pane), ["message-foreground", "muted-foreground"]],
              "a chip or a row under the pointer": [solid(role("muted"), pane), ["text", "muted-foreground"]],
              "the message field": [solid(colours["--dp-field"]!, pane), ["text", "placeholder", "muted-foreground"]],
              "code's plate": [solid(colours["--dp-plate"]!, pane), ["code-foreground", "muted-foreground"]],
              "selected text": [solid(colours["--dp-selection"]!, pane), ["--dp-ink"]],
              "the list": [list, ["sidebar-foreground", "sidebar-muted-foreground", ...states]],
              "a row under the pointer in the list": [solid(role("sidebar-row-hover"), list), ["sidebar-foreground", "sidebar-muted-foreground", ...states]],
              "the row chosen in the list": [solid(role("sidebar-row-active"), list), ["sidebar-foreground", "sidebar-muted-foreground", "--dp-danger-on-soft", "amber", "green"]],
              "Settings, Usage and a phone's list": [window, ["text", "muted-foreground", "placeholder", "sidebar-foreground", "sidebar-muted-foreground", ...states]],
              "their chosen or pointed section": [solid(role("sidebar-row-active"), window), ["sidebar-foreground"]],
              // t3/framed.css clears its ground: its words are the second ink on the pane.
              "the row under a new chat's field": [pane, ["muted-foreground"]],
              "a menu": [over, ["text", "muted-foreground", "placeholder", ...states]],
              "a menu's row under the pointer": [solid(colours["--dp-over-hover"]!, over), ["text", "muted-foreground", ...states]],
              "a picker's chosen part": [solid(colours["--dp-over-chosen"]!, solid(colours["--dp-over-hover"]!, over)), ["text"]],
              "a dialog's button that deletes": [solid(`color-mix(in srgb, ${colours["--dp-danger"]} 10%, transparent)`, solid(colours["--dp-over-hover"]!, over)), ["--dp-danger-on-soft"]],
              "a field in what floats": [solid(colours["--dp-field"]!, over), ["text", "placeholder"]],
              "a hint": [role("accent"), ["canvas"]],
              "a hint's second words": [role("accent"), ["hint"]],
              "what hides what passes under it": [role("canvas"), ["text", "muted-foreground", "placeholder"]],
            };
            // As t3/framed.css mixes them.
            const mixed: Record<string, string> = { hint: `color-mix(in srgb, ${role("canvas")} 80%, ${role("accent")})`, ...onChosen(colours) };
            for (const [where, [ground, inks]] of Object.entries(on))
              for (const ink of inks) expect(contrast(solid(mixed[ink] ?? role(ink), ground), ground), `${ink} on ${where}, over ${picture} at an Opacity of ${opacity} and a Dim of ${dim}`).toBeGreaterThanOrEqual(4.5);
            // The row chosen is still told from the list, and the message from the conversation.
            expect(contrast(solid(role("sidebar-row-active"), list), list), `a chosen row over ${picture} at ${opacity}`).toBeGreaterThanOrEqual(1.08);
          }
        }
    });

  it("give the page a pane's roles on a picture alone, and the page's own rules what they lay", () => {
    const token = reader("expressive", {});
    const [plain, picture] = (["window", "picture"] as const).map((at) => clientColours(token, at));
    const ours = (vars: Record<string, string>) => Object.keys(vars).filter((name) => name.startsWith("--dp-"));
    // The app's tokens go with the page wherever it stands, its window or a paired browser; a picture adds what it lays.
    expect(ours(plain!)).toContain("--dp-over");
    expect(ours(picture!).filter((name) => !(name in plain!)).sort()).toEqual(["--dp-plate", "--dp-side"]);
    expect(Object.keys(picture!).filter((name) => !name.startsWith("--dp-")).sort()).toEqual(Object.keys(plain!).filter((name) => !name.startsWith("--dp-")).sort());
    expect(clientColours(token)).toEqual(plain);
  });
});

describe("the colours of the chat page", () => {
  for (const [palette, selector] of Object.entries(PALETTES))
    for (const { name, look } of LOOKS)
      it.each(["window"] as const)(`hold 4.5:1 for every text on every surface: ${palette}, ${name}, in the %s and a paired browser`, (at) => {
        const block = { ...cssBlock(tokens, ":root"), ...cssBlock(tokens, selector) };
        const glass = look ? paletteLook(palette as keyof typeof PALETTES, DEFAULT_GLASS_FROST, look.opacity, true).vars : {};
        // The root as the app sets it: its palette's tokens, and the glass's own variables beside them.
        const token = (name: string): string => ((glass as Record<string, string>)[name] ?? block[name] ?? "").replace(/var\((--[\w-]+)\)/g, (_, other: string) => token(other));
        const colours = clientColours(token, at);
        // The page's sidebar and header stand on the ground of the docked bar and rail round the page: one frame.
        for (const role of ["sidebar", "toolbar", "chrome"]) expect(colours[`--app-theme-${role}`]).toBe(token("--dp-glass-solid"));
        const role = (r: string) => colours[r] ?? colours[`--app-theme-${r}`];
        const canvas = solid(role("canvas")!, "#000000");
        // Every role the page has is given, so none keeps the page's own theme.
        expect(Object.keys(colours).filter((k) => k.startsWith("--app-theme-")).length).toBeGreaterThanOrEqual(52);
        // An opened file lays its ground several times over itself: opaque, it is the same however often.
        expect(solid(role("code-background")!, "#000000")).toBe(solid(role("code-background")!, "#ffffff"));
        // The page's own rules write the marks of a chosen row (t3/framed.css), and the app's green stands with its red and amber.
        const marks: Record<string, string> = { "error-foreground": role("--dp-danger-on-soft")!, "warning-foreground": onChosen(colours).amber, "--dp-ok": onChosen(colours).green };
        const inkOn = (ink: string, bg: string) => (bg === "sidebar-row-active" ? marks[ink] : undefined) ?? role(ink)!;
        const greens: [string, string][] = ["canvas", "surface", "sidebar", "sidebar-row-hover", "sidebar-row-active"].map((bg) => ["--dp-ok", bg]);
        for (const [ink, bg] of [...PAIRS, ...greens]) {
          const ground = solid(role(bg)!, canvas);
          expect(contrast(solid(inkOn(ink, bg), ground), ground), `${ink} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      });
});
