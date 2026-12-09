// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GeneratedText } from "./GeneratedText";
import { COMPONENT_NAMES, splitGenerated } from "./detect";
import { highlight } from "./highlight";
import { checkKit, KIT_MARK, MAX_OUTPUT_CHARS, readKit } from "./kit/check";
import { TAUGHT_NAMES, kitGuide } from "./kit/guide";
import { KIT_NAMES } from "./kit/library";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("sonner", () => ({ toast: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const mounted: (() => void)[] = [];
afterEach(() => mounted.splice(0).forEach((unmount) => unmount()));

async function show(text: string, props: Partial<Parameters<typeof GeneratedText>[0]> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<GeneratedText text={text} {...props} />));
  // OpenUI loads on demand, the first time a text is OpenUI Lang.
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

describe("OpenUI Lang or Markdown", () => {
  it("renders plain text and Markdown as Markdown: no root line, no OpenUI", async () => {
    expect(readKit("# Title\n\nSome **bold** text\nx = 3")).toBeNull();
    const host = await show("# Title\n\n- a\n- b");
    expect(host.querySelector("[data-openui]")).toBeNull();
    expect(host.querySelector("h1")?.textContent).toBe("Title");
    expect(host.querySelectorAll("li")).toHaveLength(2);
  });

  it("keeps Markdown that shows a program further down as Markdown: its prose stays", async () => {
    const text = 'Use show_output like this:\n\n```\nroot = Stack([TextContent("hi")])\n```\n\nThen **call it**.';
    expect(readKit(text)).toBeNull();
    const host = await show(text);
    expect(host.querySelector("[data-openui]")).toBeNull();
    expect(host.textContent).toContain("Use show_output like this:");
    expect(host.querySelector("strong")?.textContent).toBe("call it");
    expect(await splitGenerated(text)).toEqual({ text });
  });

  it("splits a program into its text and itself (stored with the kit's mark), and refuses one with errors rather than keep what parsed", async () => {
    const program = 'root = Stack([TextContent("Done", "large-heavy"), TextContent("All green")])';
    const split = await splitGenerated(program);
    expect(split.text).toBe("Done\n\nAll green");
    expect(split.ui).toBe(`${program}\n${KIT_MARK}`);
    const broken = await splitGenerated('root = Stack([TextContent("kept"), Foo("lost"), missing])');
    expect(broken.ui).toBeUndefined();
    expect(broken.errors?.join(" ")).toMatch(/Unknown component "Foo".*never defined: missing/);
  });

  it("splits an old program the same way, as written", async () => {
    const old = 'root = Stack([Heading("Done"), Text("All green")])';
    expect(await splitGenerated(old)).toEqual({ text: "Done\n\nAll green", ui: old });
  });

  it("treats a root line that parses to nothing as text, shown as written", async () => {
    const host = await show("root = Nonsense(");
    expect(host.querySelector("[data-openui]")).toBeNull();
    expect(host.textContent).toContain("root = Nonsense(");
  });

  it("shows what parsed of a program with errors, says some did not, and keeps the source a click away", async () => {
    const text = 'root = Stack([TextContent("kept"), Foo("lost")])';
    const host = await show(text);
    expect(host.textContent).toContain("kept");
    expect(host.textContent).toContain("Part of this output could not be shown");
    expect(host.querySelector("pre")).toBeNull();
    const toggle = [...host.querySelectorAll("button")].find((b) => b.textContent === "Show source")!;
    await act(async () => toggle.click());
    expect(host.querySelector("pre")?.textContent).toBe(text);
  });

  it("does not call a forward reference an error while the text streams", async () => {
    const host = await show('root = Stack([a, b])\na = TextContent("first")', { isStreaming: true });
    expect(host.textContent).toContain("first");
    expect(host.textContent).not.toContain("could not be shown");
  });

  it("shows the raw text instead when asked for the source", async () => {
    const text = 'root = Stack([a])\na = TextContent("x")';
    const host = await show(text, { source: true });
    expect(host.querySelector("pre")?.textContent).toBe(text);
  });
});

describe("the guide and the checks an agent reads", () => {
  it("lists the taught components where the tool's description reads them, without loading OpenUI: the guide's short list, all the kit's", () => {
    expect([...COMPONENT_NAMES]).toEqual(TAUGHT_NAMES);
    expect(COMPONENT_NAMES).toHaveLength(33);
    for (const name of COMPONENT_NAMES) expect(KIT_NAMES, name).toContain(name);
  });

  it("answers output_guide with the kit's guide: its syntax and signatures, then the design rules, with no old component", () => {
    const guide = kitGuide();
    for (const name of COMPONENT_NAMES) expect(guide, name).toContain(`${name}(`);
    expect(guide).toContain("root = Stack(");
    expect(guide.indexOf("## Components")).toBeLessThan(guide.indexOf("# Designing a dummyPlane output"));
    expect(guide).not.toMatch(/^name: dummyplane-output$/m);
    expect(guide).not.toMatch(/\b(Badge|Stat|Breakdown|Heading|KeyValue)\(/);
    // It is read before an agent's first output, not paid by every session: still, keep it to a few pages.
    expect(guide.length).toBeLessThan(24_000);
  });

  it("says in plain words what to fix before anything is shown", () => {
    expect(checkKit("").errors[0]).toMatch(/empty/);
    expect(checkKit("# Just markdown").errors[0]).toMatch(/The first line must be the root statement/);
    expect(checkKit("x".repeat(MAX_OUTPUT_CHARS + 1)).errors[0]).toMatch(/most is 200000/);
    expect(checkKit('root = Stack([TextContent("open').errors.join(" ")).toMatch(/not closed/);
  });
});

describe("what OpenUI may not do in dummyPlane", () => {
  it("never loads the devtools widget: its package resolves to a stub that fetches nothing", async () => {
    const devtools = (await import("@openuidev/devtools")) as unknown as Record<string, unknown>;
    expect(Object.keys(devtools).sort()).toEqual(["OpenUIDevtools", "mountOpenUIDevtoolsFromCdn"]);
    expect((devtools.OpenUIDevtools as () => unknown)()).toBeNull();
  });

  it("keeps every style of a token inside another one: emphasis in a quote keeps the quote's ink, in a heading its weight", () => {
    const quote = highlight("> quoted *em* text", "markdown", "calm")!;
    expect(quote[0].find((token) => token.text === "em")?.style).toEqual({ color: "var(--dp-text-2)", fontStyle: "italic" });
    const heading = highlight("# Head *em*", "markdown", "calm")!;
    expect(heading[0].find((token) => token.text === "em")?.style).toEqual({ fontWeight: "600", fontStyle: "italic" });
  });

  it("highlights only the languages the Code Studio knows, in the palette's colours", () => {
    const lines = highlight("let a = 'x';\nfn()", "typescript", "calm")!;
    expect(lines).toHaveLength(2);
    expect(lines[0].some((token) => token.style?.color)).toBe(true);
    expect(highlight("x", "cobol", "calm")).toBeNull();
    expect(highlight("x", "../../etc", "calm")).toBeNull();
  });
});
