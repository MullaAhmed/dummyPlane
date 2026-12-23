import { describe, expect, it } from "vitest";
import { createWishGate, readPanelWish, WISHES_A_SECOND } from "./framedBrowserStore";

const FRAME = { width: 800, height: 600 };
const good = { threadId: "t", rect: { x: 10, y: 20, width: 300, height: 400 }, visible: true, covered: false };

describe("a wish of the page's for the browser's slot", () => {
  it("is refused whole when it is not one", () => {
    for (const bad of [null, 4, "x", {}, { ...good, threadId: 1 }, { ...good, visible: "yes" }, { ...good, covered: 1 }, { ...good, rect: null }, { ...good, rect: { ...good.rect, x: Number.NaN } }, { ...good, rect: { ...good.rect, width: -1 } }, { ...good, rect: { ...good.rect, height: Infinity } }])
      expect(readPanelWish(bad, FRAME, "t")).toBeNull();
    expect(readPanelWish(good, FRAME, "other")).toBeNull();
    expect(readPanelWish(good, FRAME, undefined)).toBeNull();
  });

  it("is clipped to the frame, and hidden when nothing of it is left", () => {
    expect(readPanelWish(good, FRAME, "t")).toEqual(good);
    expect(readPanelWish({ ...good, rect: { x: 700, y: 500, width: 500, height: 500 } }, FRAME, "t")?.rect).toEqual({ x: 700, y: 500, width: 100, height: 100 });
    expect(readPanelWish({ ...good, rect: { x: 900, y: 0, width: 50, height: 50 } }, FRAME, "t")).toMatchObject({ visible: false, rect: { width: 0 } });
  });

  it("is cut off for a second past the most a second", () => {
    let now = 0;
    const gate = createWishGate(() => now);
    const wish = readPanelWish(good, FRAME, "t");
    for (let i = 0; i < WISHES_A_SECOND; i += 1) expect(gate(wish)).toBe(wish);
    expect(gate(wish)).toBe("flood");
    now = 900;
    expect(gate(wish)).toBe("flood");
    now = 2_100;
    expect(gate(wish)).toBe(wish);
  });
});
