import { describe, expect, it } from "vitest";
import { corpus } from "../legacy/corpus";
import { toKit } from "../legacy/toKit";
import { checkKit } from "./check";
import { FEW_BARS, LONG_NOTE, LONG_TEXT, LONG_VERDICT, MANY_COLUMNS, MANY_IMAGES } from "./readability";

/**
 * Card C3 of the OpenUI kit move: what reads badly in an output that parses,
 * said in the kit's own words, five lines at most.
 */

const warned = (body: string, title?: string) => checkKit(`root = Stack([${body}])`, { title }).warnings.join("\n");
const long = "word ".repeat(80).trim();

describe("a program of the kit that reads badly", () => {
  it("says a column of status words should be Tags", () => {
    expect(warned('Table([Col("Test", ["a", "b"]), Col("Status", ["Passed", "failed"])])')).toMatch(/The Table column "Status" holds status words \(Passed…\): make each a Tag/);
    expect(warned('Table([Col("Status", [Tag("Passed", "success"), Tag("Failed", "danger")])])')).toBe("");
    expect(warned('Table([Col("Note", ["Passed", "all fine"])])')).toBe("");
    expect(warned('Table([Col("Status", ["", "done", "  OK "])])')).toMatch(/status words/);
  });

  it("says the title said twice, in a TextContent, a CardHeader or an InlineHeader, once", () => {
    expect(warned('TextContent("Test  run"), TextContent("x")', "Test run")).toMatch(/The TextContent "Test run" repeats the output's title/);
    expect(warned('Card([CardHeader("Test run"), TextContent("x")])', "Test run")).toMatch(/The CardHeader "Test run" repeats/);
    expect(warned('InlineHeader("Test run")', "Test run")).toMatch(/The InlineHeader "Test run" repeats/);
    expect(warned('TextContent("Failures"), TextContent("x")', "Test run")).toBe("");
    expect(warned('TextContent("Test run"), TextContent("Test run")', "Test run").split("\n")).toHaveLength(1);
  });

  it("says a strip of more than four figures", () => {
    const figures = (n: number) => `Stack([${Array.from({ length: n }, (_, i) => `MetricIndicatorInline(${i}, "n${i}")`).join(", ")}], "row")`;
    expect(warned(figures(5))).toMatch(/A row of 5 figures: keep two to four/);
    expect(warned(figures(4))).toBe("");
    const stats = (n: number) => `Stack([${Array.from({ length: n }, (_, i) => `Stack([TextContent("s${i}", "small"), MetricIndicatorInline(${i})], "column", "xs")`).join(", ")}], "row", null, null, null, true)`;
    expect(warned(stats(5))).toMatch(/A row of 5 figures/);
    expect(warned(stats(4))).toBe("");
  });

  it("says a chart with more than four series, and one of fewer than three bars", () => {
    const series = (n: number) => Array.from({ length: n }, (_, i) => `Series("s${i}", [1, 2, 3])`).join(", ");
    expect(warned(`LineChart(["a", "b", "c"], [${series(5)}])`)).toMatch(/The LineChart has 5 series/);
    expect(warned(`LineChart(["a", "b", "c"], [${series(4)}])`)).toBe("");
    expect(warned(`BarChart(["a", "b", "c"], [${series(5)}])`)).toMatch(/The BarChart has 5 series/);
    expect(warned('BarChart(["a"], [Series("Size", [1])])')).toMatch(/The BarChart has 1 bar: show it as a MetricIndicatorInline/);
    expect(warned('BarChart(["a", "b"], [Series("Size", [1, 2])])')).toMatch(/has 2 bars: show them as MetricIndicatorInline figures/);
    expect(warned('BarChart(["a", "b", "c"], [Series("Size", [1, 2, 3])])')).toBe("");
    expect(FEW_BARS).toBe(3);
  });

  it("says a split bar or a pie of more than six parts", () => {
    const parts = (n: number) => `SingleStackedBarChart([${Array.from({ length: n }, (_, i) => `"p${i}"`).join(", ")}], [${Array.from({ length: n }, (_, i) => i + 1).join(", ")}])`;
    expect(warned(parts(7))).toMatch(/The SingleStackedBarChart has 7 parts: fold the smallest into "Other"/);
    expect(warned(parts(6))).toBe("");
  });

  it("says a Table of more than five columns", () => {
    const table = (n: number) => `Table([${Array.from({ length: n }, (_, i) => `Col("c${i}", ["x"])`).join(", ")}])`;
    expect(warned(table(MANY_COLUMNS + 1))).toMatch(/A Table of 6 columns crowds the output/);
    expect(warned(table(MANY_COLUMNS))).toBe("");
  });

  it("says prose longer than a few sentences, outside an Accordion", () => {
    expect(long.length).toBeGreaterThan(LONG_TEXT);
    expect(warned(`TextContent("${long}")`)).toMatch(/The TextContent "word word.*" runs 399 characters: an output is looked at, not read/);
    expect(warned(`MarkDownRenderer("${long}")`)).toMatch(/The MarkDownRenderer .* runs 399 characters/);
    expect(warned(`Accordion([AccordionItem("a", "More", [MarkDownRenderer("${long}")])])`)).toBe("");
    expect(warned(`Tabs([TabItem("a", "A", [TextContent("${long}")])])`)).toMatch(/runs 399/);
  });

  it("says a column of more than three Cards, and more than two Callouts", () => {
    const cards = (n: number) => Array.from({ length: n }, (_, i) => `Card([CardHeader("c${i}"), TextContent("x")])`).join(", ");
    expect(warned(cards(4))).toMatch(/4 Cards one under another: put them in Tabs/);
    expect(warned(cards(3))).toBe("");
    expect(warned('Callout("error", "a", "A"), Callout("warning", "b", "B"), TextCallout("info", null, "C")')).toMatch(/3 Callouts: when everything stands out, nothing does/);
    expect(warned('Callout("error", "a", "A"), Callout("warning", "b", "B")')).toBe("");
  });

  it("says a picture that will be refused or that says nothing, and a wall of pictures", () => {
    expect(warned('Image("Home", "D:\\new\\tmp.png")')).toMatch(/has a backslash in its path/);
    expect(warned('Image("Home", "shots/a.png")')).toMatch(/not an absolute path on a local drive/);
    expect(warned('Image("Home", "https://example.com/a.png")')).toMatch(/is a web address, which is not shown/);
    expect(warned('Image("Logo", "D:/shots/logo.svg")')).toMatch(/not a png, jpg, jpeg, webp or gif image/);
    expect(warned('Image("", "D:/shots/a.png")')).toMatch(/has no alt text/);
    expect(warned('Image("Home", "D:/shots/a.png")')).toBe("");
    const shots = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `Image("Shot ${from + i}", "D:/s/${from + i}.png")`).join(", ");
    expect(warned(shots(MANY_IMAGES))).toBe("");
    expect(warned(shots(MANY_IMAGES + 1))).toMatch(/13 Images shown at once/);
    expect(warned(`${shots(12)}, Accordion([AccordionItem("m", "More", [${shots(1, 12)}])])`)).toBe("");
    expect(warned(`Tabs([TabItem("a", "Light", [${shots(7)}]), TabItem("b", "Dark", [${shots(6, 7)}])])`)).toBe("");
    expect(warned(`Tabs([TabItem("a", "Light", [${shots(13)}])])`)).toMatch(/13 Images shown at once/);
  });

  it("says a picture from a web address in Markdown", () => {
    expect(warned('MarkDownRenderer("See ![logo](https://example.com/logo.png)")')).toMatch(/holds a picture from a web address, which is not shown/);
    expect(warned('MarkDownRenderer("See ![logo](D:/shots/logo.png)")')).toBe("");
  });

  it("says a figure whose note is a sentence", () => {
    const note = (n: number) => "n".repeat(n);
    expect(warned(`MetricIndicatorInline("48 s", "${note(LONG_NOTE)}")`)).toBe("");
    expect(warned(`MetricIndicatorInline("48 s", "${note(LONG_NOTE + 1)}")`)).toBe(
      `The figure "48 s" has a note of 33 characters ("${note(33)}"): a figure's note is a label of one to three words. Say the rest in the Callout or a Table.`,
    );
    expect(warned(`MetricIndicatorWithStrikethrough(412, "${note(LONG_NOTE)}", 500)`)).toBe("");
    expect(warned(`MetricIndicatorWithStrikethrough(412, "${note(LONG_NOTE + 9)}", 500)`)).toMatch(/The figure "412" has a note of 41 characters \("n{40}…"\)/);
  });

  it("says a verdict whose title runs on, in a Callout or a TextCallout", () => {
    const title = (n: number) => "t".repeat(n);
    expect(warned(`Callout("info", "${title(LONG_VERDICT)}", "d")`)).toBe("");
    expect(warned(`Callout("info", "${title(LONG_VERDICT + 1)}", "d")`)).toBe(
      `The Callout title "${title(40)}…" runs 65 characters: a verdict's title is a few words. Put the rest in its description.`,
    );
    expect(warned(`TextCallout("info", "${title(LONG_VERDICT)}", "d")`)).toBe("");
    expect(warned(`TextCallout("info", "${title(LONG_VERDICT + 1)}", "d")`)).toMatch(/^The TextCallout title "t{40}…" runs 65 characters/);
  });

  it("says five lines at most", () => {
    const many = Array.from({ length: 8 }, (_, i) => `TextContent("${long}${i}")`).join(", ");
    expect(warned(many).split("\n")).toHaveLength(5);
  });

  it("says nothing of a program that does not parse: its errors come first", () => {
    const check = checkKit(`root = Stack([TextContent("${long}"), Foo("x")])`);
    expect(check.errors.length).toBeGreaterThan(0);
    expect(check.warnings).toEqual([]);
  });

  it("names the kit's components only, never the old ones", () => {
    const words = [warned(`TextContent("${long}")`), warned('Callout("error", "a", "A"), Callout("warning", "b", "B"), TextCallout("info", null, "C")'), warned('Table([Col("Status", ["done"])])'), warned('BarChart(["a"], [Series("S", [1])])')].join("\n");
    expect(words).not.toMatch(/\b(Stat|Badge|Row|Heading|Breakdown|collapsed|Card with)\b/);
  });
});

describe("what a good output says", () => {
  it("says nothing of the guide's good examples, read in the kit's components", () => {
    for (const [name, text] of corpus.filter(([n]) => /^guide-good-/.test(n))) {
      const check = checkKit(toKit(text));
      expect(check, name).toEqual({ errors: [], warnings: [] });
    }
  });
});
