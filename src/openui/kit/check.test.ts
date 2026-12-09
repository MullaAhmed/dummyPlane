import { describe, expect, it } from "vitest";
import { checkKit, hasKitMark, KIT_MARK, parseKit, readKit, stripKitMark, withKitMark } from "./check";
import { KIT_NAMES, kitLibrary, REMOVED_NAMES } from "./library";

/**
 * Card B1 of the OpenUI kit move: what an agent may write with the kit, and
 * what is refused with a line it can act on. Nothing in an output runs by
 * itself: no forms, no variables, no Query, and two actions only.
 */

const program = (...lines: string[]) => ["root = Stack([a])", ...lines].join("\n");
const errorsOf = (text: string) => checkKit(text).errors.join("\n");

describe("the kit's library, as dummyPlane offers it", () => {
  it("is the kit less 28 components, rooted at Stack, with its own words for each group", () => {
    expect(REMOVED_NAMES).toHaveLength(28);
    expect(kitLibrary.root).toBe("Stack");
    // The kit's 82, less 28, and Progress, which it has not.
    expect(KIT_NAMES).toHaveLength(82 - 28 + 1);
    expect(KIT_NAMES).toContain("Progress");
    expect(KIT_NAMES.filter((name) => REMOVED_NAMES.includes(name))).toEqual([]);
    expect(KIT_NAMES).toEqual(expect.arrayContaining(["Stack", "Card", "Tag", "Table", "Col", "Callout", "MetricIndicatorInline", "BarChart", "Tabs", "TabItem", "Accordion", "Steps", "CodeBlock", "Button"]));
  });

  it("teaches no form, state, Query or removed component in its prompt, notes included", () => {
    const prompt = kitLibrary.prompt();
    for (const name of REMOVED_NAMES) expect(prompt, name).not.toMatch(new RegExp(`(^|[^A-Za-z])${name}[(\\s,.:]`, "m"));
    expect(prompt).not.toMatch(/\$[a-zA-Z]|@Set|@Reset|@Run|Query\(|Mutation\(|@Each|@Filter|@Count|data\.rows/);
    expect(prompt).toContain("Tag(");
  });

  it("reorders Tag so the status comes second: Tag(text, variant, icon, size)", () => {
    expect(errorsOf(program('a = Tag("Passed", "success")'))).toBe("");
    const tag = readKit(program('a = Tag("Passed", "success")'))!;
    expect(JSON.stringify(tag.root)).toContain('"variant":"success"');
    expect(errorsOf(program('a = Tag("Passed", "success", null, "sm")'))).toBe("");
  });

  it("takes a number where a figure is a string: MetricIndicatorInline(412)", () => {
    expect(errorsOf(program('a = Stack([MetricIndicatorInline(412, "tests"), MetricIndicatorWithStrikethrough(98, "ms", 120)])'))).toBe("");
  });

  it("takes Callout without the kit's reactive visible, error and danger both the danger look", () => {
    expect(errorsOf(program('a = Stack([Callout("error", "Failed", "Three tests"), Callout("danger", "Failed", "Three tests"), Callout("success", "Ok", "All pass")])'))).toBe("");
    expect(errorsOf(program('a = Callout("success", "Only a title")'))).toMatch(/missing required field/);
    expect(errorsOf(program('a = Callout("info", "T", "D", true)'))).not.toBe("");
  });
});

describe("what an agent may write", () => {
  it("passes a program of the kit with no error and no warning", () => {
    const ui = [
      "root = Stack([verdict, figures, checks, next])",
      'verdict = Callout("success", "Every check passes", "Ready to merge")',
      'figures = Stack([MetricIndicatorInline(412, "tests", {direction: "up", value: 12}), MetricIndicatorInline("84%", "coverage")], "row", "l")',
      'checks = Table([Col("Check", ["Lint", "Types"]), Col("Status", [Tag("Passed", "success"), Tag("Passed", "success")])])',
      'next = Buttons([Button("Fix it", @ToAssistant("Fix the failing test"), "secondary"), Button("CI run", @OpenUrl("https://ci.example.com/1"), "tertiary")])',
    ].join("\n");
    expect(checkKit(ui)).toEqual({ errors: [], warnings: [] });
  });

  it("refuses a removed name by its own name and says why, in one line each", () => {
    for (const [name, call, why] of [
      ["Form", 'Form("f", Buttons([]), [])', /read-only/],
      ["Input", 'Input("x", "X")', /read-only/],
      ["Modal", 'Modal("m", $open, [])', /variables/],
      ["Carousel", 'Carousel([[TextContent("a")]])', /sideways/],
      ["ImageBlock", 'ImageBlock("https://x.test/a.png", "a")', /web address/],
    ] as const) {
      const errors = checkKit(program(`a = Stack([${call}])`)).errors.filter((line) => line.includes(name));
      expect(errors[0], name).toMatch(new RegExp(`${name} is not available in dummyPlane: .*`));
      expect(errors[0], name).toMatch(why);
      expect(errors[0], name).not.toContain("\n");
    }
  });

  it("points an unknown name to the guide, without the kit's list of every component", () => {
    const errors = checkKit(program('a = Stack([Foo("x")])')).errors;
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBe('In a: Unknown component "Foo": call output_guide for the components.');
  });

  it("refuses $variables, Query and Mutation", () => {
    expect(errorsOf('root = Stack([TextContent("x")])\n$count = 0')).toMatch(/\$variables are not available/);
    expect(errorsOf('root = Stack([TextContent("x")])\ndata = Query("tool", {})')).toMatch(/Query\(\) and Mutation\(\) are not available/);
  });

  it("allows @ToAssistant and @OpenUrl, bare or inside Action, and refuses every other step", () => {
    const button = (action: string) => program(`a = Button("Go", ${action})`);
    expect(errorsOf(button('@ToAssistant("run it")'))).toBe("");
    expect(errorsOf(button('Action([@ToAssistant("run it")])'))).toBe("");
    expect(errorsOf(button('@OpenUrl("https://example.com/a")'))).toBe("");
    expect(errorsOf(button('Action([@ToAssistant("a"), @OpenUrl("http://example.com")])'))).toBe("");
    expect(errorsOf(button("@Run(query)"))).toMatch(/@Run is not available in dummyPlane: an output is read-only\. The actions are @ToAssistant/);
    expect(errorsOf(button('Action([@ToAssistant("a"), @Reset($x)])'))).toMatch(/@Reset is not available/);
    expect(errorsOf(button('Action([@Set($x, 1)])'))).toMatch(/@Set is not available/);
  });

  it("refuses an @OpenUrl that is not a literal http or https address", () => {
    const open = (url: string) => errorsOf(program(`a = Button("Go", @OpenUrl(${url}))`));
    expect(open('"file:///C:/x"')).toMatch(/@OpenUrl takes a literal http or https address.*"file:\/\/\/C:\/x"/);
    expect(open('"javascript:alert(1)"')).toMatch(/not one/);
    expect(open('"/relative"')).toMatch(/not one/);
    expect(open("x")).toMatch(/a computed value/);
    expect(open('"https://example.com"')).toBe("");
  });

  it("says what is wrong in a line an agent can act on: the signature of a missing field, an unclosed string, a name never defined", () => {
    expect(errorsOf(program('a = Callout("info", "T")'))).toMatch(/In a: missing required field "\/description" — signature: Callout\(/);
    expect(errorsOf('root = Stack([TextContent("open')).toMatch(/not closed/);
    expect(errorsOf("root = Stack([a])")).toMatch(/never defined: a/);
    expect(errorsOf("")).toMatch(/empty/);
    expect(errorsOf("Here is the report")).toMatch(/first line must be the root statement/);
    expect(errorsOf(`root = Stack([TextContent("${"x".repeat(200_001)}")])`)).toMatch(/200000/);
  });

  it("warns of a statement that is defined and never used", () => {
    expect(checkKit('root = Stack([TextContent("x")])\nlost = TextContent("y")').warnings.join(" ")).toMatch(/not reachable from root.*lost/);
  });
});

describe("the mark of a program written for the kit", () => {
  const text = 'root = Stack([TextContent("a // b # c")])';

  it("is the last line, added once and stripped back, whatever the line ends are", () => {
    const marked = withKitMark(text);
    expect(marked).toBe(`${text}\n${KIT_MARK}`);
    expect(hasKitMark(marked)).toBe(true);
    expect(hasKitMark(text)).toBe(false);
    expect(withKitMark(marked)).toBe(marked);
    expect(withKitMark(`${marked}\n\n`)).toBe(marked);
    expect(stripKitMark(marked)).toBe(text);
    expect(stripKitMark(text)).toBe(text);
    expect(hasKitMark(marked.replace(/\n/g, "\r\n"))).toBe(true);
    expect(stripKitMark(`${text}\r\n${KIT_MARK}\r\n`)).toBe(text);
  });

  it("is a comment to the parser: the program reads the same with it, and a // inside a string stays", () => {
    const plain = parseKit(text);
    const marked = parseKit(withKitMark(text));
    const clean = (result: ReturnType<typeof parseKit>) => JSON.parse(JSON.stringify({ root: result.root, meta: result.meta }, (key, value) => (key === "componentId" ? undefined : value)));
    expect(clean(marked)).toEqual(clean(plain));
    expect(JSON.stringify(marked.root)).toContain("a // b # c");
    expect(checkKit(withKitMark(text))).toEqual({ errors: [], warnings: [] });
  });

  it("does not mistake a line inside a string for the mark", () => {
    expect(hasKitMark('root = Stack([TextContent("x\\n// openui: kit")])')).toBe(false);
  });
});
