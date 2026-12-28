// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { coveredAt, watchSlot } from "./panelSlot";

const boxed = (element: Element, x: number, y: number, width: number, height: number) =>
  Object.assign(element, { getBoundingClientRect: () => ({ left: x, top: y, x, y, width, height, right: x + width, bottom: y + height }) as DOMRect });

afterEach(() => {
  document.body.innerHTML = "";
});

it("counts menus, dialogs and their backdrops, tooltips, the command menu and toasts that lie over the slot", () => {
  const slot = boxed(document.createElement("div"), 500, 40, 300, 500);
  document.body.append(slot);
  const box = { x: 500, y: 40, width: 300, height: 500 };
  expect(coveredAt(document, slot, box)).toBe(false);
  const kinds: [string, string][] = [
    ["data-slot", "menu-popup"],
    ["data-slot", "dialog-backdrop"],
    ["data-slot", "command-dialog-popup"],
    ["data-slot", "tooltip-positioner"],
    ["role", "listbox"],
  ];
  for (const [name, value] of kinds) {
    const over = boxed(document.createElement("div"), 600, 100, 50, 50);
    over.setAttribute(name, value);
    document.body.append(over);
    expect(coveredAt(document, slot, box)).toBe(true);
    over.remove();
  }
  const toasts = document.createElement("div");
  toasts.setAttribute("data-slot", "toast-viewport");
  toasts.append(boxed(document.createElement("div"), 700, 480, 90, 40));
  document.body.append(toasts);
  expect(coveredAt(document, slot, box)).toBe(true);
  toasts.remove();
  // Beside the slot, empty, or the slot's own content: not over it.
  const beside = boxed(document.createElement("div"), 100, 100, 50, 50);
  beside.setAttribute("role", "menu");
  const empty = boxed(document.createElement("div"), 600, 100, 0, 0);
  empty.setAttribute("role", "tooltip");
  document.body.append(beside, empty);
  expect(coveredAt(document, slot, box)).toBe(false);
});

it("tells the room of the guard's card as its own, where it is and nothing else", () => {
  const slot = boxed(document.createElement("div"), 100, 40, 600, 500);
  document.body.append(slot);
  const told: Record<string, unknown>[] = [];
  watchSlot(window, slot, "t-ada", true, (message) => told.push(message), "guard")();
  expect(told).toEqual([
    { guard: { threadId: "t-ada", rect: { x: 100, y: 40, width: 600, height: 500 }, visible: true, covered: false } },
    { guard: { threadId: "t-ada", rect: { x: 0, y: 0, width: 0, height: 0 }, visible: false, covered: false } },
  ]);
});

it("tells where the slot is once per change, and hidden at the stop", async () => {
  const slot = boxed(document.createElement("div"), 500, 40, 300, 500);
  document.body.append(slot);
  const told: Record<string, unknown>[] = [];
  const stop = watchSlot(window, slot, "t-ada", true, (message) => told.push(message));
  expect(told).toEqual([{ browser: { threadId: "t-ada", rect: { x: 500, y: 40, width: 300, height: 500 }, visible: true, covered: false } }]);
  await new Promise((done) => setTimeout(done, 150));
  expect(told).toHaveLength(1);
  boxed(slot, 480, 40, 320, 500);
  await new Promise((done) => setTimeout(done, 150));
  expect(told.at(-1)).toMatchObject({ browser: { rect: { x: 480, width: 320 } } });
  stop();
  expect(told.at(-1)).toEqual({ browser: { threadId: "t-ada", rect: { x: 0, y: 0, width: 0, height: 0 }, visible: false, covered: false } });
});
