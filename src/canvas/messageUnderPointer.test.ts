// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installMessageUnderPointer } from "./messageUnderPointer";

const box = (element: Element, x: number, y: number, width: number, height: number) => (element.getBoundingClientRect = () => new DOMRect(x, y, width, height));
const at = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const marked = () => [...document.querySelectorAll("[data-under-pointer]")].map((each) => each.id);
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = `<div class="excalidraw"><canvas></canvas>
    <div data-node-id="a"><div data-chat id="card"><div role="log" id="log"><div data-said id="m1"></div><div data-said id="m2"></div></div></div></div>
    <button id="panel"></button></div>`;
  box(at("#card"), 0, 0, 400, 400);
  box(at("#log"), 0, 40, 400, 300);
  // Scrolled: the first message is half above the list.
  box(at("#m1"), 0, 0, 400, 80);
  box(at("#m2"), 0, 100, 400, 60);
  stop = installMessageUnderPointer();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  document.body.replaceChildren();
});
const move = (x: number, y: number, on = "canvas", buttons = 0) => {
  at(on).dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: x, clientY: y, buttons }));
  vi.advanceTimersByTime(100);
};

it("marks the message of a resting card the pointer rests on, one at a time", () => {
  move(20, 120);
  expect(marked()).toEqual(["m2"]);
  move(20, 60);
  expect(marked()).toEqual(["m1"]);
  move(20, 250);
  expect(marked()).toEqual([]);
});

it("marks none outside the conversation in sight, under a panel, or during a drag", () => {
  move(20, 20);
  move(500, 120);
  move(20, 120, "#panel");
  move(20, 120, "canvas", 1);
  expect(marked()).toEqual([]);
});

it("measures nothing while the pointer only crosses, and lets go as the wheel turns", () => {
  const read = vi.spyOn(at("#card"), "getBoundingClientRect");
  at("canvas").dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 20, clientY: 120 }));
  expect(read).not.toHaveBeenCalled();
  vi.advanceTimersByTime(100);
  expect(marked()).toEqual(["m2"]);
  at("canvas").dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
  expect(marked()).toEqual([]);
});

it("marks nothing under a card seen from afar, under a node drawn over it, or once it stopped", () => {
  const far = document.createElement("div");
  far.setAttribute("data-far-card", "a");
  at('[data-node-id="a"]').append(far);
  move(20, 120);
  expect(marked()).toEqual([]);
  far.remove();
  at("#panel").insertAdjacentHTML("beforebegin", '<div data-node-id="b"><div id="over"></div></div>');
  box(at("#over"), 0, 90, 100, 100);
  move(20, 120);
  expect(marked()).toEqual([]);
  move(200, 120);
  expect(marked()).toEqual(["m2"]);
  stop();
  expect(marked()).toEqual([]);
  move(200, 120);
  expect(marked()).toEqual([]);
});
