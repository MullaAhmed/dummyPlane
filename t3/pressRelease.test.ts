// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { holdPress } from "./pressRelease";

let handle: HTMLButtonElement;
let held: Set<number>;
let told: Record<string, unknown>[];
let ups: { x: number; y: number; id: number }[];

const pointer = (type: string, init: PointerEventInit & { target?: Element } = {}) =>
  (init.target ?? handle).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1, pointerId: 1, ...init }));

beforeEach(() => {
  handle = document.createElement("button");
  document.body.append(handle);
  held = new Set();
  handle.setPointerCapture = (id) => void held.add(id);
  handle.hasPointerCapture = (id) => held.has(id);
  handle.releasePointerCapture = (id) => void held.delete(id);
  told = [];
  ups = [];
  // What the page's own code does with the handle: capture on the press, listen for the release.
  handle.addEventListener("pointerdown", (event) => handle.setPointerCapture(event.pointerId));
  handle.addEventListener("pointerup", (event) => {
    ups.push({ x: event.clientX, y: event.clientY, id: event.pointerId });
    handle.releasePointerCapture(event.pointerId);
  });
});
afterEach(() => handle.remove());

it("tells the app a press began in the page, and that it ended when the release came to the page", () => {
  holdPress(window, (message) => told.push(message));
  pointer("pointerdown", { clientX: 5 });
  expect(told).toEqual([{ pressed: true }]);
  pointer("pointerup", { clientX: 9 });
  expect(told).toEqual([{ pressed: true }, { pressed: false }]);
  expect(ups).toHaveLength(1);
});

it("ends a press the app saw released over itself, at the place the app says, on the element that holds the pointer", () => {
  const press = holdPress(window, (message) => told.push(message));
  pointer("pointerdown", { clientX: 5 });
  press.release(-30, 12);
  expect(ups).toEqual([{ x: -30, y: 12, id: 1 }]);
  expect(held.size).toBe(0);
  expect(told.at(-1)).toEqual({ pressed: false });
  // Said twice, it is not done twice.
  press.release(-30, 12);
  expect(ups).toHaveLength(1);
});

it("ends nothing when no press is on, or when the page let the pointer go itself", () => {
  const press = holdPress(window, (message) => told.push(message));
  press.release(1, 1);
  expect(ups).toHaveLength(0);
  pointer("pointerdown");
  held.clear();
  press.release(1, 1);
  expect(ups).toHaveLength(0);
});

it("ends a press the pointer came back from with no button down, as it does after a release outside the window", () => {
  holdPress(window, (message) => told.push(message));
  pointer("pointerdown", { clientX: 5 });
  // Still down: a move is only a move.
  pointer("pointermove", { clientX: 8, buttons: 1 });
  expect(ups).toHaveLength(0);
  pointer("pointermove", { clientX: 700, buttons: 0 });
  expect(ups).toEqual([{ x: 700, y: 0, id: 1 }]);
});

it("takes no other button for a press", () => {
  holdPress(window, (message) => told.push(message));
  pointer("pointerdown", { button: 2 });
  expect(told).toEqual([]);
  vi.restoreAllMocks();
});
