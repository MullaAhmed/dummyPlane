import { describe, expect, it } from "vitest";
import { keyInput, mouseInput, pagePoint, wheelInput, type KeyLike, type PointerLike } from "./input";

/** A 1280x800 page shown half size, 100 and 50 from the screen's corner, as a canvas zoomed out would. */
const box = { left: 100, top: 50, width: 640, height: 400 };
const page = { width: 1280, height: 800 };
const still = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
const pointer = (more: Partial<PointerLike> = {}): PointerLike => ({ clientX: 420, clientY: 250, button: 0, buttons: 1, detail: 1, ...still, ...more });
const key = (more: Partial<KeyLike> = {}): KeyLike => ({ key: "a", code: "KeyA", keyCode: 65, isComposing: false, ...still, ...more });

describe("the hand on a page's picture", () => {
  it("points at the page's own pixel, however the picture is scaled, and nowhere outside it", () => {
    expect(pagePoint({ x: 420, y: 250 }, box, page)).toEqual({ x: 640, y: 400 });
    expect(pagePoint({ x: 99, y: 250 }, box, page)).toBeNull();
    expect(pagePoint({ x: 420, y: 451 }, box, page)).toBeNull();
    expect(pagePoint({ x: 1, y: 1 }, { ...box, width: 0 }, page)).toBeNull();
  });

  it("presses the buttons as the person does, with the keys held", () => {
    expect(mouseInput("down", pointer({ button: 2, buttons: 2, shiftKey: true }), box, page)).toEqual({ type: "mouse", action: "down", x: 640, y: 400, button: "right", buttons: 2, clickCount: 1, modifiers: 8 });
    expect(mouseInput("move", pointer({ buttons: 0, detail: 0 }), box, page)).toMatchObject({ button: "none", clickCount: 0 });
    expect(mouseInput("down", pointer({ clientX: 0 }), box, page)).toBeNull();
  });

  it("lets go of a button held even when the pointer has left the picture", () => {
    expect(mouseInput("up", pointer({ clientX: 0, clientY: 0, buttons: 0 }), box, page)).toMatchObject({ action: "up", x: 0, y: 0, button: "left" });
  });

  it("scrolls by pixels, whether the wheel counts in pixels, lines or pages", () => {
    const wheel = (deltaMode: number) => wheelInput({ clientX: 420, clientY: 250, deltaX: 0, deltaY: 3, deltaMode, ...still }, box, page);
    expect(wheel(0)).toMatchObject({ type: "wheel", x: 640, y: 400, deltaY: 3 });
    expect(wheel(1)).toMatchObject({ deltaY: 48 });
    expect(wheel(2)).toMatchObject({ deltaY: 2400 });
  });

  it("types letters as text, and sends shortcuts and other keys without any", () => {
    expect(keyInput("down", key())).toEqual({ type: "key", action: "down", key: "a", code: "KeyA", keyCode: 65, text: "a", modifiers: 0 });
    expect(keyInput("up", key())).not.toHaveProperty("text");
    expect(keyInput("down", key({ ctrlKey: true }))).not.toHaveProperty("text");
    expect(keyInput("down", key({ key: "Enter", code: "Enter", keyCode: 13 }))).toMatchObject({ keyCode: 13 });
    expect(keyInput("down", key({ key: "Enter", code: "Enter", keyCode: 13 }))).not.toHaveProperty("text");
  });

  it("types what AltGr makes, and leaves a half-composed character to the input method", () => {
    expect(keyInput("down", key({ key: "@", ctrlKey: true, altKey: true }))).toMatchObject({ text: "@", modifiers: 0 });
    expect(keyInput("down", key({ key: "Process", isComposing: true }))).toBeNull();
  });
});
