// @vitest-environment happy-dom
import { openUrl } from "@tauri-apps/plugin-opener";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readOutputImage } from "@/ipc/outputImage";
import { KitView } from "../KitView";

vi.mock("@/ipc/outputImage", async (original) => ({ ...(await original<typeof import("@/ipc/outputImage")>()), readOutputImage: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: (() => void)[] = [];
beforeEach(() => {
  vi.mocked(readOutputImage).mockReset();
  vi.mocked(readOutputImage).mockImplementation(() => Promise.resolve({ mime: "image/png" as const, modified: 1, bytes: new Uint8Array([137, 80, 78, 71]) }));
  URL.createObjectURL = vi.fn(() => "blob:image/1");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  mounted.splice(0).forEach((unmount) => unmount());
  vi.mocked(openUrl).mockClear();
});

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
const click = (element: Element | null | undefined) => act(async () => void element?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
const program = (...lines: string[]) => ["root = Stack([a])", ...lines].join("\n");
const rowsOf = (host: HTMLElement) => [...host.querySelectorAll("tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent));
const header = (host: HTMLElement, label: string) => [...host.querySelectorAll("th")].find((th) => th.textContent === label)!;
const rows = (n: number) => `[${Array.from({ length: n }, (_, i) => `"r${i + 1}"`).join(", ")}]`;

describe("a Table of the kit that the user works with", () => {
  it("is drawn with the kit's table parts: a header, rows, no pager", async () => {
    const host = await show(program('a = Table([Col("Test", ["login", "cart"]), Col("Status", [Tag("Passed", "success"), Tag("Failed", "danger")])])'));
    expect(host.querySelector("table.openui-table")).not.toBeNull();
    expect([...host.querySelectorAll("th")].map((th) => th.textContent)).toEqual(["Test", "Status"]);
    expect(rowsOf(host)).toEqual([["login", "Passed"], ["cart", "Failed"]]);
    expect(host.querySelector("td .openui-tag")).not.toBeNull();
    expect(host.textContent).not.toMatch(/Previous page|\d+ \/ \d+/);
  });

  // The kit's container scrolls, so a sticky head would stick to a box that never scrolls: ours is not one (kit.css holds the rules).
  it("lets its head stick to the output's own scroll: its container is not a scroller of its own", async () => {
    const host = await show(program('a = Table([Col("Test", ["login", "cart"])])'));
    expect(host.querySelector(".openui-table-container.dp-table-container")).not.toBeNull();
  });

  it("sorts by a click on a header, the other way on the next, as written on the third; blanks last, words as people count", async () => {
    const host = await show(program('a = Table([Col("Name", ["b", "a", "c", "item 10", "item 9"]), Col("Size", [10, null, 9, 2, 1])])'));
    const name = () => header(host, "Name");
    expect(name().getAttribute("aria-sort")).toBeNull();
    await click(name().querySelector("button"));
    expect(name().getAttribute("aria-sort")).toBe("ascending");
    expect(rowsOf(host).map((row) => row[0])).toEqual(["a", "b", "c", "item 9", "item 10"]);
    await click(name().querySelector("button"));
    expect(name().getAttribute("aria-sort")).toBe("descending");
    expect(rowsOf(host).map((row) => row[0])).toEqual(["item 10", "item 9", "c", "b", "a"]);
    await click(name().querySelector("button"));
    expect(name().getAttribute("aria-sort")).toBeNull();
    expect(rowsOf(host).map((row) => row[0])).toEqual(["b", "a", "c", "item 10", "item 9"]);
    await click(header(host, "Size").querySelector("button"));
    expect(rowsOf(host).map((row) => row[0])).toEqual(["item 9", "item 10", "c", "b", "a"]);
    await click(header(host, "Size").querySelector("button"));
    expect(rowsOf(host).map((row) => row[0])).toEqual(["b", "c", "item 10", "item 9", "a"]);
  });

  it("folds past ten rows to eight behind a button, and shows ten whole", async () => {
    const long = await show(program(`a = Table([Col("Row", ${rows(11)})])`));
    expect(rowsOf(long)).toHaveLength(8);
    const more = [...long.querySelectorAll("button")].find((b) => b.textContent === "Show all 11 rows")!;
    expect(more.getAttribute("aria-expanded")).toBe("false");
    await click(more);
    expect(rowsOf(long)).toHaveLength(11);
    expect(more.textContent).toBe("Show fewer rows");
    const ten = await show(program(`a = Table([Col("Row", ${rows(10)})])`));
    expect(rowsOf(ten)).toHaveLength(10);
    expect([...ten.querySelectorAll("button")].some((b) => b.textContent?.startsWith("Show all"))).toBe(false);
  });

  it("aligns a column of numbers right, in figures, its header too: with or without a unit", async () => {
    const host = await show(program('a = Table([Col("Test", ["a", "b"]), Col("ms", [12, 340], "number"), Col("Time", ["48 s", "6 s"]), Col("Note", ["x", "12"])])'));
    const cells = (i: number) => [...host.querySelectorAll("tbody tr")].map((row) => row.querySelectorAll("td")[i]);
    for (const i of [1, 2]) {
      expect(cells(i).every((cell) => cell.className.includes("openui-table-align-right") && cell.className.includes("dp-table-number"))).toBe(true);
      expect(host.querySelectorAll("th")[i].querySelector(".openui-table-head-content")!.className).toContain("openui-table-align-right");
    }
    for (const i of [0, 3]) expect(cells(i).some((cell) => cell.className.includes("openui-table-align-right"))).toBe(false);
  });

  it("says when there are no rows, and draws nothing without a column", async () => {
    const empty = await show(program('a = Table([Col("Name", [])])'));
    expect(empty.textContent).toContain("No rows");
    const none = await show(program("a = Table([])"));
    expect(none.querySelector("table")).toBeNull();
  });
});

describe("Markdown of the kit, made safe and in the app's look", () => {
  it("draws a table (GFM) with the kit's table parts", async () => {
    const host = await show(program('a = MarkDownRenderer("| File | Lines |\\n| --- | ---: |\\n| parse.ts | 120 |")'));
    expect(host.querySelector("table.openui-table")).not.toBeNull();
    expect([...host.querySelectorAll("td")].map((td) => td.textContent)).toEqual(["parse.ts", "120"]);
    expect(host.textContent).not.toContain("| ---");
  });

  it("opens an http(s) link through the opener and never navigates; any other link reads as its label", async () => {
    const host = await show(program('a = MarkDownRenderer("Read [the docs](https://example.com/a) and [this](javascript:alert(1)) and [that](file:///C:/x).")'));
    const links = [...host.querySelectorAll("a[href]")];
    expect(links).toHaveLength(1);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => void links[0].dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(openUrl).toHaveBeenCalledTimes(1);
    expect(openUrl).toHaveBeenCalledWith("https://example.com/a");
    expect(host.textContent).toContain("this and that");
  });

  it("shows a local picture as a thumbnail and says a web picture is not shown", async () => {
    const host = await show(program('a = MarkDownRenderer("![Home](D:/shots/home.png) ![Logo](https://example.com/logo.png)")'));
    await act(async () => {});
    expect(vi.mocked(readOutputImage)).toHaveBeenCalledWith("D:/shots/home.png");
    expect(host.querySelector("[data-image] img")?.getAttribute("src")).toBe("blob:image/1");
    expect(host.querySelector('[data-image-placeholder="web"]')?.textContent).toBe("Web images are not shown in dummyPlane");
    expect(host.querySelector('img[src^="https:"]')).toBeNull();
  });

  it("draws a fence with the app's code part, and inline code in mono", async () => {
    const host = await show(program('a = MarkDownRenderer("Use `pnpm test`.\\n\\n```ts\\nconst x = 1;\\n```")'));
    await act(async () => {});
    expect(host.querySelector("[data-dp-code] pre code")?.textContent).toBe("const x = 1;");
    expect(host.querySelector("[data-dp-code] pre")?.getAttribute("data-lang")).toBe("ts");
    expect(host.querySelector("pre pre")).toBeNull();
    expect(host.querySelector("code.openui-markdown-renderer-code")?.textContent).toBe("pnpm test");
    expect(host.querySelector("button[aria-label='Copy code']")).not.toBeNull();
  });

  // The copy button has a gutter of its own beside the code: over it, a long line ran under the icon.
  it("keeps the copy button beside the code, not over it", async () => {
    const host = await show(program('a = MarkDownRenderer("```ts\\nconst x = 1;\\n```")'));
    await act(async () => {});
    const block = host.querySelector("[data-dp-code]")!;
    const button = block.querySelector("button[aria-label='Copy code']")!;
    expect(button.parentElement).toBe(block);
    expect(button.className).not.toContain("absolute");
    expect(block.querySelector("pre")!.contains(button)).toBe(false);
  });
});
