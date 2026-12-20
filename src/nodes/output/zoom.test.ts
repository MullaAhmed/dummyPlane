import { describe, expect, it } from "vitest";
import { readOutputPayload } from "@/nodes/types";
import { clampZoom, OUTPUT_ZOOM, readZoom, stepZoom, wheelZoom, zoomPercent } from "./zoom";

describe("an output's zoom", () => {
  it("is held between half size and double, to a hundredth, and is 100 % for what is no number", () => {
    expect(OUTPUT_ZOOM).toEqual({ min: 0.5, max: 2, step: 0.1 });
    expect(clampZoom(1)).toBe(1);
    expect(clampZoom(0.1)).toBe(0.5);
    expect(clampZoom(7)).toBe(2);
    expect(clampZoom(1.2000000000000002)).toBe(1.2);
    expect(clampZoom(1.234)).toBe(1.23);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(clampZoom(Number.POSITIVE_INFINITY)).toBe(1);
    expect(zoomPercent(1.25)).toBe(125);
    expect(zoomPercent(0.57)).toBe(57);
  });

  it("steps a tenth with the buttons, along the grid of tenths from wherever a pinch left it", () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(1.1, 1)).toBe(1.2);
    expect(stepZoom(1.1, -1)).toBe(1);
    expect(stepZoom(1.07, 1)).toBe(1.1);
    expect(stepZoom(1.07, -1)).toBe(1);
    expect(stepZoom(0.93, 1)).toBe(1);
    expect(stepZoom(0.93, -1)).toBe(0.9);
    // Ten steps up and down again come back, with no drift.
    let zoom = 1;
    for (let i = 0; i < 10; i++) zoom = stepZoom(zoom, 1);
    expect(zoom).toBe(2);
    for (let i = 0; i < 10; i++) zoom = stepZoom(zoom, -1);
    expect(zoom).toBe(1);
  });

  it("stops at the limits", () => {
    expect(stepZoom(2, 1)).toBe(2);
    expect(stepZoom(1.95, 1)).toBe(2);
    expect(stepZoom(0.5, -1)).toBe(0.5);
    expect(stepZoom(0.54, -1)).toBe(0.5);
    let zoom = 1;
    for (let i = 0; i < 30; i++) zoom = stepZoom(zoom, -1);
    expect(zoom).toBe(0.5);
  });

  it("follows a wheel by its delta: a notch is a tenth, a pinch's pixel or two a hundredth or two, and wheel up is larger", () => {
    // A notch of a mouse wheel (deltaY 100, or 3 lines in Firefox) changes it by about a tenth.
    expect(wheelZoom(1, -100)).toBeCloseTo(1.1, 6);
    expect(wheelZoom(1, 100)).toBeCloseTo(0.9, 6);
    expect(wheelZoom(1, -3, 1)).toBeCloseTo(1.1, 6);
    // Two notches are what two presses of the button are: on the same tenths.
    expect(clampZoom(wheelZoom(wheelZoom(1, -100), -100))).toBe(stepZoom(stepZoom(1, 1), 1));
    // A pinch's events are small, and move it by that much, not by a step.
    expect(wheelZoom(1, -1)).toBeCloseTo(1.01, 6);
    expect(wheelZoom(1, -2)).toBeCloseTo(1.02, 6);
    // However large one event is, it changes it by a notch at most.
    expect(wheelZoom(1, -5000)).toBeCloseTo(wheelZoom(1, -100), 6);
    expect(wheelZoom(1, 5000, 2)).toBeCloseTo(wheelZoom(1, 100), 6);
    expect(wheelZoom(1, 0)).toBe(1);
    expect(wheelZoom(1, Number.NaN)).toBe(1);
  });

  it("lets many tiny events add up: the exact value is not rounded between them", () => {
    let exact = 1;
    for (let i = 0; i < 40; i++) exact = wheelZoom(exact, -0.5);
    // 40 events of half a pixel are 20 px of delta: two tenths.
    expect(exact).toBeCloseTo(1.2, 6);
    expect(clampZoom(exact)).toBe(1.2);
  });

  it("is held at the limits by the wheel", () => {
    let zoom = 1;
    for (let i = 0; i < 100; i++) zoom = wheelZoom(zoom, -100);
    expect(zoom).toBe(2);
    for (let i = 0; i < 200; i++) zoom = wheelZoom(zoom, 100);
    expect(zoom).toBe(0.5);
  });
});

describe("a stored zoom", () => {
  it("is read as a number between the limits, and is nothing at 100 %", () => {
    expect(readZoom(1.5)).toBe(1.5);
    expect(readZoom(1)).toBeUndefined();
    expect(readZoom(1.0000001)).toBeUndefined();
    expect(readZoom(9)).toBe(2);
    expect(readZoom(0.01)).toBe(0.5);
    expect(readZoom("1.5")).toBeUndefined();
    expect(readZoom(null)).toBeUndefined();
    expect(readZoom(Number.NaN)).toBeUndefined();
    expect(readZoom(undefined)).toBeUndefined();
  });

  it("comes back with the output when its payload is read, as the user set it", () => {
    const stored = JSON.parse(JSON.stringify({ title: "T", source: "a", ui: "x", updatedAt: 5, zoom: 1.3 }));
    expect(readOutputPayload(stored)).toMatchObject({ zoom: 1.3 });
    // A zoom the file could not have written is held to the limits; 100 % and junk leave no key.
    expect(readOutputPayload({ ...stored, zoom: 40 })).toMatchObject({ zoom: 2 });
    expect(readOutputPayload({ ...stored, zoom: 1 })).not.toHaveProperty("zoom");
    expect(readOutputPayload({ ...stored, zoom: "big" })).not.toHaveProperty("zoom");
    // An output from before has none.
    expect(readOutputPayload({ title: "T", source: "a", ui: "x", updatedAt: 5 })).not.toHaveProperty("zoom");
  });
});
