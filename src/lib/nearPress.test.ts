// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { placeBeside, placeDialog, PRESS_LASTS, recentPress, WINDOW_WIDTH } from "./nearPress";

const view = { width: 1000, height: 700 };
const size = { width: 300, height: 200 };
const button = (left: number, top: number) => ({ left, top, right: left + 60, bottom: top + 24 });

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

it("stands on the button's right, else its left, its top on the button's, kept in the window under the title bar", () => {
  expect(placeBeside(button(100, 300), size, view)).toEqual({ left: 168, top: 300 });
  expect(placeBeside(button(800, 300), size, view)).toEqual({ left: 492, top: 300 });
  // At the foot and in the title bar, the box keeps inside.
  expect(placeBeside(button(100, 660), size, view).top).toBe(488);
  expect(placeBeside(button(100, 10), size, view).top).toBe(52);
});

it("goes under the button, else over it, when neither side has room", () => {
  const wide = { width: 900, height: 200 };
  expect(placeBeside(button(400, 100), wide, view)).toEqual({ left: 88, top: 132 });
  expect(placeBeside(button(400, 600), wide, view)).toEqual({ left: 88, top: 392 });
});

describe("where a dialog stands", () => {
  const screen = { width: 1700, height: 900 };

  it("puts a small one beside its button, as before", () => {
    expect(placeDialog(button(100, 300), size, screen)).toEqual(placeBeside(button(100, 300), size, screen));
    expect(placeDialog(button(100, 300), { width: WINDOW_WIDTH - 1, height: 400 }, screen)).toEqual({ left: 168, top: 300 });
  });

  it("puts a window in the middle, though it has room beside its button", () => {
    expect(placeDialog(button(938, 570), { width: WINDOW_WIDTH, height: 600 }, screen)).toBeNull();
    expect(placeDialog(button(938, 570), { width: 896, height: 704 }, screen)).toBeNull();
  });

  it("puts a small one in the middle rather than over its button, when no side has room", () => {
    // Too wide for either side, too tall for above or below.
    expect(placeDialog(button(470, 340), { width: 576, height: 500 }, view)).toBeNull();
    // Room under it: it goes there.
    expect(placeDialog(button(470, 100), { width: 576, height: 500 }, view)).toEqual({ left: 412, top: 132 });
  });
});

it("remembers a button pressed by pointer or by Enter, for a moment; anything else pressed or typed forgets it", () => {
  vi.useFakeTimers();
  const pressed = document.createElement("button");
  const icon = document.createElement("span");
  const page = document.createElement("div");
  pressed.append(icon);
  document.body.append(pressed, page);
  // A press on a button's icon is the button's.
  icon.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 5, clientY: 6 }));
  expect(recentPress()?.point).toEqual({ x: 5, y: 6 });
  vi.advanceTimersByTime(PRESS_LASTS + 1);
  expect(recentPress()).toBeNull();
  pressed.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(recentPress()?.point).toBeNull();
  // A shortcut.
  page.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
  expect(recentPress()).toBeNull();
  pressed.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  page.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  expect(recentPress()).toBeNull();
});
