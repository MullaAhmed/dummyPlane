// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { installWindowSeen, repeatWhileSeen, windowSeenStore } from "./windowSeen";

beforeEach(() => {
  vi.useFakeTimers();
  windowSeenStore.setState({ seen: true });
});
afterEach(() => {
  vi.useRealTimers();
  clearMocks();
});

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

it("runs at once, then again after each run, never two at a time", async () => {
  let done: () => void = () => undefined;
  const work = vi.fn(() => new Promise<void>((resolve) => (done = resolve)));
  const stop = repeatWhileSeen(work, 5000);
  expect(work).toHaveBeenCalledTimes(1);
  // Still running past its period: not doubled.
  await pass(12_000);
  expect(work).toHaveBeenCalledTimes(1);
  done();
  await pass(4999);
  expect(work).toHaveBeenCalledTimes(1);
  await pass(1);
  expect(work).toHaveBeenCalledTimes(2);
  stop();
  done();
  await pass(20_000);
  expect(work).toHaveBeenCalledTimes(2);
});

it("rests while nobody sees the window: no run in ten minutes, and one at once when it is back", async () => {
  const work = vi.fn();
  const stop = repeatWhileSeen(work, 5000);
  await pass(5000);
  expect(work).toHaveBeenCalledTimes(2);
  windowSeenStore.setState({ seen: false });
  await pass(600_000);
  expect(work).toHaveBeenCalledTimes(2);
  windowSeenStore.setState({ seen: true });
  await pass(0);
  expect(work).toHaveBeenCalledTimes(3);
  // Back before the next is due: it keeps its time.
  windowSeenStore.setState({ seen: false });
  windowSeenStore.setState({ seen: true });
  await pass(0);
  expect(work).toHaveBeenCalledTimes(3);
  await pass(5000);
  expect(work).toHaveBeenCalledTimes(4);
  stop();
});

it("a clock already right when it is made does not run at once", async () => {
  const work = vi.fn();
  const stop = repeatWhileSeen(work, 5000, { first: "later" });
  await pass(4999);
  expect(work).not.toHaveBeenCalled();
  await pass(1);
  expect(work).toHaveBeenCalledTimes(1);
  stop();
});

it("a run that fails does not end the others", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const work = vi.fn(() => Promise.reject(new Error("no answer")));
  const stop = repeatWhileSeen(work, 1000);
  await pass(3000);
  expect(work).toHaveBeenCalledTimes(4);
  stop();
});

it("a minimized window is one resized to nothing; restored or focused, it is seen again", async () => {
  mockWindows("main");
  mockIPC(() => undefined, { shouldMockEvents: true });
  await installWindowSeen();
  const seen = () => windowSeenStore.getState().seen;
  await emit("tauri://resize", { width: 0, height: 0 });
  expect(seen()).toBe(false);
  await emit("tauri://resize", { width: 1600, height: 900 });
  expect(seen()).toBe(true);
  await emit("tauri://resize", { width: 0, height: 0 });
  window.dispatchEvent(new Event("focus"));
  expect(seen()).toBe(true);
});
