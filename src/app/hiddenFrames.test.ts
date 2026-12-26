import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HIDDEN_FRAME_MS, keepFramesWhileHidden } from "./hiddenFrames";

let seen: "visible" | "hidden";
let changed: () => void;
let frames: Map<number, FrameRequestCallback>;
let win: Parameters<typeof keepFramesWhileHidden>[0] & object;
let off: () => void;

/** The browser draws one: none while the page is hidden. */
const draw = () => {
  if (seen === "hidden") return;
  const now = [...frames];
  frames.clear();
  for (const [, run] of now) run(1);
};
const turn = (to: typeof seen) => ((seen = to), changed());

beforeEach(() => {
  vi.useFakeTimers();
  seen = "visible";
  frames = new Map();
  let n = 0;
  const document = {
    get visibilityState() {
      return seen;
    },
    addEventListener: (_: string, run: () => void) => (changed = run),
    removeEventListener: () => (changed = () => undefined),
  };
  win = {
    document: document as unknown as Document,
    requestAnimationFrame: (run) => (frames.set(++n, run), n),
    cancelAnimationFrame: (id) => void frames.delete(id),
  };
  off = keepFramesWhileHidden(win);
});
afterEach(() => {
  off();
  vi.useRealTimers();
});

it("leaves the frames of a page that is seen to the browser", () => {
  const run = vi.fn();
  win.requestAnimationFrame(run);
  vi.advanceTimersByTime(1000);
  expect(run).not.toHaveBeenCalled();
  draw();
  draw();
  expect(run).toHaveBeenCalledOnce();
});

it("runs them by a timer while it is hidden, one that asks for the next each time too", () => {
  turn("hidden");
  let n = 0;
  const loop = () => void (++n, win.requestAnimationFrame(loop));
  win.requestAnimationFrame(loop);
  vi.advanceTimersByTime(HIDDEN_FRAME_MS * 5);
  expect(n).toBe(5);
});

it("takes one asked for just before along, and back, each run once", () => {
  const [before, during] = [vi.fn(), vi.fn()];
  win.requestAnimationFrame(before);
  turn("hidden");
  draw();
  vi.advanceTimersByTime(HIDDEN_FRAME_MS);
  expect(before).toHaveBeenCalledOnce();
  win.requestAnimationFrame(during);
  turn("visible");
  draw();
  vi.advanceTimersByTime(1000);
  expect(during).toHaveBeenCalledOnce();
  expect(before).toHaveBeenCalledOnce();
});

it("cancels by the number it gave, seen or hidden", () => {
  const run = vi.fn();
  const shown = win.requestAnimationFrame(run);
  turn("hidden");
  win.cancelAnimationFrame(shown);
  win.cancelAnimationFrame(win.requestAnimationFrame(run));
  win.cancelAnimationFrame(999);
  vi.advanceTimersByTime(1000);
  turn("visible");
  draw();
  expect(run).not.toHaveBeenCalled();
});
