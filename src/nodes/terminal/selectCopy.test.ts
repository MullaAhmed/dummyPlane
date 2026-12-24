// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { copyTerminalSelection } from "./selectCopy";

// The user's clipboard is theirs: `write` stands in for it.
let written: string[];
let selection: string;
let tell: (() => void) | undefined;
let stop: () => void;
const screen = () => document.getElementById("screen")!;
const term = {
  hasSelection: () => selection !== "",
  getSelection: () => selection,
  onSelectionChange: (listener: () => void) => ((tell = listener), { dispose: () => (tell = undefined) }),
};
const pointer = (type: string, target: EventTarget) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse", clientX: 10, clientY: 10 }));

beforeEach(() => {
  vi.useFakeTimers();
  written = [];
  selection = "";
  document.body.innerHTML = '<div id="screen"></div><div id="elsewhere"></div>';
  stop = copyTerminalSelection(term, screen(), { enabled: () => true, write: async (text) => void written.push(text), word: () => "Copied", trusted: () => true });
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

it("copies what the mouse selected in the terminal once let go, even let go outside it", async () => {
  pointer("pointerdown", screen());
  selection = "npm test\n  12 passed";
  tell?.();
  pointer("pointerup", document.getElementById("elsewhere")!);
  await vi.advanceTimersByTimeAsync(20);
  expect(written).toEqual(["npm test\n  12 passed"]);
  expect(document.querySelector("[data-copied]")?.textContent).toBe("Copied");
});

it("copies nothing for a click that selects nothing, a blank selection, or one made with no press", async () => {
  pointer("pointerdown", screen());
  pointer("pointerup", screen());
  await vi.advanceTimersByTimeAsync(20);
  selection = "   ";
  pointer("pointerdown", screen());
  tell?.();
  pointer("pointerup", screen());
  await vi.advanceTimersByTimeAsync(20);
  selection = "made by the program";
  tell?.();
  await vi.advanceTimersByTimeAsync(20);
  expect(written).toEqual([]);
});

it("stops listening once its terminal goes", () => {
  stop();
  expect(tell).toBeUndefined();
});
