// @vitest-environment happy-dom
import { createParser, Renderer } from "@openuidev/react-lang";
import { openuiLibrary } from "@openuidev/react-ui/genui-lib";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Card A2 of the OpenUI kit move: the kit (react-ui 0.20.3 on react-lang and
 * lang-core 1.3.0) is installed and works as the plan says, before anything
 * draws with it. Nothing here is dummyPlane's own code yet.
 */

// katex decides at import time that a document without a doctype is in quirks mode, and then refuses to render.
vi.hoisted(() => Object.defineProperty(document, "compatMode", { value: "CSS1Compat", configurable: true }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// The kit's charts and tooltips measure with these; happy-dom has neither.
class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= Observer;
// Charts size their axes with a canvas, which happy-dom lacks.
HTMLCanvasElement.prototype.getContext = (() => ({ font: "", measureText: (text: string) => ({ width: text.length * 6 }) })) as never;

/** The 28 components dummyPlane does not offer: forms, state, and what needs a URL or hides content sideways. */
export const REMOVED = [
  "Form", "FormControl", "Label", "Input", "TextArea", "Select", "SelectItem", "DatePicker", "Slider",
  "CheckBoxGroup", "CheckBoxItem", "RadioGroup", "RadioItem", "SwitchGroup", "SwitchItem",
  "Chips", "ChipItem", "OptionCards", "OptionCard", "EditableTable",
  "Modal", "Carousel",
  "ImageBlock", "ImageGallery", "ImageText", "ImageTextLarge", "VisualCardBlock", "VisualCardItem",
];

const extended = openuiLibrary.extend({ components: { remove: REMOVED } });
const parse = (text: string, library = extended) => createParser(library.toJSONSchema(), library.root).parse(text);

const mounted: (() => void)[] = [];
afterEach(() => mounted.splice(0).forEach((unmount) => unmount()));
async function show(text: string) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<Renderer response={text} library={extended} />));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

describe("the kit installed for dummyPlane", () => {
  it("builds the extended library without the 28 removed components, root Stack", () => {
    const all = Object.keys(openuiLibrary.components);
    const kept = Object.keys(extended.components);
    expect(REMOVED).toHaveLength(28);
    expect(REMOVED.every((name) => all.includes(name))).toBe(true);
    expect(REMOVED.filter((name) => kept.includes(name))).toEqual([]);
    expect(kept).toHaveLength(all.length - 28);
    expect(extended.root).toBe("Stack");
  });

  it("teaches no removed component's signature in its prompt", () => {
    const prompt = extended.prompt();
    // A signature line starts with the component's name and its parenthesis.
    const taught = REMOVED.filter((name) => new RegExp(`^${name}\\(`, "m").test(prompt));
    expect(taught).toEqual([]);
    expect(openuiLibrary.prompt()).toMatch(/^Form\(/m);
  });

  it("refuses a form inside a Card, and the whole program of a removed name", () => {
    const form = parse('root = Card([Form("f", Buttons([Button("Go")]), [])])');
    expect(form.meta.errors.length).toBeGreaterThan(0);
    expect(JSON.stringify(form.meta.errors)).toMatch(/Form/);
    expect(parse('root = Card([Form("f", Buttons([Button("Go")]), [])])', openuiLibrary as never).meta.errors).toEqual([]);
    const modal = parse('root = Stack([Modal("m", false, [TextContent("x")])])');
    expect(modal.meta.errors.length).toBeGreaterThan(0);
  });

  it("draws a bar chart of two series, and a legend click hides a series and the next brings it back, under zustand 5", async () => {
    const host = await show('root = Stack([BarChart(["Mon", "Tue", "Wed"], [Series("Done", [1, 3, 6]), Series("Open", [13, 11, 8])])])');
    expect(host.querySelector("svg")).not.toBeNull();
    const legend = [...host.querySelectorAll<HTMLElement>(".openui-chart-legend-item")].find((item) => item.textContent === "Open");
    expect(legend, "the legend item of the second series").toBeTruthy();
    const bars = () => host.querySelectorAll("path.openui-bar-chart-bar").length;
    expect(bars()).toBe(6);
    await act(async () => legend!.click());
    expect(bars()).toBe(3);
    await act(async () => legend!.click());
    expect(bars()).toBe(6);
  });

  it("draws math in TextContent through katex, which the kit loads on demand (single dollars stay text)", async () => {
    const host = await show('root = Stack([TextContent("Area is $$x^2$$ here, a price is $5")])');
    // The kit imports rehype-katex from an effect, then draws again.
    for (let wait = 0; wait < 30 && !host.querySelector(".katex"); wait++) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))));
    expect(host.querySelector(".katex")).not.toBeNull();
    expect(host.textContent).toContain("a price is $5");
  });

  it("skips an optional argument with null, and drops only the component that lacks a required one", () => {
    const tag = parse('root = Stack([Tag("Passed", null, null, "success")])');
    expect(tag.meta.errors).toEqual([]);
    const missing = parse('root = Stack([Callout("success", "Title only"), TextContent("after")])');
    expect(missing.meta.errors.length).toBeGreaterThan(0);
    expect(JSON.stringify(missing.root)).toMatch(/after/);
  });
});
