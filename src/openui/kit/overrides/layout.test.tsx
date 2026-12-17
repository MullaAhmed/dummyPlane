// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkKit } from "../check";
import { KitView } from "../KitView";
import { splitFigure } from "./Metric";

/** The page of an output: its Stacks, its strip of figures and its verdict. */

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: (() => void)[] = [];
afterEach(() => mounted.splice(0).forEach((unmount) => unmount()));

async function show(text: string) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KitView text={text} />));
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}
const texts = (host: ParentNode, selector: string) => [...host.querySelectorAll(selector)].map((el) => el.textContent);

describe("a Stack in an output", () => {
  it("is the page when it is the outermost, a section's gap between its parts; a nested one is not", async () => {
    const host = await show('root = Stack([Stack([TextContent("a")]), Stack([TextContent("b")], "row")])');
    const stacks = [...host.querySelectorAll<HTMLElement>(".dp-stack")];
    expect(stacks.map((s) => s.className)).toEqual(["dp-stack dp-stack-col dp-root", "dp-stack dp-stack-col", "dp-stack dp-stack-row"]);
    expect(stacks[0].style.gap).toBe("var(--dp-out-section)");
    expect(stacks[1].style.gap).toBe("var(--openui-space-m)");
  });

  it("keeps a wide gap of the page as written", async () => {
    const host = await show('root = Stack([TextContent("a")], "column", "xl")');
    expect(host.querySelector<HTMLElement>(".dp-root")!.style.gap).toBe("var(--openui-space-xl)");
  });

  it("still reads a stored program of positional arguments", async () => {
    const program = 'root = Stack([a, b], "row", "l", null, null, true)\na = TextContent("first")\nb = TextContent("second")';
    expect(checkKit(program).errors).toEqual([]);
    const host = await show(program);
    const page = host.querySelector<HTMLElement>(".dp-root.dp-stack-row")!;
    expect(page.style.gap).toBe("var(--openui-space-l)");
    expect(page.style.flexWrap).toBe("wrap");
    expect(page.textContent).toContain("first");
    expect(page.textContent).toContain("second");
  });
});

describe("figures", () => {
  const FIGURES = 'MetricIndicatorInline("3.4 GB", "on disk"), MetricIndicatorInline(21999, "files"), MetricIndicatorWithStrikethrough(1200, "build ms", 25000, {direction: "down", value: 95})';

  it("in a Stack of their own are a strip of stat tiles: the number, its unit, its note, what it replaces and its way", async () => {
    const program = `root = Stack([Stack([${FIGURES}], "row"), TextContent("x")])`;
    expect(checkKit(program).errors).toEqual([]);
    const host = await show(program);
    const strip = host.querySelector(".dp-stats")!;
    expect(strip.getAttribute("data-count")).toBe("3");
    const stats = [...strip.querySelectorAll(".dp-stat")];
    expect(stats).toHaveLength(3);
    expect(stats[0].querySelector(".dp-stat-value")!.firstChild!.textContent).toBe("3.4");
    expect(stats[0].querySelector(".dp-stat-unit")?.textContent).toBe("GB");
    expect(texts(strip, ".dp-stat-value").slice(1)).toEqual(["21,999", "1,200"]);
    expect(stats[1].querySelector(".dp-stat-unit")).toBeNull();
    expect(texts(strip, ".dp-stat-note")).toEqual(["on disk", "files", "build ms"]);
    expect(stats[2].querySelector("s.dp-stat-was")?.textContent).toBe("25,000");
    const trend = stats[2].querySelector(".dp-stat-trend")!;
    expect(trend.getAttribute("data-direction")).toBe("down");
    expect(trend.textContent).toBe("down95%");
    expect(stats[0].querySelector(".dp-stat-trend, .dp-stat-was")).toBeNull();
  });

  it("beside anything else stay in the flex box", async () => {
    const host = await show('root = Stack([Stack([MetricIndicatorInline(3, "failing"), Tag("Failed", "danger")], "row")])');
    expect(host.querySelector(".dp-stats")).toBeNull();
    expect(host.querySelector(".dp-stack-row .dp-stat-value")?.textContent).toBe("3");
  });

  it("are split into a number and a unit, or left whole", () => {
    const cases: [string, string, string][] = [
      ["3.4 GB", "3.4", "GB"],
      ["96%", "96", "%"],
      ["~1 GB", "~1", "GB"],
      ["1.2M", "1.2", "M"],
      ["48 s", "48", "s"],
      ["21,999", "21,999", ""],
      ["v0.7-beta", "v0.7-beta", ""],
    ];
    for (const [value, number, unit] of cases) expect(splitFigure(value), value).toEqual({ number, unit });
  });
});

describe("the verdict", () => {
  it("is a pane in its tone, with the tone's mark: error and danger alike, none for neutral", async () => {
    const variants = ["info", "success", "warning", "error", "danger", "neutral"];
    const host = await show(`root = Stack([${variants.map((v) => `Callout("${v}", "Head ${v}", "Text")`).join(", ")}])`);
    const panes = [...host.querySelectorAll(".dp-callout")];
    expect(panes.map((p) => p.getAttribute("data-tone"))).toEqual(["info", "success", "warning", "danger", "danger", "neutral"]);
    expect(panes.map((p) => p.getAttribute("role"))).toEqual(variants.map(() => "note"));
    expect(panes.map((p) => p.querySelector("svg.dp-callout-mark") !== null)).toEqual([true, true, true, true, true, false]);
    expect(texts(host, ".dp-callout-title")).toEqual(variants.map((v) => `Head ${v}`));
  });

  it("reads its description as Markdown, and a TextCallout with no title has none", async () => {
    const host = await show('root = Stack([Callout("success", "Passes", "All **bold** checks"), TextCallout("info", null, "34 of 120 files are migrated.")])');
    const [full, short] = [...host.querySelectorAll(".dp-callout")];
    expect(full.querySelector(".dp-callout-text strong")?.textContent).toBe("bold");
    expect(short.getAttribute("data-tone")).toBe("info");
    expect(short.querySelector(".dp-callout-title")).toBeNull();
    expect(short.querySelector(".dp-callout-text")?.textContent).toBe("34 of 120 files are migrated.");
  });
});
