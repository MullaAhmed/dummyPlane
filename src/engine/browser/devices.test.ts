import { describe, expect, it } from "vitest";
import { customViewport, DEVICE_KINDS, DEVICES, deviceOf, deviceViewport, frameCap } from "./devices";

const page = { width: 1280, height: 800 };

describe("showing a page as a phone or tablet would", () => {
  it("has the sizes of common phones and tablets, turned on their side when asked", () => {
    expect(deviceViewport("iphone-12-pro")).toEqual({ _tag: "preset", presetId: "iphone-12-pro", width: 390, height: 844 });
    expect(deviceViewport("iphone-12-pro", true)).toMatchObject({ width: 844, height: 390 });
    expect(deviceViewport("a-toaster")).toBeNull();
    expect(DEVICES.filter((device) => device.kind === "phone").length).toBeGreaterThanOrEqual(3);
  });

  it("lists laptops and desktops first, and sends them as a size of one's own: the engine refuses a preset name it does not know", () => {
    expect(DEVICE_KINDS).toEqual(["laptop", "desktop", "tablet", "phone"]);
    expect(DEVICES.filter((device) => device.kind === "laptop").map((device) => `${device.width}x${device.height}`)).toEqual(
      expect.arrayContaining(["1280x800", "1366x768", "1440x900", "1536x864", "1470x956", "1512x982", "1728x1117"]),
    );
    expect(deviceViewport("macbook-air-13")).toEqual({ _tag: "freeform", width: 1470, height: 956 });
    expect(deviceViewport("desktop-1920x1080")).toEqual({ _tag: "freeform", width: 1920, height: 1080 });
    for (const device of DEVICES) expect(deviceViewport(device.id)?._tag).toBe(device.kind === "phone" || device.kind === "tablet" ? "preset" : "freeform");
  });

  it("keeps the list short, each size once", () => {
    expect(DEVICES.length).toBeLessThanOrEqual(16);
    expect(new Set(DEVICES.map((device) => device.id)).size).toBe(DEVICES.length);
    expect(new Set(DEVICES.map((device) => `${device.width}x${device.height}`)).size).toBe(DEVICES.length);
  });

  it("knows a tab's size back: a laptop by its figures, a phone by its name, anything else as one's own", () => {
    expect(deviceOf({ _tag: "freeform", width: 1470, height: 956 })?.label).toBe("MacBook Air 13″");
    expect(deviceOf({ _tag: "preset", presetId: "pixel-7", width: 412, height: 915 })?.id).toBe("pixel-7");
    expect(deviceOf({ _tag: "freeform", width: 1000, height: 700 })).toBeUndefined();
    expect(deviceOf({ _tag: "freeform", width: 412, height: 915 })).toBeUndefined();
    expect(deviceOf({ _tag: "preset", presetId: "nest-hub", width: 1024, height: 600 })).toBeUndefined();
    expect(deviceOf({ _tag: "fill" })).toBeUndefined();
  });

  it("takes a size of one's own within what the engine takes", () => {
    expect(customViewport(1024.4, 767.6)).toEqual({ _tag: "freeform", width: 1024, height: 768 });
    expect(customViewport(10, 9000)).toEqual({ _tag: "freeform", width: 240, height: 3840 });
    const big = customViewport(3840, 3840);
    expect(big._tag === "freeform" && big.width * big.height <= 3840 * 2160).toBe(true);
  });
});

describe("the size of picture asked for", () => {
  it("is twice what is drawn for a node zoomed far out, and the whole rendered page twice once it is drawn near its size", () => {
    expect(frameCap({ width: 640, height: 400 }, 0.25, 1, page)).toEqual({ width: 320, height: 256 });
    expect(frameCap({ width: 640, height: 400 }, 1, 2, page)).toEqual({ width: 5120, height: 3200 });
    expect(frameCap({ width: 640, height: 400 }, 8, 2, page)).toEqual({ width: 5120, height: 3200 });
  });

  it("keeps a moving page sharp beside a chat: the engine halves the picture while the page moves", () => {
    // The pane of the report: 739 x 738 CSS px, the page filling it, rendered by the engine at 1478 x 1476.
    const pane = { width: 739, height: 738 };
    for (const ratio of [1, 1.25, 1.5, 2]) {
      const cap = frameCap(pane, 1, ratio, pane);
      expect(cap).toEqual({ width: 2956, height: 2952 });
      // Half of it, what comes while the page moves, is still all the engine renders: no frame is shrunk.
      expect(cap.width / 2).toBeGreaterThanOrEqual(pane.width * 2);
    }
  });

  it("does not change with every step of a zoom", () => {
    const at = (zoom: number) => frameCap({ width: 640, height: 400 }, zoom, 1, page);
    expect(at(0.31)).toEqual(at(0.32));
  });
});
