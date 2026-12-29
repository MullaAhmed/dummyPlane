// A diff's added and removed lines in the Chat view are drawn as the app draws them (Review, Git: src/review/DiffRow.tsx):
// its grounds, their words in the ink (./framed.css, through the diffRendering.ts patch), and both read at 4.5:1.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clientColours } from "../src/chat/client/colours";
import { blend, contrast } from "../src/theme/colorMath";
import { cssBlock, readSource } from "../src/theme/cssBlocks";
import { DEFAULT_GLASS_FROST, GLASS_SCHEMES, OPACITY_STEPS, paletteLook } from "../src/theme/glass";

const css = readFileSync("t3/framed.css", "utf8");
/** The share of the app's colour a diff's rule keeps, as framed.css writes it. */
const share = (name: string, of: string) => Number(new RegExp(`${name}: color-mix\\(in srgb, var\\(${of}\\) (\\d+)%`).exec(css)?.[1]) / 100;
const SHARES = {
  add: { ink: "--dp-ok", line: share("--dp-diff-add", "--dp-ok"), words: share("--dp-diff-add-words", "--dp-ok") },
  del: { ink: "--dp-danger", line: share("--dp-diff-del", "--dp-danger"), words: share("--dp-diff-del-words", "--dp-danger") },
};

const tokens = readSource("theme/tokens.css");
const PALETTES = { calm: ':root[data-palette="calm"]', expressive: ':root, :root[data-palette="expressive"]' } as const;
/** The ground a diff stands on, opaque: the page's code background, the ink at 6 % on the canvas. */
function solid(value: string): string {
  const mix = /^color-mix\(in srgb, (#\w+) (\d+)%, (#\w+)\)$/.exec(value)!;
  return blend(mix[3]!, mix[1]!, Number(mix[2]) / 100);
}

describe("a diff's changed lines in the app's window", () => {
  it("take the app's grounds: the green and the red of the Review panel and the Git window, at their share", () => {
    const app = readFileSync("src/review/DiffRow.tsx", "utf8");
    expect(app).toContain(`add: { rest: "bg-dp-ok/${SHARES.add.line * 100}"`);
    expect(app).toContain(`del: { rest: "bg-dp-danger/${SHARES.del.line * 100}"`);
  });

  it("write their words in one ink, in the app's window alone", () => {
    const patch = JSON.parse(readFileSync("t3/manifest.json", "utf8")).patches["apps/web/src/lib/diffRendering.ts"].edits.map(([, to]: [string, string]) => to).join("");
    expect(css).toContain("--dp-diff-words: var(--app-theme-text);");
    // Without the variable, as in a browser of the person's, the words keep their code colours.
    expect(patch).toContain('[data-line][data-line-type^="change-"] span {\n  color: var(--dp-diff-words, light-dark(var(--diffs-token-light, var(--diffs-light)), var(--diffs-token-dark, var(--diffs-dark)))) !important;');
    for (const name of ["add", "del"]) for (const part of ["", "-hover", "-words"]) expect(patch).toContain(`var(--dp-diff-${name}${part}, `);
  });

  it("leave the page's own blue and orange to a person who chose them", () => {
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , body]) => /--dp-diff-|--diffs-fg-number-/.test(body!));
    expect(rules.length).toBe(2);
    for (const [, selector] of rules) expect(selector).toContain(':not([data-diff-color-scheme="blue-orange"])');
  });

  it("reach the line as given: the library's own thinning of a ground is switched off, in the app's window alone", () => {
    expect(css).toContain("--dp-diff-mix: 0%;");
    const patch = JSON.parse(readFileSync("t3/manifest.json", "utf8")).patches["apps/web/src/lib/diffRendering.ts"].edits.map(([, to]: [string, string]) => to).join("");
    // Without the variable the library's own shares stand: 88 and 80 on a line, 91 and 85 in the gutter.
    for (const share of [88, 80, 91, 85]) expect(patch).toContain(`var(--dp-diff-mix, ${share}%)`);
  });

  for (const palette of ["calm", "expressive"] as const)
    it(`read at 4.5:1, the words and the numbers, on a changed line, its changed words and under the pointer, plain and over a picture down to the least Opacity and Dim: ${palette}`, () => {
      const block: Record<string, string> = { ...cssBlock(tokens, ":root"), ...cssBlock(tokens, PALETTES[palette]) };
      const { dimMin } = GLASS_SCHEMES[palette];
      const looks = [
        { plain: true, dim: dimMin, opacity: 1 },
        ...[dimMin, 0.6, 0.85].flatMap((dim) => OPACITY_STEPS.map((opacity) => ({ plain: false, dim, opacity }))),
      ];
      for (const { plain, dim, opacity } of looks) {
        const glass = paletteLook(palette, DEFAULT_GLASS_FROST, opacity, plain, dim).vars as Record<string, string>;
        const token = (name: string): string => (glass[name] ?? block[name] ?? "").replace(/var\((--[\w-]+)\)/g, (_, other: string) => token(other));
        const colours = clientColours(token, plain ? "window" : "picture");
        const under = solid(colours["--app-theme-code-background"]!);
        for (const [kind, { ink, line, words }] of Object.entries(SHARES)) {
          const row = blend(under, colours[ink]!, line);
          const hover = blend(under, colours[ink]!, share(`--dp-diff-${kind}-hover`, ink));
          // The numbers are in the second ink, and stand in the gutter: never on a changed word.
          const both = [colours["--app-theme-text"]!, colours["--app-theme-muted-foreground"]!];
          for (const [where, ground, inks] of [["line", row, both], ["changed words", blend(row, colours[ink]!, words), both.slice(0, 1)], ["line under the pointer", hover, both]] as const)
            for (const text of inks)
              expect(contrast(text, ground), `${text} on an ${kind}ed ${where}, ${plain ? "plain" : `at an Opacity of ${opacity} and a Dim of ${dim}`}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
});
