// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { FLOAT_INSET, TITLE_BAR_BOTTOM, TITLE_BAR_HEIGHT, TITLE_BAR_TOP } from "./layout";
import { readSource } from "@/theme/cssBlocks";
import { TitleBar } from "./TitleBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  mockWindows("main");
  mockIPC((cmd) => (cmd === "plugin:window|is_maximized" ? false : undefined), { shouldMockEvents: true });
});
afterEach(() => clearMocks());

it("floats as a rounded bar inside a strip that moves the window: the margins above and beside the bar drag too", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<TitleBar leading={<span>dummyPlane</span>} />));
  const strip = host.firstElementChild as HTMLElement;
  const bar = strip.firstElementChild as HTMLElement;
  // The strip keeps the bar off the window's top and sides; the bar is a pill (a radius of half its height).
  // Their places are index.css's, from the strip's own measures: docked over the Chat view, it moves them (layout.ts).
  expect(strip.style.getPropertyValue("--dp-strip-h")).toBe(`${TITLE_BAR_BOTTOM}px`);
  expect(strip.style.getPropertyValue("--dp-strip-top")).toBe(`${TITLE_BAR_TOP}px`);
  expect(strip.style.getPropertyValue("--dp-strip-inset")).toBe(`${FLOAT_INSET}px`);
  const css = readSource("index.css");
  expect(css).toMatch(/\[data-title-strip\] \{\s*height: var\(--dp-strip-h\);\s*padding: var\(--dp-strip-top\) var\(--dp-strip-inset\) 0;/);
  expect(css).toMatch(/\[data-title-bar\] \{\s*height: var\(--dp-bar-h\);[^}]*border-radius: calc\(var\(--dp-bar-h\) \/ 2\);/);
  // Docked, the same bar is flush with the window: no inset, no radius.
  expect(css).toMatch(/\[data-docked\] \[data-title-strip\] \{\s*height: var\(--dp-bar-h\);\s*padding: 0;/);
  expect(css).toMatch(/\[data-docked\] \[data-title-bar\] \{\s*border-radius: 0;/);
  expect(bar.className).toContain("dp-glass-strong");
  // The strip is no surface: the canvas shows through it.
  expect(strip.className).not.toContain("dp-glass");
  expect(strip.getAttribute("data-tauri-drag-region")).toBe("");
  await act(async () => root.unmount());
  host.remove();
});

it("moves the window from its empty space only, with the logo, its content and the window buttons", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<TitleBar leading={<button type="button">mk-webapp</button>} trailing={<span>3</span>} />));
  const strip = host.firstElementChild as HTMLElement;
  const bar = strip.firstElementChild as HTMLElement;
  expect(strip.style.getPropertyValue("--dp-bar-h")).toBe(`${TITLE_BAR_HEIGHT}px`);
  // Bare attributes: Tauri drags only on clicks aimed at the strip, the bar, its columns or their spacers.
  const regions = [...host.querySelectorAll("[data-tauri-drag-region]")];
  expect(regions.map((r) => r.getAttribute("data-tauri-drag-region"))).toEqual(["", "", "", "", "", ""]);
  expect(regions[0]).toBe(strip);
  expect(regions[1]).toBe(bar);
  expect(regions[2]).toBe(bar.querySelector("[data-title-columns]"));
  // Past the strip, the bar and its columns, the regions are spacers and the logo: no button in them.
  for (const spacer of regions.slice(3)) expect(spacer.querySelector("button")).toBeNull();
  expect(bar.querySelector("svg rect")!.getAttribute("fill")).toBe("currentColor");
  for (const label of ["Minimize", "Maximize", "Close dummyPlane"]) expect(host.querySelector(`[aria-label="${label}"]`)).not.toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it("centers its middle element between equal sides, which never cover it, and the middle does not drag", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<TitleBar leading={<span>dummyPlane</span>} center={<button type="button">Search</button>} />));
  const bar = host.querySelector<HTMLElement>("[data-title-bar]")!;
  const columns = bar.querySelector<HTMLElement>("[data-title-columns]")!;
  // The sides take at least their content's width, the middle what remains:
  // the usage meter no longer runs over the search field (README review).
  expect(columns.style.gridTemplateColumns).toBe("minmax(max-content, 1fr) minmax(0, auto) minmax(max-content, 1fr)");
  const center = [...host.querySelectorAll("button")].find((b) => b.textContent === "Search")!;
  expect(center.parentElement!.parentElement).toBe(columns);
  expect(center.parentElement!.className).toContain("min-w-0");
  expect(center.closest("[data-tauri-drag-region]")).toBe(columns);
  await act(async () => root.unmount());
  host.remove();
});

it("holds an open project's tabs in the bar, and gives way in order: the search, then the tabs, then the usage", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(<TitleBar leading={<button type="button">mk-webapp</button>} tabs={<nav>tabs</nav>} center={<button type="button">Search</button>} trailing={<span>usage</span>} />),
  );
  const bar = host.querySelector<HTMLElement>("[data-title-bar]")!;
  const columns = bar.querySelector<HTMLElement>("[data-title-columns]")!;
  const tabs = columns.querySelector<HTMLElement>("[data-title-tabs]")!;
  const search = columns.querySelector<HTMLElement>("[data-title-search]")!;
  // One surface: the bar's.
  expect(host.querySelectorAll(".dp-glass-strong")).toHaveLength(1);
  // The project, its tabs, then the search and the usage.
  expect(columns.textContent).toBe("mk-webapptabsSearchusage");
  const shrink = (el: HTMLElement) => Number(/shrink-\[(\d+)\]/.exec(el.className)?.[1] ?? 1);
  expect(shrink(search)).toBeGreaterThanOrEqual(100 * shrink(tabs));
  expect(shrink(tabs)).toBeGreaterThanOrEqual(100 * shrink(columns.lastElementChild as HTMLElement));
  // The search goes down to its icon, the tabs to one tab; the project never shrinks.
  expect(search.className).toContain("min-w-7");
  expect(tabs.className).toContain("min-w-[calc-size(max-content,min(size,15.5rem))]");
  expect((columns.firstElementChild as HTMLElement).className).toContain("shrink-0");
  // Empty space between the tabs and the search moves the window; the tabs do not.
  const spacer = tabs.nextElementSibling!;
  expect(spacer.getAttribute("data-tauri-drag-region")).toBe("");
  expect(spacer.className).toContain("flex-1");
  expect(tabs.hasAttribute("data-tauri-drag-region")).toBe(false);
  await act(async () => root.unmount());
  host.remove();
});

it("keeps Minimize, Maximize and Close out of the columns: a side too wide is cut, never the window buttons", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<TitleBar leading={<span>dummyPlane</span>} trailing={<span>usage</span>} />));
  const bar = host.querySelector<HTMLElement>("[data-title-bar]")!;
  const columns = bar.querySelector<HTMLElement>("[data-title-columns]")!;
  const close = host.querySelector('[aria-label="Close dummyPlane"]')!;
  // The columns shrink and clip (a 960 px window with an update and a model limit); the buttons sit beside them.
  expect(columns.className).toContain("min-w-0");
  expect(columns.className).toContain("overflow-hidden");
  expect(columns.contains(close)).toBe(false);
  expect(bar.lastElementChild!.contains(close)).toBe(true);
  expect((bar.lastElementChild as HTMLElement).className).toContain("shrink-0");
  await act(async () => root.unmount());
  host.remove();
});
