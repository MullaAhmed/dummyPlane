// @vitest-environment happy-dom
import { beforeEach, expect, it } from "vitest";
import { clampSplit, readSplits, sizeForKey, splitStore, setSplit, SPLIT_STORAGE_KEY } from "./split";

const bounds = { min: 100, max: 400 };

beforeEach(() => {
  localStorage.clear();
  splitStore.setState({ sizes: {}, dragging: null });
});

it("keeps a size inside its bounds, and the bounds well-ordered when the room is smaller than the least", () => {
  expect(clampSplit(50, bounds)).toBe(100);
  expect(clampSplit(250.4, bounds)).toBe(250);
  expect(clampSplit(900, bounds)).toBe(400);
  // A window so small that the most is under the least: the least wins, never a negative or inverted size.
  expect(clampSplit(300, { min: 100, max: 60 })).toBe(100);
  expect(clampSplit(Number.NaN, bounds)).toBe(100);
});

it("turns an arrow into a size by the side the handle stands on", () => {
  // A column with its handle on its right edge: the right arrow widens it.
  expect(sizeForKey("ArrowRight", 200, bounds, "x", 1, false)).toBe(216);
  expect(sizeForKey("ArrowLeft", 200, bounds, "x", 1, false)).toBe(184);
  // A pane with its handle on its left edge: the left arrow widens it.
  expect(sizeForKey("ArrowLeft", 200, bounds, "x", -1, false)).toBe(216);
  // A dock with its handle on its top edge: up makes it taller, down shorter.
  expect(sizeForKey("ArrowUp", 200, bounds, "y", -1, false)).toBe(216);
  expect(sizeForKey("ArrowDown", 200, bounds, "y", -1, false)).toBe(184);
  // Shift takes a bigger step, the ends are the bounds, and the limits hold.
  expect(sizeForKey("ArrowRight", 200, bounds, "x", 1, true)).toBe(264);
  expect(sizeForKey("Home", 200, bounds, "x", 1, false)).toBe(100);
  expect(sizeForKey("End", 200, bounds, "x", 1, false)).toBe(400);
  expect(sizeForKey("ArrowRight", 395, bounds, "x", 1, false)).toBe(400);
  // An arrow across the other axis, or any other key, is not a resize.
  expect(sizeForKey("ArrowUp", 200, bounds, "x", 1, false)).toBeNull();
  expect(sizeForKey("a", 200, bounds, "x", 1, false)).toBeNull();
});

it("keeps a chosen size for the next start, and forgets it when reset", () => {
  setSplit("list", 300);
  expect(JSON.parse(localStorage.getItem(SPLIT_STORAGE_KEY)!)).toEqual({ list: 300 });
  // A restart: a fresh read of the same storage.
  expect(readSplits()).toEqual({ list: 300 });
  setSplit("list", null);
  expect(readSplits()).toEqual({});
  expect(splitStore.getState().sizes).toEqual({});
});

it("reads nothing wrong from a damaged store", () => {
  localStorage.setItem(SPLIT_STORAGE_KEY, "{not json");
  expect(readSplits()).toEqual({});
  localStorage.setItem(SPLIT_STORAGE_KEY, JSON.stringify({ a: 120, b: "wide", c: -4, d: null }));
  expect(readSplits()).toEqual({ a: 120 });
});
