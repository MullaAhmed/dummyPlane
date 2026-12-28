import { act } from "react";

/** A click as the browser sends it: `detail` counts the clicks of a double click, and nothing is pressed on a disabled button. */
export function clickAt(target: HTMLElement, detail = 1) {
  return act(async () => {
    target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
    target.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, button: 0 }));
    if (!(target as HTMLButtonElement).disabled) target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail }));
  });
}

/** Enter down on a button, which presses it at once, each repeat too; let go only by `enterUp`. */
export function enterOn(target: HTMLElement, repeat = false) {
  return act(async () => {
    const down = target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat, bubbles: true, cancelable: true }));
    if (down && !(target as HTMLButtonElement).disabled) target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }));
  });
}
export const enterUp = () =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
    await new Promise((done) => setTimeout(done));
  });

export const wait = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
