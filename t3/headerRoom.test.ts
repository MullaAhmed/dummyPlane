// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fitOf, holdRoom, MARKS, TIGHT } from "./headerRoom";

/** What the controls take at each step, words to close marks, beside the page's own toggles. */
const WIDTHS = [620, 460, 330, 280, 210];
const RIGHT = 1428;

let resized: () => void;
let stop: () => void;
beforeEach(() => {
  vi.stubGlobal("innerWidth", 1440);
  vi.stubGlobal("ResizeObserver", class {
    constructor(heard: () => void) {
      resized = heard;
    }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const at = (element: Element, left: () => number, width: () => number) =>
  Object.assign(element, { getBoundingClientRect: () => ({ left: left(), width: width(), right: left() + width() }) as DOMRect });
const wide = (element: Element, width: () => number) => Object.defineProperty(element, "clientWidth", { get: width, configurable: true });

/** The page's header, its panel `panel` wide with a tab for each of `tabs`, or shut (0). */
function page(panel: number, tabs: number[], widths = WIDTHS) {
  document.body.innerHTML = `
    <header data-chat-header><div class="pr-24"></div></header>
    ${panel ? '<div data-right-panel-tabbar class="pr-28"><div data-right-panel-tab-list><div class="w-max"></div></div></div>' : ""}
    <div data-workspace-titlebar-controls><span aria-hidden="${panel === 0}"></span><div class="dp-around"></div></div>`;
  const around = document.querySelector<HTMLElement>(".dp-around")!;
  const taken = () => widths[Number(around.dataset.dpFit ?? 0)];
  at(document.querySelector("[data-workspace-titlebar-controls]")!, () => RIGHT - taken(), taken);
  const title = document.querySelector(".pr-24")!;
  at(title, () => 260, () => 1160);
  wide(title, () => 1160);
  const bar = document.querySelector("[data-right-panel-tabbar]");
  const size = { panel };
  if (bar) wide(bar, () => size.panel);
  let left = 900;
  for (const width of tabs) {
    const from = left;
    document.querySelector(".w-max")!.append(at(document.createElement("div"), () => from, () => width));
    left += width;
  }
  stop = holdRoom(window, around);
  return { fit: () => Number(around.dataset.dpFit), room: () => document.documentElement.style.getPropertyValue("--dp-room"), size };
}

it("keeps the room the controls take, whatever their width, and says all while the tabs have theirs", () => {
  const one = page(800, [80, 24]);
  expect(one.fit()).toBe(0);
  // From the window's edge to the controls, and a gap.
  expect(one.room()).toBe(`${1440 - RIGHT + WIDTHS[0] + 8}px`);
  stop();
  expect(page(800, [80, 24], [500, 400, 300, 250, 200]).room()).toBe("520px");
});

it("shortens the controls before the tabs, and again as the panel narrows", () => {
  const { fit, room, size } = page(800, [80, 80, 24]);
  expect(fit()).toBe(1);
  size.panel = 560;
  resized();
  expect(fit()).toBe(MARKS - 1);
  size.panel = 360;
  resized();
  expect(fit()).toBe(TIGHT);
  expect(room()).toBe(`${1440 - RIGHT + WIDTHS[TIGHT] + 8}px`);
});

it("with the panel shut keeps the chat's name clear, and nothing once the controls are gone", () => {
  const { fit, room } = page(0, []);
  expect(fit()).toBe(0);
  expect(room()).toBe(`${1420 - (RIGHT - WIDTHS[0]) + 8}px`);
  stop();
  expect(room()).toBe("");
});

it("draws the marks close only where not even a tab would be left", () => {
  const takes = (step: number) => WIDTHS[step];
  expect(fitOf(takes, 540, 900)).toBe(MARKS);
  expect(fitOf(takes, 360, 900)).toBe(TIGHT);
});
