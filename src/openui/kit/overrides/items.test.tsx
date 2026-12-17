// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkKit } from "../check";
import { KitView } from "../KitView";
import { diffKind } from "./CodeView";
import { shareOf } from "./Progress";
import { STATUS_MARK, STATUSES } from "./Steps";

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
const program = (...lines: string[]) => ["root = Stack([a])", ...lines].join("\n");

describe("CodeBlock in the app's own part", () => {
  it("colours a diff by the first character of each line: + on the ok ink, - on the danger ink, the file headers and the rest plain", async () => {
    expect(["+ a", "- b", "+++ c", "--- d", "@@ -1 +1 @@", " e", "+"].map(diffKind)).toEqual(["add", "del", "plain", "plain", "hunk", "plain", "add"]);
    const host = await show(program('a = CodeBlock("diff", "@@ -1,2 +1,2 @@\\n-old line\\n+new line\\n context")'));
    const lines = [...host.querySelectorAll("[data-diff]")];
    expect(lines.map((line) => [line.getAttribute("data-diff"), line.textContent])).toEqual([["hunk", "@@ -1,2 +1,2 @@"], ["del", "-old line"], ["add", "+new line"], ["plain", " context"]]);
    expect(lines[1].className).toContain("text-dp-danger");
    expect(lines[2].className).toContain("text-dp-ok");
  });

  it("shows a command with its $ in the quiet ink, and a language it does not know plain", async () => {
    const shell = await show(program('a = CodeBlock("sh", "$ pnpm test\\nok")'));
    expect(shell.querySelector("[data-prompt]")?.textContent).toBe("$ ");
    expect(shell.querySelector("pre code")?.textContent).toBe("$ pnpm test\nok");
    const odd = await show(program('a = CodeBlock("brainfuck", "+++[>+<-]")'));
    expect(odd.querySelector("pre code")?.textContent).toBe("+++[>+<-]");
    expect(odd.querySelector("[data-diff]")).toBeNull();
  });

  it("highlights a known language with the palette's colours once the highlighter is loaded, and has a copy button", async () => {
    const host = await show(program('a = CodeBlock("ts", "const x: number = 1;")'));
    for (let wait = 0; wait < 20 && !host.querySelector("pre code span[style]"); wait++) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
    expect(host.querySelector("pre code span[style]")).not.toBeNull();
    expect(host.querySelector("pre code")?.textContent).toBe("const x: number = 1;");
    expect(host.querySelector("button[aria-label='Copy code']")).not.toBeNull();
  });
});

describe("Steps with a status", () => {
  it("draws each status as a mark of its own shape, in its ink, with its word for a screen reader", async () => {
    const items = STATUSES.map((status) => `StepsItem("Step ${status}", "details of ${status}", "${status}")`).join(", ");
    const host = await show(program(`a = Steps([${items}])`));
    const steps = [...host.querySelectorAll(".openui-step-item")];
    expect(steps.map((step) => step.getAttribute("data-status"))).toEqual([...STATUSES]);
    steps.forEach((step, i) => {
      const status = STATUSES[i];
      const mark = step.querySelector<HTMLElement>(".openui-step-number > .dp-step-mark")!;
      expect(mark.getAttribute("data-status"), status).toBe(status);
      expect(mark.getAttribute("title"), status).toBe(STATUS_MARK[status].word);
      expect(mark.style.color, status).toBe(STATUS_MARK[status].ink);
      expect(mark.querySelector("svg[aria-hidden]"), status).not.toBeNull();
      expect(mark.querySelector(".sr-only")?.textContent, status).toBe(STATUS_MARK[status].word);
      expect(step.querySelector(".openui-step-number-inner"), status).toBeNull();
      expect(step.querySelector(".openui-step-details")?.textContent, status).toBe(`details of ${status}`);
    });
    // The shapes tell them apart as well as the inks: five statuses, five icons.
    expect(new Set(steps.map((step) => step.querySelector(".dp-step-mark svg")!.innerHTML)).size).toBe(STATUSES.length);
  });

  it("keeps the kit's number for a step with no status, and reads details as Markdown", async () => {
    const host = await show(program('a = Steps([StepsItem("Install", "`bun install`, **fast**"), StepsItem("Build", "vite build")])'));
    expect([...host.querySelectorAll(".openui-step-number-inner")].map((n) => n.textContent)).toEqual(["1", "2"]);
    expect(host.querySelector(".openui-step-details code")?.textContent).toBe("bun install");
    expect(host.querySelector(".openui-step-details strong")?.textContent).toBe("fast");
  });

  it("refuses a status that is not one of the five", () => {
    expect(checkKit(program('a = Steps([StepsItem("A", "b", "done")])')).errors).toEqual([]);
    expect(checkKit(program('a = Steps([StepsItem("A", "b", "finished")])')).errors.length).toBeGreaterThan(0);
  });
});

describe("Tabs, Accordion and Card take what an output needs", () => {
  it("lets a Tab and an Accordion hold any component: a strip of figures, a Card, a Tag", () => {
    const tabs = program('a = Tabs([TabItem("a", "Failing · 3", [Stack([MetricIndicatorInline(3, "failing"), MetricIndicatorInline(409, "passing")], "row"), Tag("Failed", "danger")]), TabItem("b", "Notes", [Card([TextContent("x")])])])');
    expect(checkKit(tabs)).toEqual({ errors: [], warnings: [] });
    const accordion = program('a = Accordion([AccordionItem("log", "Log", [Callout("info", "T", "D"), Table([Col("A", [1])]), Accordion([AccordionItem("in", "Inner", [TextContent("x")])])])])');
    expect(checkKit(accordion)).toEqual({ errors: [], warnings: [] });
    expect(checkKit(program("a = Card([Progress(3, 10)])")).errors).toEqual([]);
  });

  it("draws the first tab, with its count in the label, and the content of an Accordion item", async () => {
    const host = await show(program('a = Stack([Tabs([TabItem("a", "Failing · 3", [Stack([MetricIndicatorInline(3, "failing")])]), TabItem("b", "Passing · 409", [TextContent("green")])]), Accordion([AccordionItem("log", "Log", [Tag("Done", "success")])])])'));
    expect([...host.querySelectorAll("[role='tab']")].map((tab) => tab.textContent)).toEqual(["Failing · 3", "Passing · 409"]);
    expect(host.textContent).toContain("failing");
    expect(host.textContent).toContain("Log");
  });
});

describe("Accordion, folded when it first draws", () => {
  const click = (element: Element | null | undefined) => act(async () => void element?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
  const program = (body: string) => `root = Stack([${body}])`;

  it("keeps every section shut until the user opens one, one at a time", async () => {
    const host = await show(program('Accordion([AccordionItem("a", "First", [TextContent("alpha")]), AccordionItem("b", "Second", [TextContent("beta")])])'));
    const triggers = () => [...host.querySelectorAll<HTMLElement>("button[aria-expanded]")];
    expect(triggers().map((t) => t.textContent)).toEqual(["First", "Second"]);
    expect(triggers().map((t) => t.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
    expect(host.textContent).not.toContain("alpha");
    await click(triggers()[0]);
    expect(host.textContent).toContain("alpha");
    expect(triggers().map((t) => t.getAttribute("aria-expanded"))).toEqual(["true", "false"]);
    await click(triggers()[1]);
    expect(host.textContent).toContain("beta");
    expect(host.textContent).not.toContain("alpha");
    await click(triggers()[1]);
    expect(host.textContent).not.toContain("beta");
  });

  it("holds any component, a chart or a table among them, that stays out of the first screen", async () => {
    const host = await show(program('Accordion([AccordionItem("log", "Slowest files", [BarChart(["a", "b", "c"], [Series("s", [1, 2, 3])])])])'));
    expect(host.querySelector("[data-openui-chart]")).toBeNull();
    expect(host.textContent).toContain("Slowest files");
  });
});

describe("Progress", () => {
  it("is the share of a ratio, between 0 and 100, and 0 for what is no number", () => {
    expect(shareOf(30, 60)).toEqual({ value: 30, max: 60, percent: 50 });
    expect(shareOf(150, 100).percent).toBe(100);
    expect(shareOf(-5, 100).percent).toBe(0);
    expect(shareOf(NaN, 100).percent).toBe(0);
    expect(shareOf(Infinity, 100).percent).toBe(0);
    expect(shareOf(5, 0)).toEqual({ value: 5, max: 100, percent: 5 });
    expect(shareOf(5, "x")).toEqual({ value: 5, max: 100, percent: 5 });
  });

  it("draws a bar with its figures out of another max, a label, and a variant ink", async () => {
    const host = await show(program('a = Stack([Progress(9, 14, "Tasks done"), Progress(88, 100, "Budget used, %", "warning"), Progress(40)])'));
    const bars = [...host.querySelectorAll("[role='progressbar']")];
    expect(bars.map((bar) => bar.getAttribute("aria-valuenow"))).toEqual(["9", "88", "40"]);
    expect(host.textContent).toContain("9 / 14");
    expect(host.textContent).toContain("64%");
    expect(bars[1].firstElementChild?.className).toContain("bg-dp-wait");
    expect(bars[0].firstElementChild?.className).toContain("bg-dp-accent");
    expect(bars[0].getAttribute("aria-label")).toBe("Tasks done");
  });

  it("sets its figures in mono and its label in the UI sans: the label sits outside the mono span", async () => {
    const host = await show(program('a = Progress(9, 14, "Tasks done")'));
    const figures = [...host.querySelectorAll<HTMLElement>("[data-dp-progress] .font-mono")];
    expect(figures).toHaveLength(1);
    expect(figures[0].className).toContain("tabular-nums");
    expect(figures[0].textContent).toBe("9 / 1464%");
    const label = [...host.querySelectorAll<HTMLElement>("[data-dp-progress] span")].find((span) => span.textContent === "Tasks done")!;
    expect(label.closest(".font-mono")).toBeNull();
  });
});
