// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_THEME, themeStore, type ThemeChoice } from "@/app/theme";
import { checkKit } from "../check";
import { KitView } from "../KitView";
import { CHART_COLOURS, STATUS_COLOURS } from "../theme";
import { shareOf, splitColours } from "./SplitBar";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
// The legend measures its labels with a canvas, which happy-dom lacks.
HTMLCanvasElement.prototype.getContext = (() => ({ font: "", measureText: (text: string) => ({ width: text.length * 6 }) })) as never;

const mounted: (() => void)[] = [];
afterEach(() => {
  mounted.splice(0).forEach((unmount) => unmount());
  themeStore.setState({ choice: DEFAULT_THEME });
});

async function show(text: string, choice: ThemeChoice = "expressive") {
  themeStore.setState({ choice });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<KitView text={text} />));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

/** The colour each part of the bar is drawn in, by the style it carries, as hex. */
const colours = (host: HTMLElement) => {
  const hex = (value: string) => {
    const m = /rgb\((\d+), (\d+), (\d+)\)/.exec(value);
    return m ? `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("").toUpperCase()}` : value.toUpperCase();
  };
  return [...host.querySelectorAll<HTMLElement>("[style*='background']")].map((el) => hex(el.style.backgroundColor)).filter((c) => /^#[0-9A-F]{6}$/.test(c));
};

const STATES = 'root = Stack([SingleStackedBarChart(["Done", "Running", "Waiting", "Failed"], [9, 3, 1, 1], ["success", "info", "warning", "danger"])])';

describe("the parts under a split bar", () => {
  const parts = (host: HTMLElement) => [...host.querySelectorAll(".dp-split .dp-split-part")].map((part) => [".dp-split-name", ".dp-split-value", ".dp-split-share"].map((s) => part.querySelector(s)?.textContent));

  it("has a row for every part: its name, its amount as written and its share", async () => {
    const host = await show('root = Stack([SingleStackedBarChart(["a", "b", "c"], [1, 2, 3])])');
    expect(host.querySelector(".dp-split")?.getAttribute("data-parts")).toBe("3");
    expect(parts(host)).toEqual([["a", "1", "17%"], ["b", "2", "33%"], ["c", "3", "50%"]]);
  });

  it("folds none away behind a button, however many there are", async () => {
    const host = await show('root = Stack([SingleStackedBarChart(["a", "b", "c", "d", "e", "f"], [6000, 5, 4, 3, 2, 1])])');
    expect(parts(host)).toHaveLength(6);
    expect(parts(host)[0]).toEqual(["a", "6,000", "100%"]);
    expect(parts(host)[5]).toEqual(["f", "1", "<1%"]);
    expect(host.querySelector(".dp-split button")).toBeNull();
  });

  it("says a share in whole percent, a sliver as under one, nothing of a whole that is nothing", () => {
    expect([shareOf(23, 100), shareOf(1, 1000), shareOf(0, 10), shareOf(5, 0), shareOf(0, 0)]).toEqual(["23%", "<1%", "0%", "", ""]);
  });
});

describe("a split bar whose parts are states", () => {
  it("takes the status ink of each tone, so Failed reads as danger, in each palette", async () => {
    for (const choice of ["calm", "electric", "expressive", "glass"] as const) {
      const host = await show(STATES, choice);
      const drawn = colours(host);
      const wanted = [STATUS_COLOURS[choice].success, STATUS_COLOURS[choice].info, STATUS_COLOURS[choice].warning, STATUS_COLOURS[choice].danger];
      // The bar's four segments, then the four swatches of the parts under it: the same colours twice.
      expect(drawn.slice(0, 4), choice).toEqual(wanted);
      expect(drawn.slice(4, 8), choice).toEqual(wanted);
    }
  });

  it("gives a part with no tone the next colour of the categorical palette, which holds no status hue", async () => {
    const host = await show('root = Stack([SingleStackedBarChart(["A", "Failed", "B", "C"], [4, 1, 3, 2], [null, "danger", null, null])])');
    expect(colours(host).slice(0, 4)).toEqual([CHART_COLOURS.expressive[0], STATUS_COLOURS.expressive.danger, CHART_COLOURS.expressive[1], CHART_COLOURS.expressive[2]]);
    for (const status of [STATUS_COLOURS.expressive.success, STATUS_COLOURS.expressive.warning, STATUS_COLOURS.expressive.danger]) expect(CHART_COLOURS.expressive).not.toContain(status);
  });

  it("is the categorical palette, in order, when no part has a tone: as the kit draws it", async () => {
    const host = await show('root = Stack([SingleStackedBarChart(["a", "b", "c"], [1, 2, 3])])', "calm");
    expect(colours(host).slice(0, 3)).toEqual([...CHART_COLOURS.calm].slice(0, 3));
  });

  it("is written with tones as the library's own argument: a tone, or null for a part with none", () => {
    expect(checkKit(STATES)).toEqual({ errors: [], warnings: [] });
    expect(checkKit('root = Stack([SingleStackedBarChart(["a"], [1], [null])])').errors).toEqual([]);
  });

  it("picks by tone, then by order among the parts without one", () => {
    expect(splitColours("calm", [], 2)).toEqual([CHART_COLOURS.calm[0], CHART_COLOURS.calm[1]]);
    expect(splitColours("calm", ["danger", null, "x"], 3)).toEqual([STATUS_COLOURS.calm.danger, CHART_COLOURS.calm[0], CHART_COLOURS.calm[1]]);
  });
});
