// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { installPageZoomGuard, isPageZoomKey } from "./pageZoom";

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.innerHTML = "";
});

// happy-dom's WheelEvent is no MouseEvent: it drops ctrlKey and metaKey from its init.
function wheel(target: EventTarget, mods: { ctrlKey?: boolean; metaKey?: boolean } = {}) {
  const event = new WheelEvent("wheel", { deltaY: -4, bubbles: true, cancelable: true });
  Object.defineProperty(event, "ctrlKey", { value: mods.ctrlKey ?? false });
  Object.defineProperty(event, "metaKey", { value: mods.metaKey ?? false });
  target.dispatchEvent(event);
  return event;
}

function key(target: EventTarget, keyCode: number, mods: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean } = {}) {
  const event = new KeyboardEvent("keydown", { ...mods, bubbles: true, cancelable: true });
  Object.defineProperty(event, "keyCode", { value: keyCode });
  target.dispatchEvent(event);
  return event;
}

describe("isPageZoomKey", () => {
  const base = { ctrlKey: true, metaKey: false, altKey: false };
  it("knows Chromium's zoom keys, on the main row and the keypad", () => {
    for (const keyCode of [187, 107, 189, 109, 48, 96]) expect(isPageZoomKey({ ...base, keyCode })).toBe(true);
    expect(isPageZoomKey({ ...base, ctrlKey: false, metaKey: true, keyCode: 187 })).toBe(true);
  });
  it("leaves other keys, a zoom key without ctrl and AltGr (ctrl+alt) typing a character", () => {
    expect(isPageZoomKey({ ...base, keyCode: 80 })).toBe(false); // Ctrl+P
    expect(isPageZoomKey({ ...base, ctrlKey: false, keyCode: 189 })).toBe(false);
    expect(isPageZoomKey({ ...base, altKey: true, keyCode: 48 })).toBe(false);
  });
});

describe("installPageZoomGuard", () => {
  it("prevents a ctrl or meta wheel (a touchpad pinch) that nobody took, and only those", () => {
    stop = installPageZoomGuard(window);
    expect(wheel(document.body, { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(wheel(document.body, { metaKey: true }).defaultPrevented).toBe(true);
    expect(wheel(document.body).defaultPrevented).toBe(false);
  });

  it("acts on the wheel last: the listeners on its way still see it unprevented", () => {
    document.body.innerHTML = '<div id="container"><canvas></canvas></div>';
    const container = document.getElementById("container")!;
    const seen: boolean[] = [];
    // As terminalWheel and xterm do: they step aside for a wheel already prevented.
    container.addEventListener("wheel", (event) => seen.push(event.defaultPrevented), { capture: true });
    container.addEventListener("wheel", (event) => seen.push(event.defaultPrevented));
    stop = installPageZoomGuard(window);
    const event = wheel(document.querySelector("canvas")!, { ctrlKey: true });
    expect(seen).toEqual([false, false]);
    expect(event.defaultPrevented).toBe(true);
  });

  it("prevents the zoom keys first, even where a field stops them, and lets them reach their listeners", () => {
    document.body.innerHTML = "<input />";
    const input = document.querySelector("input")!;
    const heard: number[] = [];
    input.addEventListener("keydown", (event) => {
      heard.push(event.keyCode);
      event.stopPropagation();
    });
    stop = installPageZoomGuard(window);
    expect(key(input, 189, { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(key(input, 187, { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    expect(heard).toEqual([189, 187]);
    expect(key(input, 80, { ctrlKey: true }).defaultPrevented).toBe(false);
  });

  it("stops when asked", () => {
    installPageZoomGuard(window)();
    expect(wheel(document.body, { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(key(document.body, 48, { ctrlKey: true }).defaultPrevented).toBe(false);
  });
});
