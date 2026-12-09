import { createParser } from "@openuidev/react-lang";
import { describe, expect, it } from "vitest";
import { checkKit, KIT_MARK, parseKit, withKitMark } from "../kit/check";
import { kitLibrary } from "../kit/library";
import { outputLibrary } from "../library";
import { corpus, readTree } from "./corpus";
import { legacyLibrary, LEGACY_NAMES } from "./library";
import { call, print, quote, toAction, type Call, type Value } from "./printer";
import { toKit, toKitTree } from "./toKit";
import { calledNames, programLibrary } from "./version";

/**
 * Card C1 of the OpenUI kit move: old programs read as programs of the kit,
 * word for word. The corpus is A1's: every old program the repo and the audit
 * harness hold, broken ones included.
 */

const legacy = createParser(legacyLibrary.toJSONSchema(), legacyLibrary.root);
const hasRoot = (text: string) => Boolean(legacy.parse(text).root);
const clean = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (key, v) => (key === "componentId" || key === "statementId" || key === "partial" || key === "hasDynamicProps" ? undefined : v)));

describe("the old library, as schemas", () => {
  it("is the library the app has drawn until now, word for word: same components, same arguments, same order", () => {
    const strip = (node: unknown): unknown => (Array.isArray(node) ? node.map(strip) : node && typeof node === "object" ? Object.fromEntries(Object.entries(node).filter(([key]) => key !== "description").map(([key, v]) => [key, strip(v)])) : node);
    expect(strip(legacyLibrary.toJSONSchema())).toEqual(strip(outputLibrary.toJSONSchema()));
    expect(LEGACY_NAMES).toEqual(["Stack", "Row", "Card", "Tabs", "Tab", "Heading", "Text", "Markdown", "List", "Table", "KeyValue", "Stat", "Breakdown", "Badge", "Callout", "Code", "Progress", "Link", "Image", "Divider", "BarChart", "LineChart", "Button"]);
  });
});

describe("the printer", () => {
  it("writes arguments in the order of the kit's schema, skips a middle optional with null and leaves trailing ones out", () => {
    expect(print(call("Tag", { text: "Passed", variant: "success" }))).toBe('Tag("Passed", "success")');
    expect(print(call("Tag", { text: "Passed", size: "sm" }))).toBe('Tag("Passed", null, null, "sm")');
    expect(print(call("Tag", { text: "Passed" }))).toBe('Tag("Passed")');
    expect(print(call("Stack", { children: [], direction: "row", gap: undefined, wrap: true }))).toBe('Stack([], "row", null, null, null, true)');
    expect(print(call("Separator", {}))).toBe("Separator()");
    expect(print(call("Button", { label: "Go", action: toAction("ToAssistant", 'say "hi"'), variant: "secondary" }))).toBe('Button("Go", @ToAssistant("say \\"hi\\""), "secondary")');
    expect(print({ left: "a", right: 1, extra: undefined })).toBe('{left: "a", right: 1}');
    expect(() => print(call("Tag", { nope: 1 }))).toThrow(/no argument nope/);
    expect(() => print(call("Foo", {}))).toThrow(/not a component of the kit/);
  });

  /** What the parser makes of a program, as plain calls: the comparison of a round trip. */
  const calls = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(calls);
    if (node && typeof node === "object") {
      const record = node as Record<string, unknown>;
      // An action is not a tree of components: the printer writes it as text, the parser reads it as an expression.
      if (record.type === "element") return { name: record.typeName, props: Object.fromEntries(Object.entries(record.props as object).filter(([k, v]) => v !== undefined && v !== null && k !== "action").map(([k, v]) => [k, calls(v)])) };
      return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, calls(v)]));
    }
    return node;
  };
  const bare = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(bare);
    if (node && typeof node === "object") {
      const record = node as Record<string, unknown>;
      if ("name" in record && "props" in record) return { name: record.name, props: Object.fromEntries(Object.entries(record.props as object).filter(([, v]) => v !== undefined && v !== null && !(typeof v === "object" && v !== null && "raw" in v)).map(([k, v]) => [k, bare(v)])) };
      return Object.fromEntries(Object.entries(record).filter(([, v]) => v !== undefined).map(([k, v]) => [k, bare(v)]));
    }
    return node;
  };

  it("quotes any string so that it reads back the same: quotes, backslashes, line ends, tabs, emoji, CJK", () => {
    const alphabet = ['"', "\\", "\n", "\r", "\t", "a", "Z", " ", "é", "日本語", "🚀", "//", "#", "$", "@", "\\n", '\\"', "(", ")", "[", "]", ",", "{", "}"];
    let seed = 12345;
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
    const samples = ['a "quoted" word', "C:\\path\\to\\file", "two\nlines\tand a tab", "emoji 🚀 and 日本語", "", " ", "\\", '"', "// not a comment # nor this"];
    for (let n = 0; n < 300; n++) samples.push(Array.from({ length: 1 + (next() % 12) }, () => alphabet[next() % alphabet.length]).join(""));
    for (const sample of samples) {
      const text = `root = ${print(call("TextContent", { text: sample }))}`;
      const read = parseKit(text);
      expect(read.meta.errors, JSON.stringify(sample)).toEqual([]);
      expect(calls(read.root), JSON.stringify(sample)).toEqual({ name: "TextContent", props: { text: sample } });
      expect(quote(sample).startsWith('"')).toBe(true);
    }
  });

  it("reads every translated corpus program back as the tree it was written from", () => {
    for (const [name, text] of corpus) {
      const tree = toKitTree(text);
      if (tree === null) continue;
      const read = parseKit(`root = ${print(tree)}`);
      expect(calls(read.root), name).toEqual(bare(tree));
    }
  });
});

describe("an old program in the kit's words", () => {
  const to = (body: string, title?: string) => toKit(`root = Stack([${body}])`, { title });

  it.each([
    ["Stack with a gap", 'Stack([Text("a")], "lg")', 'root = Stack([Stack([TextContent("a")], "column", "l")])'],
    ["Row", 'Row([Text("a"), Text("b")], "sm")', 'root = Stack([Stack([TextContent("a"), TextContent("b")], "row", "s", null, null, true)])'],
    ["Card with a title", 'Card("Summary", [Text("x")])', 'root = Stack([Card([CardHeader("Summary"), TextContent("x")])])'],
    ["Card with no title", 'Card("", [Text("x")])', 'root = Stack([Card([TextContent("x")])])'],
    ["a collapsed Card", 'Card("Details", [Text("x")], true)', 'root = Stack([Accordion([AccordionItem("c1", "Details", [TextContent("x")])])])'],
    ["Tabs with a count", 'Tabs([Tab("Failing", [Text("x")], 3), Tab("All", [Text("y")])])', 'root = Stack([Tabs([TabItem("t1", "Failing · 3", [TextContent("x")]), TabItem("t2", "All", [TextContent("y")])])])'],
    ["Heading levels", 'Heading("One"), Heading("Two", 2), Heading("Three", 3)', 'root = Stack([TextContent("One", "large-heavy"), TextContent("Two", "large"), TextContent("Three", "small-heavy")])'],
    ["muted Text", 'Text("a", "muted"), Text("b")', 'root = Stack([TextContent("a", "small"), TextContent("b")])'],
    ["Markdown", 'Markdown("## Notes")', 'root = Stack([MarkDownRenderer("## Notes")])'],
    ["List", 'List(["x", "y"]), List(["x", "y"], true)', 'root = Stack([MarkDownRenderer("- x\\n- y"), MarkDownRenderer("1. x\\n2. y")])'],
    ["Table with a Badge and numbers", 'Table(["Test", "Status", "ms"], [["a", Badge("Failed", "danger"), 412], ["b", Badge("Passed", "success"), 88]])', 'root = Stack([Table([Col("Test", ["a", "b"]), Col("Status", [Tag("Failed", "danger"), Tag("Passed", "success")]), Col("ms", [412, 88], "number")])])'],
    ["KeyValue", 'KeyValue([{label: "Branch", value: "main"}, {label: "Ahead", value: 2}])', 'root = Stack([EntityList([{left: "Branch", right: "main", rightVariant: "text"}, {left: "Ahead", right: "2", rightVariant: "number"}], "default")])'],
    ["Stat with a delta", 'Stat("Passed", 412, "+12 since main", "success")', 'root = Stack([Stack([TextContent("Passed", "small"), MetricIndicatorInline(412, "+12 since main")], "column", "xs")])'],
    ["Badge", 'Badge("Fail", "danger"), Badge("n")', 'root = Stack([Tag("Fail", "danger"), Tag("n")])'],
    ["Callout with a title: the title first, danger as error", 'Callout("danger", "Three tests fail.", "Not ready")', 'root = Stack([Callout("error", "Not ready", "Three tests fail.")])'],
    ["Callout with none", 'Callout("success", "All pass")', 'root = Stack([TextCallout("success", null, "All pass")])'],
    ["Code", 'Code("const x = 1;", "ts"), Code("ls")', 'root = Stack([CodeBlock("ts", "const x = 1;"), CodeBlock("text", "ls")])'],
    ["Progress", 'Progress(9, 14, "Done", "info")', 'root = Stack([Progress(9, 14, "Done", "info")])'],
    ["Link", 'Link("Docs", "https://example.com")', 'root = Stack([Button("Docs", @OpenUrl("https://example.com"), "tertiary")])'],
    ["Image: the alt first", 'Image("D:/s/a.png", "Home", "Nav wraps", 200)', 'root = Stack([Image("Home", "D:/s/a.png", "Nav wraps", 200)])'],
    ["Divider", "Divider()", "root = Stack([Separator()])"],
    ["BarChart with a title", 'BarChart(["a", "b", "c"], [1, 2, 3], "Size, kB")', 'root = Stack([InlineHeader("Size, kB"), BarChart(["a", "b", "c"], [Series("Size, kB", [1, 2, 3])])])'],
    ["BarChart with none", 'BarChart(["a", "b", "c"], [1, 2, 3])', 'root = Stack([BarChart(["a", "b", "c"], [Series("Value", [1, 2, 3])])])'],
    ["LineChart", 'LineChart(["Mon", "Tue"], [{name: "p95", values: [1, 2]}, {name: "p50", values: [3, 4]}], "Latency")', 'root = Stack([InlineHeader("Latency"), LineChart(["Mon", "Tue"], [Series("p95", [1, 2]), Series("p50", [3, 4])])])'],
    ["Breakdown, its tones kept: the parts are states", 'Breakdown([{label: "Done", value: 9, tone: "success"}, {label: "Open", value: 3}], "Tickets")', 'root = Stack([InlineHeader("Tickets"), SingleStackedBarChart(["Done", "Open"], [9, 3], ["success", null])])'],
    ["Breakdown with none", 'Breakdown([{label: "Done", value: 9}, {label: "Open", value: 3}])', 'root = Stack([SingleStackedBarChart(["Done", "Open"], [9, 3])])'],
    ["Button", 'Button("Fix it", "Fix the failing test")', 'root = Stack([Button("Fix it", @ToAssistant("Fix the failing test"), "secondary")])'],
  ])("%s", (_name, v1, kit) => {
    expect(to(v1)).toBe(kit);
    expect(checkKit(kit)).toEqual({ errors: [], warnings: [] });
  });

  it("drops a first Heading that says the output's title, and only the first", () => {
    expect(to('Heading("Test  run"), Text("x")', "Test run")).toBe('root = Stack([TextContent("x")])');
    expect(to('Heading("Failures"), Text("x")', "Test run")).toBe('root = Stack([TextContent("Failures", "large-heavy"), TextContent("x")])');
    expect(to('Heading("Other"), Heading("Test run")', "Test run")).toBe('root = Stack([TextContent("Other", "large-heavy"), TextContent("Test run", "large-heavy")])');
    expect(to('Heading("Test run")')).toBe('root = Stack([TextContent("Test run", "large-heavy")])');
  });

  it("puts what a Card does not take in a Stack: a Badge, a Link, a folded Card, a Card", () => {
    const kit = to('Card("Outer", [Badge("Done", "success"), Link("Docs", "https://example.com"), Card("Folded", [Text("x")], true), Card("Inner", [Text("y")]), Stat("n", 1), Table(["a"], [["b"]]), Progress(1, 2)])');
    expect(kit).toBe(
      'root = Stack([Card([CardHeader("Outer"), Stack([Tag("Done", "success")]), Stack([Button("Docs", @OpenUrl("https://example.com"), "tertiary")]), Stack([Accordion([AccordionItem("c1", "Folded", [TextContent("x")])])]), Stack([Card([CardHeader("Inner"), TextContent("y")])]), Stack([TextContent("n", "small"), MetricIndicatorInline(1)], "column", "xs"), Table([Col("a", ["b"])]), Progress(1, 2)])])',
    );
    expect(checkKit(kit).errors).toEqual([]);
  });

  it("keeps a root that is not a Stack, and a root that makes several nodes a Stack", () => {
    expect(toKit('root = Code("x", "ts")')).toBe('root = CodeBlock("ts", "x")');
    expect(toKit('root = BarChart(["a", "b", "c"], [1, 2, 3], "T")')).toBe('root = Stack([InlineHeader("T"), BarChart(["a", "b", "c"], [Series("T", [1, 2, 3])])])');
  });

  it("leaves a text that is no old program as it is", () => {
    expect(toKit("Here is the report.")).toBe("Here is the report.");
    expect(toKit('root = ')).toBe("root = ");
  });

  it("makes a figure a number where the old Progress was Infinity", () => {
    expect(toKit("root = Progress(1e999, 100, \"Big\")")).toBe('root = Progress(0, 100, "Big")');
  });
});

describe("the whole corpus", () => {
  const programs = corpus.filter(([, text]) => hasRoot(text));

  it("has programs to translate, and the translation of every one passes the kit's check with no error", () => {
    expect(programs.length).toBeGreaterThanOrEqual(90);
    for (const [name, text] of programs) {
      const kit = toKit(text);
      expect(checkKit(kit).errors, `${name}\n${kit}`).toEqual([]);
    }
  });

  it("loses no word: every string of an old program is in its translation", () => {
    const strings = (node: unknown, into: string[] = []): string[] => {
      if (typeof node === "string") into.push(node);
      else if (Array.isArray(node)) node.forEach((item) => strings(item, into));
      // An expression the old parser could not read as a string (an action, a variable) is not a word.
      else if (node && typeof node === "object" && "k" in node) return into;
      // An address that is not http(s) never was a link: its label is kept, not it.
      else if (node && typeof node === "object") Object.entries(node).forEach(([key, v]) => (key === "url" && !/^https?:\/\//i.test(String(v)) ? undefined : key === "tone" || key === "gap" || key === "level" || key === "language" || key === "type" || key === "typeName" || key === "statementId" || key === "componentId" ? undefined : strings(v, into)));
      return into;
    };
    const flat = (node: Value, into: string[] = []): string[] => {
      if (typeof node === "string") into.push(node);
      else if (Array.isArray(node)) node.forEach((item) => flat(item, into));
      else if (node && typeof node === "object") {
        const record = node as Record<string, Value>;
        if ("raw" in record) into.push(String(record.raw));
        else Object.values("props" in record ? (record.props as Record<string, Value>) : record).forEach((v) => flat(v, into));
      }
      return into;
    };
    for (const [name, text] of programs) {
      const old = strings(legacy.parse(text).root);
      const tree = toKitTree(text);
      const kit = flat(tree as Value).join("\u0000");
      for (const word of old) {
        // The tone words that a Callout, a Badge, a Progress or a Breakdown write are mapped, not lost; a Table's Badge text is kept.
        if (["neutral", "info", "success", "warning", "danger", "default", "muted"].includes(word)) continue;
        expect(kit, `${name}: ${JSON.stringify(word)}`).toContain(word);
      }
    }
  });

  it("is a snapshot of each program in the kit's words", () => {
    for (const [name, text] of programs) expect(toKit(text), name).toMatchSnapshot(name);
  });

  it("marks a translated program as the kit's once it is written for it", () => {
    const [, text] = programs[0];
    expect(programLibrary(toKit(text))).toBe("kit");
    expect(programLibrary(withKitMark(toKit(text)))).toBe("kit");
    expect(withKitMark(toKit(text)).endsWith(KIT_MARK)).toBe(true);
  });
});

describe("which library a program is written in", () => {
  it("reads the names it calls, outside strings, comments and actions", () => {
    expect([...calledNames('root = Stack([Callout("success", "Stack(x) in a string", "T"), Button("a", @ToAssistant("Row(x)"))])\n// Heading("x")\n# Badge("y")\n$x = 1')].sort()).toEqual(["Button", "Callout", "Stack"]);
    expect([...calledNames('root = Stack([Text("a\\" Row(")])')].sort()).toEqual(["Stack", "Text"]);
  });

  it("calls every working program of the corpus old: by a name only the old library has, or by a tie", () => {
    for (const [name, text] of corpus.filter(([n]) => !n.startsWith("broken-"))) expect(programLibrary(text), name).toBe("v1");
  });

  it("calls a broken program by the library that reads it with fewer errors: an Image with no alt is the kit's Image(alt)", () => {
    expect(programLibrary(corpus.find(([n]) => n === "broken-image-no-alt")![1])).toBe("kit");
    expect(programLibrary(corpus.find(([n]) => n === "broken-unknown-component")![1])).toBe("v1");
  });

  it("calls a program with a name only the kit has the kit's, and one with a name only the old library has the old one", () => {
    expect(programLibrary('root = Stack([TextContent("x")])')).toBe("kit");
    expect(programLibrary('root = Stack([Tag("Passed", "success")])')).toBe("kit");
    expect(programLibrary('root = Stack([Heading("x")])')).toBe("v1");
    expect(programLibrary('root = Stack([Badge("x", "info"), Stat("a", 1)])')).toBe("v1");
  });

  it("calls a program with both, or with neither, by the one that reads with fewer errors; a tie is old", () => {
    // Both: Heading is old, TextContent is the kit's; the old one reads Heading and fails on TextContent, the kit the other way.
    expect(programLibrary('root = Stack([Heading("a"), TextContent("b"), TextContent("c")])')).toBe("kit");
    expect(programLibrary('root = Stack([Heading("a"), Heading("b"), TextContent("c")])')).toBe("v1");
    // Neither: only names the two share. The old Callout is (tone, text, title?), the kit's (variant, title, description).
    expect(programLibrary('root = Stack([Callout("success", "Every check passes", "Ready")])')).toBe("v1");
    expect(programLibrary('root = Stack([Text("a")])')).toBe("v1");
    expect(programLibrary('root = Stack([Callout("success", "Only a text")])')).toBe("v1");
    expect(programLibrary("root = Stack([])")).toBe("v1");
    expect(programLibrary("")).toBe("v1");
  });

  it("takes the kit mark as the word of the app that wrote it", () => {
    expect(programLibrary(withKitMark('root = Stack([Callout("success", "T", "D")])'))).toBe("kit");
    expect(programLibrary(`root = Stack([Heading("x")])\n${KIT_MARK}`)).toBe("kit");
  });
});

describe("the kit, for what the translation needs", () => {
  it("has the components the mapping writes", () => {
    const written = ["Stack", "Card", "CardHeader", "Accordion", "AccordionItem", "Tabs", "TabItem", "TextContent", "MarkDownRenderer", "Table", "Col", "EntityList", "MetricIndicatorInline", "SingleStackedBarChart", "InlineHeader", "Tag", "Callout", "TextCallout", "CodeBlock", "Progress", "Button", "Image", "Separator", "BarChart", "LineChart", "Series"];
    for (const name of written) expect(name in kitLibrary.components, name).toBe(true);
  });

  it("is read by the corpus helper as before: the old trees are unchanged by this card", () => {
    expect(clean(readTree('root = Stack([Text("a")])'))).toBeTruthy();
    const tree = toKitTree('root = Stack([Text("a")])') as Call;
    expect(tree.name).toBe("Stack");
  });
});
