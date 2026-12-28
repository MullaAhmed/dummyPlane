import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clipOf, createWishGate, createWishTaker, framedBrowserStore, readPanelWish, WISHES_A_SECOND } from "./framedBrowserStore";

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

describe("the page's wishes taken", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    framedBrowserStore.setState({ wish: null });
  });
  afterEach(() => vi.useRealTimers());

  const at = (x: number) => ({ ...good, rect: { ...good.rect, x } });
  const shown = () => framedBrowserStore.getState().wish;
  /** A resize on a 240 Hz screen: a place each frame, for `ms`. Answers the last one. */
  const resize = (taker: ReturnType<typeof createWishTaker>, ms: number) => {
    let x = 0;
    for (let t = 0; t < ms; t += 1000 / 240) {
      x = (x + 1) % 400;
      taker.take(at(x));
      vi.advanceTimersByTime(1000 / 240);
    }
    return x;
  };

  it("end at the last place of a fast resize, though the page says it once and then nothing", () => {
    const taker = createWishTaker(() => ({ frame: FRAME, onScreen: "t" }));
    for (const ms of [600, 1_300, 1_700, 3_100]) {
      const last = resize(taker, ms);
      vi.advanceTimersByTime(1_000);
      expect(shown()?.rect.x).toBe(last);
      vi.advanceTimersByTime(5_000);
      expect(shown()?.rect.x).toBe(last);
    }
  });

  it("leave the browser where it was during the quiet, but hide it as soon as the page says so", () => {
    const taker = createWishTaker(() => ({ frame: FRAME, onScreen: "t" }));
    for (let i = 0; i < WISHES_A_SECOND; i += 1) taker.take(at(i));
    taker.take(at(300));
    expect(shown()?.rect.x).toBe(WISHES_A_SECOND - 1);
    taker.take({ ...good, visible: false });
    expect(shown()?.visible).toBe(false);
    taker.take(at(301));
    expect(shown()?.visible).toBe(false);
    vi.advanceTimersByTime(1_000);
    expect(shown()).toMatchObject({ visible: true, rect: { x: 301 } });
    // What is no wish at all still shows nothing.
    for (let i = 0; i <= WISHES_A_SECOND; i += 1) taker.take(at(i));
    taker.take({ browser: "nonsense" });
    expect(shown()).toBeNull();
  });

  it("are still cut off while the flood lasts", () => {
    const taker = createWishTaker(() => ({ frame: FRAME, onScreen: "t" }));
    let changes = 0;
    const off = framedBrowserStore.subscribe(() => (changes += 1));
    resize(taker, 10_000);
    off();
    // 2,400 were sent: at most a second's worth in each second, with its cut and its last one.
    expect(changes).toBeLessThanOrEqual(10 * (WISHES_A_SECOND + 2));
  });

  it("are read again when the quiet is over: another chat is shown by then, or the view is gone", () => {
    let onScreen = "t";
    const taker = createWishTaker(() => ({ frame: FRAME, onScreen }));
    resize(taker, 600);
    onScreen = "other";
    vi.advanceTimersByTime(1_000);
    expect(shown()).toBeNull();
    onScreen = "t";
    vi.advanceTimersByTime(1_000);
    resize(taker, 600);
    taker.stop();
    framedBrowserStore.setState({ wish: null });
    vi.advanceTimersByTime(5_000);
    expect(shown()).toBeNull();
  });
});

describe("what the page draws over the slot", () => {
  const rect = { x: 100, y: 50, width: 300, height: 200 };
  const over = [{ x: 90, y: 40, width: 60, height: 60 }];

  it("is read with the wish, and what is no place is dropped", () => {
    const wish = { threadId: "t", rect, visible: true, covered: true, over: [...over, { x: "1" }, null] };
    expect(readPanelWish(wish, { width: 800, height: 600 }, "t")).toMatchObject({ over });
    expect(readPanelWish({ ...wish, over: "all" }, { width: 800, height: 600 }, "t")).not.toHaveProperty("over");
  });

  it("is cut out of the app's browser, so that a menu there is seen and pressed", () => {
    expect(clipOf({ rect })).toBeUndefined();
    expect(clipOf({ rect, over })).toBe('path("M50 0H300V50H50ZM0 50H50V200H0ZM50 50H300V200H50Z")');
    // Two over one another: still out, and a backdrop over all of it leaves nothing.
    expect(clipOf({ rect, over: [...over, ...over] })).toBe(clipOf({ rect, over }));
    expect(clipOf({ rect, over: [{ x: 0, y: 0, width: 900, height: 900 }] })).toBe("inset(50%)");
  });
});
