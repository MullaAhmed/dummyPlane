import { describe, expect, it } from "vitest";
import { customViewport, DEVICES, deviceViewport, frameCap } from "./devices";

const page = { width: 1280, height: 800 };

describe("showing a page as a phone or tablet would", () => {
  it("has the sizes of common phones and tablets, turned on their side when asked", () => {
    expect(deviceViewport("iphone-12-pro")).toEqual({ _tag: "preset", presetId: "iphone-12-pro", width: 390, height: 844 });
    expect(deviceViewport("iphone-12-pro", true)).toMatchObject({ width: 844, height: 390 });
    expect(deviceViewport("a-toaster")).toBeNull();
    expect(DEVICES.filter((device) => device.kind === "phone").length).toBeGreaterThan(5);
  });

  it("takes a size of one's own within what the engine takes", () => {
    expect(customViewport(1024.4, 767.6)).toEqual({ _tag: "freeform", width: 1024, height: 768 });
    expect(customViewport(10, 9000)).toEqual({ _tag: "freeform", width: 240, height: 3840 });
    const big = customViewport(3840, 3840);
    expect(big._tag === "freeform" && big.width * big.height <= 3840 * 2160).toBe(true);
  });
});

describe("the size of picture asked for", () => {
  it("is small for a node zoomed far out, and sharp for one zoomed in, up to twice the page", () => {
    expect(frameCap({ width: 640, height: 400 }, 0.25, 1, page)).toEqual({ width: 192, height: 128 });
    expect(frameCap({ width: 640, height: 400 }, 1, 2, page)).toEqual({ width: 1280, height: 832 });
    expect(frameCap({ width: 640, height: 400 }, 8, 2, page)).toEqual({ width: 2560, height: 1600 });
  });

  it("does not change with every step of a zoom", () => {
    const at = (zoom: number) => frameCap({ width: 640, height: 400 }, zoom, 1, page);
    expect(at(1.01)).toEqual(at(1.04));
  });
});
