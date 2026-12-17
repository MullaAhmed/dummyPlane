// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KitView } from "../KitView";
import { BAR_WIDTH, CHART_HEIGHT, chartRows } from "./Charts";

/** The kit's charts with an output's settings, and one series of horizontal bars drawn as a list. */

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
// The charts measure their labels with a canvas, which happy-dom lacks.
HTMLCanvasElement.prototype.getContext = (() => ({ font: "", measureText: (text: string) => ({ width: text.length * 6 }) })) as never;

const mounted: (() => void)[] = [];
afterEach(() => mounted.splice(0).forEach((unmount) => unmount()));

async function show(chart: string) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KitView text={`root = Stack([${chart}])`} />));
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}
const series = (count: number) => `[${Array.from({ length: count }, (_, i) => `Series("S${i}", [1, 2, 3])`).join(", ")}]`;

describe("the rows of a chart", () => {
  const element = (category: string, values: unknown[]) => ({ type: "element", typeName: "Series", props: { category, values } });

  it("are one per label, keyed by the series' names in order; a missing value is null or absent", () => {
    const { rows, names } = chartRows(["a", "b", "c"], [element("Size", [1, 2]), element("Time", [3, "x", 5])]);
    expect(names).toEqual(["Size", "Time"]);
    expect(rows).toEqual([{ category: "a", Size: 1, Time: 3 }, { category: "b", Size: 2, Time: null }, { category: "c", Time: 5 }]);
    expect(chartRows(null, null)).toEqual({ rows: [], names: [] });
  });

  it("are drawn short, in thin bars", () => {
    expect([CHART_HEIGHT, BAR_WIDTH]).toEqual([220, 24]);
  });
});

describe("horizontal bars", () => {
  it("of one series are a list: each label, a bar as long as its share of the largest, the figure", async () => {
    const host = await show('HorizontalBarChart(["parse.ts", "check.ts", "none.ts"], [Series("Lines", [21999, 5500, 0])])');
    const list = host.querySelector("[data-dp-bars]")!;
    expect(list.className).toBe("dp-bars");
    expect(list.getAttribute("aria-label")).toBe("Lines");
    const rows = [...list.querySelectorAll(".dp-bars-row")];
    expect(rows.map((row) => row.querySelector(".dp-bars-name")?.textContent)).toEqual(["parse.ts", "check.ts", "none.ts"]);
    expect(rows.map((row) => row.querySelector(".dp-bars-value")?.textContent)).toEqual(["21,999", "5,500", "0"]);
    const fills = rows.map((row) => parseFloat(row.querySelector<HTMLElement>(".dp-bars-track > .dp-bars-fill")!.style.width));
    expect(fills[0]).toBe(100);
    expect(fills[1]).toBeCloseTo(25, 1);
    expect(fills[2]).toBe(0);
  });

  it("of two series are the kit's chart", async () => {
    const host = await show(`HorizontalBarChart(["a", "b", "c"], ${series(2)})`);
    expect(host.querySelector(".openui-horizontal-bar-chart-container")).not.toBeNull();
    expect(host.querySelector(".dp-bars")).toBeNull();
  });
});

describe("a legend", () => {
  it("is drawn only where there are two series or more to tell apart", async () => {
    for (const [chart, drawn] of [
      ["BarChart", ".openui-bar-chart-container"],
      ["LineChart", ".openui-line-chart-container"],
      ["AreaChart", ".openui-area-chart-container"],
    ]) {
      const one = await show(`${chart}(["a", "b", "c"], ${series(1)})`);
      expect(one.querySelector(drawn), chart).not.toBeNull();
      expect(one.querySelector(".openui-chart-legend-container"), chart).toBeNull();
      const two = await show(`${chart}(["a", "b", "c"], ${series(2)})`);
      expect(two.querySelector(".openui-chart-legend-container")?.textContent, chart).toBe("S0S1");
    }
  });
});
