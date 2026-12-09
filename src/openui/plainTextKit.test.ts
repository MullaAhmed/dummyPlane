import { describe, expect, it } from "vitest";
import { generatedAsText } from "./plainText";
import { kitAsText, programAsText } from "./plainTextKit";

/**
 * Card C2 of the OpenUI kit move: "Copy as text" and read_node for programs of
 * the kit, and for old ones read in the kit's components first.
 */

const kit = (...lines: string[]) => kitAsText(["root = Stack([a])", ...lines].join("\n"));

describe("a program of the kit as Markdown", () => {
  it("lays out the groups: a Card with its header, Tabs and an Accordion as sections", () => {
    expect(kit('a = Card([CardHeader("Summary", "Run 12"), TextContent("x")])')).toBe("### Summary\n\nRun 12\n\nx");
    expect(kit('a = Tabs([TabItem("a", "Failing · 3", [TextContent("red")]), TabItem("b", "Passing", [TextContent("green")])])')).toBe("### Failing · 3\n\nred\n\n### Passing\n\ngreen");
    expect(kit('a = Accordion([AccordionItem("log", "Log", [TextContent("x")])])')).toBe("### Log\n\nx");
    expect(kit('a = Stack([InlineHeader("Slowest", "by file"), TextContent("y")])')).toBe("**Slowest**\n\nby file\n\ny");
  });

  it("says text, Markdown, a verdict and a note as they were written", () => {
    expect(kit('a = TextContent("plain **words**")')).toBe("plain **words**");
    expect(kit('a = MarkDownRenderer("## Notes\\n- one")')).toBe("## Notes\n- one");
    expect(kit('a = Callout("error", "Not ready", "Three tests fail.")')).toBe("> **Not ready**: Three tests fail.");
    expect(kit('a = TextCallout("success", null, "All pass")')).toBe("> All pass");
  });

  it("makes a Table a Markdown table, a Tag in a cell its text, and escapes a pipe", () => {
    expect(kit('a = Table([Col("Ticket", ["OPE-1", "OPE-2"]), Col("Status", [Tag("Done", "success"), Tag("Todo")]), Col("ms", [412, 88], "number")])')).toBe("| Ticket | Status | ms |\n| --- | --- | --- |\n| OPE-1 | Done | 412 |\n| OPE-2 | Todo | 88 |");
    expect(kit('a = Table([Col("a|b", ["x|y"])])')).toBe("| a\\|b |\n| --- |\n| x\\|y |");
  });

  it("says a figure with its note, a plan with its statuses, facts one per line, labels in brackets", () => {
    expect(kit('a = Stack([MetricIndicatorInline(412, "+12 since main"), MetricIndicatorInline("48 s")])')).toBe("412 (+12 since main)\n\n48 s");
    expect(kit('a = MetricIndicatorWithStrikethrough("98 ms", "p95", "120 ms")')).toBe("98 ms (was 120 ms) (p95)");
    expect(kit('a = Steps([StepsItem("Install", "bun install", "done"), StepsItem("Test", "vitest"), StepsItem("Ship", "later", "todo")])')).toBe("1. Install (done): bun install\n2. Test: vitest\n3. Ship (todo): later");
    expect(kit('a = EntityList([{left: "Branch", right: "main"}, {left: "Ahead", right: "2", rightVariant: "number"}], "default")')).toBe("- Branch: main\n- Ahead: 2");
    expect(kit('a = TagBlock(["vitest", "tsc"])')).toBe("[vitest] [tsc]");
  });

  it("says a chart as a table, one column per series, and the parts of a whole with their shares", () => {
    expect(kit('a = BarChart(["Mon", "Tue"], [Series("Passed", [380, 392]), Series("Failed", [14, 9])])')).toBe("|  | Passed | Failed |\n| --- | --- | --- |\n| Mon | 380 | 14 |\n| Tue | 392 | 9 |");
    expect(kit('a = SingleStackedBarChart(["Done", "Open"], [1, 3])')).toBe("- Done: 1 (25%)\n- Open: 3 (75%)");
  });

  it("fences code with more backticks than the code holds, and says its language; none for plain text", () => {
    expect(kit('a = CodeBlock("ts", "const x = 1;")')).toBe("```ts\nconst x = 1;\n```");
    expect(kit('a = CodeBlock("md", "Run:\\n```sh\\nnpm test\\n```")')).toBe("````md\nRun:\n```sh\nnpm test\n```\n````");
    expect(kit('a = CodeBlock("text", "ls")')).toBe("```\nls\n```");
  });

  it("says a ratio as its share, a link as its address, a picture as its path, a rule as a rule", () => {
    expect(kit('a = Stack([Progress(30, 60, "Tests"), Progress(5, 0), Progress(9, 14, "Done", "info")])')).toBe("Tests: 50%\n\nProgress: 5%\n\nDone: 64%");
    expect(kit('a = Stack([Button("Docs", @OpenUrl("https://example.com"), "tertiary"), Button("Fix", @ToAssistant("Fix it")), Button("None")])')).toBe("[Docs](https://example.com)");
    expect(kit('a = Image("Home", "D:/s/a.png", "Nav wraps", 200)')).toBe("![Home](<D:/s/a.png>)\nNav wraps");
    expect(kit('a = Stack([TextContent("a"), Separator(), TextContent("b")])')).toBe("a\n\n---\n\nb");
  });

  it("returns a text that is no program of the kit as it is", () => {
    expect(kitAsText("Here is the report.")).toBe("Here is the report.");
  });
});

describe("a program of either library as Markdown", () => {
  it("is what Copy as text and read_node use", () => {
    expect(generatedAsText).toBe(programAsText);
  });

  it("reads an old program in the kit's components first, and a program of the kit as it is", () => {
    expect(programAsText('root = Stack([Heading("Done"), Stat("Passed", 412, "+12 since main"), Badge("Fail", "danger")])')).toBe("### Done\n\nPassed\n\n412 (+12 since main)\n\nFail".replace("### Done", "Done"));
    expect(programAsText('root = Stack([TextContent("kit"), Tag("Done", "success")])')).toBe("kit\n\nDone");
    expect(programAsText("Plain words")).toBe("Plain words");
    expect(programAsText('root = Stack([Callout("success", "Every check passes", "Ready")])')).toBe("> **Ready**: Every check passes");
  });

  it("gives an old program the words of its figures, rows and notes, in the kit's Markdown", () => {
    const old = [
      "root = Stack([verdict, figures, failing])",
      'verdict = Callout("danger", "Three tests fail in the cart.", "Not ready to merge")',
      'figures = Row([Stat("Passed", 409, "+12 since main", "success"), Stat("Failed", 3, "+3 since main", "danger")])',
      'failing = Table(["Test", "Status", "Time, ms"], [["applies SPRING20", Badge("Failed", "danger"), 412], ["rounds each line", Badge("Failed", "danger"), 88]])',
    ].join("\n");
    expect(programAsText(old)).toBe(
      "> **Not ready to merge**: Three tests fail in the cart.\n\nPassed\n\n409 (+12 since main)\n\nFailed\n\n3 (+3 since main)\n\n| Test | Status | Time, ms |\n| --- | --- | --- |\n| applies SPRING20 | Failed | 412 |\n| rounds each line | Failed | 88 |",
    );
  });
});
