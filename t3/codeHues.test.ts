import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { SYNTAX_HUES } from "../src/studio/syntaxHues";
import { contrast } from "../src/theme/colorMath";
import { cssBlock, readSource } from "../src/theme/cssBlocks";
import { appHue, inAppHues } from "./codeHues";
import { readableOnDarkCode } from "./readableCode";

const theme = { style: { syntax: { keyword: { color: "#ff678d", fontStyle: "italic" }, "string.escape": "#61d5c0", variable: "#ffa359", "diff.plus": "#07c480" } } };

describe("code in the app's window", () => {
  it("takes the app's hue for each part of it, the most particular name first", () => {
    const hues = SYNTAX_HUES.expressive;
    const named = { keyword: hues.magenta, "keyword.control.at-rule": hues.magenta, string: hues.green, "string.regex": hues.red, "string.special.symbol": hues.yellow, "number.unit": hues.yellow, "function.method.call": hues.blue, "type.builtin": hues.cyan, class_name: hues.cyan, "tag.component": hues.cyan };
    for (const [scope, hue] of Object.entries(named)) expect(appHue(scope, "dark"), scope).toBe(hue);
    expect(appHue("keyword", "light")).toBe(SYNTAX_HUES.calm.magenta);
    // Names are the ink, what joins them the second, a comment the third; what the app has no colour for keeps the page's.
    expect(["variable", "keyword.operator", "comment.doc", "diff.plus"].map((scope) => appHue(scope, "dark"))).toEqual(["#F4F4F1", "#C9CACD", "#ADAFB5", undefined]);
  });

  it("changes the colour alone, and nothing in a browser of the person's", () => {
    expect(inAppHues(theme, "dark", true).style.syntax).toEqual({ keyword: { color: SYNTAX_HUES.expressive.magenta, fontStyle: "italic" }, "string.escape": SYNTAX_HUES.expressive.red, variable: "#F4F4F1", "diff.plus": "#07c480" });
    expect(inAppHues(theme, "dark", false)).toBe(theme);
    // A page of ours has the bridge, in the window and in a paired browser alike.
    vi.stubGlobal("__dpBridge", { inWindow: false });
    expect(inAppHues(theme, "dark")).not.toBe(theme);
    vi.unstubAllGlobals();
    expect(inAppHues(theme, "dark")).toBe(theme);
  });

  it("writes its inks as the palettes do, and every hue reads on the page's dark grounds", () => {
    const tokens = readSource("theme/tokens.css");
    for (const [scheme, selector] of [["light", ':root[data-palette="calm"]'], ["dark", ':root, :root[data-palette="expressive"]']] as const) {
      const block = cssBlock(tokens, selector);
      expect(["variable", "operator", "comment"].map((scope) => appHue(scope, scheme))).toEqual(["--dp-text", "--dp-text-2", "--dp-text-3"].map((name) => block[name]));
    }
    // The page, a code block, a removed and an added line, a changed word on it (./readableCode.test.ts).
    for (const hue of Object.values(SYNTAX_HUES.expressive)) for (const ground of ["#0e1016", "#1b1d23", "#1c181d", "#101b1c", "#0e3d30"]) expect(contrast(readableOnDarkCode(hue), ground), `${hue} on ${ground}`).toBeGreaterThanOrEqual(4.5);
  });

  it("is what the page's code themes are made of", () => {
    const { patches } = JSON.parse(readFileSync("t3/manifest.json", "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
    const text = patches["apps/web/src/lib/readableSyntaxTheme.ts"]!.edits.map(([, now]) => now).join("\n");
    for (const scheme of ["dark", "light"]) expect(text).toContain(`inAppHues(base.zed, "${scheme}")`);
  });
});
