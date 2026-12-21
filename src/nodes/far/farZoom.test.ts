import { expect, it } from "vitest";
import { canvasStore } from "@/canvas/canvasStore";
import { farAt } from "./farAt";
import { farStore } from "./farZoom";

const zoom = (value: number) => canvasStore.setState((s) => ({ view: { ...s.view, zoom: value } }));

it("turns to cards below 45 % and back only above 48 %, so a zoom resting on the edge does not flicker", () => {
  expect(farAt(0.45, false).far).toBe(false);
  expect(farAt(0.44, false).far).toBe(true);
  expect(farAt(0.47, true).far).toBe(true);
  expect(farAt(0.48, true).far).toBe(true);
  expect(farAt(0.49, true).far).toBe(false);
  expect(farAt(0.47, false).far).toBe(false);
});

it("lays a card out in steps of 0.02, never above the canvas's zoom, so its words are never smaller than written", () => {
  expect(farAt(0.35, false).step).toBe(0.34);
  expect(farAt(0.3, false).step).toBe(0.3);
  expect(farAt(0.18, false).step).toBe(0.18);
  expect(farAt(1, false).step).toBe(1);
  expect(farAt(0.01, false).step).toBe(0.02);
});

it("follows the canvas's zoom, and says nothing while a step stands", () => {
  let told = 0;
  const stop = farStore.subscribe(() => (told += 1));
  zoom(0.3);
  expect(farStore.getState()).toEqual({ far: true, step: 0.3 });
  zoom(0.305);
  zoom(0.31);
  expect(told).toBe(1);
  zoom(1);
  expect(farStore.getState()).toEqual({ far: false, step: 1 });
  expect(told).toBe(2);
  stop();
});
