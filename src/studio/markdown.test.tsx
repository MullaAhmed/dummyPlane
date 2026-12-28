// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { renderMarkdown, resolveLink, safeHref } from "./markdown";

/** Renders Markdown to an HTML string for assertions. */
const html = (src: string) => renderToStaticMarkup(<>{renderMarkdown(src)}</>);

describe("renderMarkdown", () => {
  it("renders headings of every level", () => {
    const out = html("# One\n### Three\n###### Six");
    expect(out).toContain(">One</h1>");
    expect(out).toContain(">Three</h3>");
    expect(out).toContain(">Six</h6>");
  });

  it("keeps a hash that ends a title (C#, F#), and drops only a closing sequence after a space", () => {
    const out = html("# C#\n## F# and C#\n### Closed ###");
    expect(out).toContain(">C#</h1>");
    expect(out).toContain(">F# and C#</h2>");
    expect(out).toContain(">Closed</h3>");
  });

  it("renders paragraphs separated by blank lines", () => {
    const out = html("first line\nsame para\n\nsecond");
    expect(out).toContain("<p>first line same para</p>");
    expect(out).toContain("<p>second</p>");
  });

  it("renders unordered and ordered lists", () => {
    const out = html("- a\n* b\n+ c\n\n1. one\n2. two");
    expect(out).toMatch(/<ul[^>]*><li>a<\/li><li>b<\/li><li>c<\/li><\/ul>/);
    expect(out).toMatch(/<ol[^>]*><li>one<\/li><li>two<\/li><\/ol>/);
  });

  it("goes on counting over a blank line, code or a paragraph between the steps", () => {
    const items = (out: string) => [...out.matchAll(/<ol( start="\d+")?[^>]*>/g)].map(([, start]) => start ?? "");
    expect(items(html("1. one\n\n2. two\n\n3. three"))).toEqual([""]);
    expect(html("1. one\n\n2. two").match(/<li>/g)).toHaveLength(2);
    // Code under a step, at its words' margin, is the step's.
    const inside = html("1. one\n\n   ```sh\n   npm test\n\n     -v\n   ```\n\n2. two");
    expect(items(inside)).toEqual([""]);
    expect(inside).toContain("npm test\n\n  -v</code>");
    expect(inside.match(/<li>/g)).toHaveLength(2);
    // Code at the page's margin cuts the list in two: the second half keeps its numbers.
    expect(items(html("1. one\n```\nx\n```\n2. two\n3. three"))).toEqual(["", ' start="2"']);
    expect(items(html("1. one\n\nA word.\n\n2. two"))).toEqual(["", ' start="2"']);
  });

  it("draws a list inside a list", () => {
    expect(html("- a\n  - b\n    - c\n- d")).toMatch(/<li>a<div[^>]*><ul[^>]*><li>b<div[^>]*><ul[^>]*><li>c<\/li><\/ul><\/div><\/li><\/ul><\/div><\/li><li>d<\/li>/);
    expect(html("1. a\n   - b\n2. c")).toMatch(/<ol[^>]*><li>a<div[^>]*><ul[^>]*><li>b<\/li><\/ul><\/div><\/li><li>c<\/li><\/ol>/);
    // Two marks at one margin are two lists; a line under an item's words goes on with them.
    expect(html("- a\n1. b")).toMatch(/<\/ul><ol/);
    expect(html("- a\nmore\n- b")).toContain("<li>a more</li><li>b</li>");
  });

  it("draws a task's box, done or not", () => {
    const out = html("- [x] done\n- [ ] open\n- [link](https://x.dev)");
    expect(out).toMatch(/aria-label="Done:"[^>]*>.*done/);
    expect(out).toMatch(/aria-label="To do:"[^>]*>.*open/);
    expect(out).not.toContain("[ ]");
    expect(out).toContain('href="https://x.dev"');
    expect(out).not.toContain("<input");
  });

  it("strikes words, draws bold and italic at once, and keeps a mark behind a backslash", () => {
    expect(html("~~old~~ a ~ b")).toContain("<del>old</del> a ~ b");
    expect(html("***both***")).toMatch(/<strong[^>]*><em>both<\/em><\/strong>/);
    expect(html("\\*not it\\* \\_x\\_")).toContain("*not it* _x_");
    expect(html("``a `b` c``")).toMatch(/<code[^>]*>a `b` c<\/code>/);
    // Inside code a backslash is a backslash: a Windows path keeps its own.
    expect(html("`D:\\_x\\.git`")).toContain("D:\\_x\\.git");
  });

  it("breaks a line where the text asks for it", () => {
    expect(html("one  \ntwo\\\nthree\nfour")).toContain("<p>one<br/>two<br/>three four</p>");
  });

  it("reads a text made to be deep, or never closed, at once", () => {
    const start = performance.now();
    html(">".repeat(5_000) + " x");
    html(Array.from({ length: 3_000 }, (_, i) => `${" ".repeat(i)}- x`).join("\n"));
    html("*".repeat(20_000));
    html("~~a".repeat(5_000));
    html("- a\n\n\n".repeat(5_000));
    expect(performance.now() - start).toBeLessThan(3_000);
  });

  it("renders fenced code blocks verbatim", () => {
    const out = html("```ts\nconst a = **b**;\n<b>x</b>\n```");
    expect(out).toContain("<pre");
    expect(out).toContain('data-lang="ts"');
    expect(out).toContain("const a = **b**;\n&lt;b&gt;x&lt;/b&gt;");
    expect(out).not.toContain("<strong>");
  });

  it("takes the first word of a fence's info string as its language, and closes the block where its closing fence is", () => {
    // `title=` and `{1,3}` follow the language in READMEs: the fence was not seen, and its closing fence opened one over the text after it.
    const out = html('```json title="package.json" {1}\n{"a": 1}\n```\nafter');
    expect(out).toContain('data-lang="json"');
    expect(out).not.toContain("title=");
    expect(out).toMatch(/<\/pre><p>after<\/p>/);
  });

  it("reads a file saved with a byte order mark (Notepad, PowerShell) from its first line", () => {
    // The file is read as it is on the disk: the mark came in front of its first line, which was then no heading.
    const out = html("﻿# Title\n\ntext");
    expect(out).toContain(">Title</h1>");
    expect(out).not.toContain("# Title");
  });

  it("renders inline formatting", () => {
    const out = html("**bold** *it* _it2_ `code` [site](https://x.dev)");
    expect(out).toContain('<strong class="font-semibold">bold</strong>');
    expect(out).toContain("<em>it</em>");
    expect(out).toContain("<em>it2</em>");
    expect(out).toMatch(/<code[^>]*>code<\/code>/);
    expect(out).toContain('href="https://x.dev"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noreferrer noopener"');
  });

  it("renders blockquotes, rules and tables", () => {
    const out = html("> quoted\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(out).toMatch(/<blockquote[^>]*>.*quoted.*<\/blockquote>/);
    expect(out).toContain("<hr");
    expect(out).toMatch(/<th[^>]*>a<\/th>/);
    expect(out).toMatch(/<td[^>]*>2<\/td>/);
  });

  it("escapes raw script tags", () => {
    const out = html("<script>alert(1)</script>");
    expect(out).not.toContain("<script");
    expect(out).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("escapes raw img tags", () => {
    const out = html("<img src=x onerror=alert(1)>");
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("reads a link whose address holds brackets, or that has a title", () => {
    expect(html("[a](https://x.dev/a_(b)), [c](https://x.dev/c \"The page\").")).toMatch(/href="https:\/\/x.dev\/a_\(b\)"[^>]*>a<\/a>, <a href="https:\/\/x.dev\/c"[^>]*>c<\/a>\./);
    expect(html("[bad](javascript:alert(1)), out")).toContain("bad</span>, out");
  });

  it("drops javascript: links", () => {
    const out = html("[x](javascript:alert(1)) [y]( JavaScript:alert(1)) [z](data:text/html,hi)");
    expect(out).not.toContain("href");
    expect(out).toContain("x");
  });

  it("renders images as text only", () => {
    const out = html("![logo](https://x.dev/a.png)");
    expect(out).not.toContain("<img");
    expect(out).toContain("[logo]");
  });
});

describe("safeHref", () => {
  it("allows http, https, mailto and relative links", () => {
    expect(safeHref("https://a.b")).toBe("https://a.b");
    expect(safeHref("mailto:a@b.c")).toBe("mailto:a@b.c");
    expect(safeHref("#anchor")).toBe("#anchor");
    expect(safeHref("docs/readme.md")).toBe("docs/readme.md");
  });

  it("rejects dangerous schemes", () => {
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref(" JAVA\tSCRIPT:alert(1)")).toBeNull();
    expect(safeHref("vbscript:x")).toBeNull();
    expect(safeHref("data:text/html,x")).toBeNull();
  });
});

describe("resolveLink (P2-51)", () => {
  it("resolves a relative link against the file's folder, without its anchor or query", () => {
    expect(resolveLink("docs/guide.md", "api.md")).toBe("docs/api.md");
    expect(resolveLink("docs/guide.md", "./img/a.png?raw#x")).toBe("docs/img/a.png");
    expect(resolveLink("docs/guide.md", "../src/main.ts#L3")).toBe("src/main.ts");
    expect(resolveLink("docs/guide.md", "/README.md")).toBe("README.md");
    expect(resolveLink("README.md", "my%20notes.md")).toBe("my notes.md");
  });

  it("goes nowhere for a bare anchor or a path out of the project", () => {
    expect(resolveLink("docs/guide.md", "#install")).toBeNull();
    expect(resolveLink("docs/guide.md", "../../etc/passwd")).toBeNull();
  });

  it("leaves relative links as text when nothing can open them", () => {
    const out = html("[spec](docs/a.md) [web](https://x.dev)");
    expect(out).not.toContain('href="docs/a.md"');
    expect(out).toContain("spec");
    expect(out).toContain('href="https://x.dev"');
  });
});

it("keeps the underscores inside a name: a tool's is not bold", () => {
  expect(html("Call mcp__staging__run_migration, then __stop__.")).toContain("mcp__staging__run_migration");
  expect(html("Call mcp__staging__run_migration, then __stop__.")).toMatch(/<strong[^>]*>stop<\/strong>/);
});
