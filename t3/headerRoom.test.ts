// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fitOf, holdRoom, MARKS, LINE } from "./headerRoom";

/** What the controls take at each step, from all their words to a line of their own (the page's toggles alone are left). */
const WIDTHS = [620, 460, 330, 280, 100];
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
  expect(fit()).toBe(LINE);
  expect(room()).toBe(`${1440 - RIGHT + WIDTHS[LINE] + 8}px`);
  expect(document.documentElement.hasAttribute("data-dp-line")).toBe(true);
  size.panel = 800;
  resized();
  expect(document.documentElement.hasAttribute("data-dp-line")).toBe(false);
});

it("counts the way back to the chat, before the tabs of a panel that took its place, as room the tabs do not have", () => {
  const { fit, size } = page(800, [80, 24]);
  expect(fit()).toBe(0);
  const back = at(document.createElement("button"), () => 640, () => 120);
  back.setAttribute("data-dp-back", "");
  document.querySelector("[data-right-panel-tabbar]")!.prepend(back);
  size.panel = 790;
  resized();
  expect(fit()).toBe(1);
});

it("with the panel shut keeps the chat's name clear, and nothing once the controls are gone", () => {
  const { fit, room } = page(0, []);
  expect(fit()).toBe(0);
  expect(room()).toBe(`${1420 - (RIGHT - WIDTHS[0]) + 8}px`);
  stop();
  expect(room()).toBe("");
});

it("in the panel's own lines (a small window) asks for no room, and says less until it fits its line", () => {
  document.body.innerHTML = '<div data-right-panel-tabbar class="pr-3"><div><div class="dp-around"><button></button></div></div></div>';
  const around = document.querySelector<HTMLElement>(".dp-around")!;
  wide(document.querySelector("[data-right-panel-tabbar]")!, () => 340);
  at(document.querySelector("button")!, () => 660, () => WIDTHS[Number(around.dataset.dpFit ?? 0)]);
  stop = holdRoom(window, around);
  expect(around.dataset.dpFit).toBe("2");
  expect(document.documentElement.style.getPropertyValue("--dp-room")).toBe("");
});

it("puts the marks under the tabs only where not even a tab would be left", () => {
  const takes = (step: number) => WIDTHS[step];
  expect(fitOf(takes, 540, 900)).toBe(MARKS);
  expect(fitOf(takes, 360, 900)).toBe(LINE);
});

it("gives the card's button its word only where it costs no other word", () => {
  const word = () => document.querySelector<HTMLElement>(".dp-around")!.dataset.dpCanvas;
  const room = page(800, [80, 24]);
  expect(word()).toBe("");
  // Too narrow for the word as well as the rest: the rest keeps all its words.
  room.size.panel = WIDTHS[0] + 20 + 112;
  const around = document.querySelector<HTMLElement>(".dp-around")!;
  const controls = document.querySelector("[data-workspace-titlebar-controls]")!;
  const taken = () => WIDTHS[Number(around.dataset.dpFit)] + (around.dataset.dpCanvas === undefined ? 0 : 100);
  at(controls, () => RIGHT - taken(), taken);
  resized();
  expect(room.fit()).toBe(0);
  expect(word()).toBeUndefined();
});
