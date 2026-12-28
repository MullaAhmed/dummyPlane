// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import type { DeviceRect, ViewMode } from "@/ipc/nativeBrowser";
import { coveredBy, createSwap, forgetViews, insideWindow, PAINT_MS, pictureBox, SHOW_FRAMES, snapRect, wantsLive, type LiveInputs, type SwapEnv } from "./nativeSwap";

describe("snapping", () => {
  it("rounds x, y, width and height to whole device pixels", () => {
    // 175 %: a node at CSS x 100.3 stands on device pixel 175.525
    expect(snapRect({ left: 100.3, top: 50.1, width: 400.2, height: 300.4 }, 1.75)).toEqual({ x: 176, y: 88, w: 700, h: 526 });
  });

  it("puts the picture at the same device rect the view is placed at, which can be a half pixel off the node", () => {
    const box = { left: 100.3, top: 50.1, width: 400.2, height: 300.4 };
    const rect = snapRect(box, 1.75);
    const at = pictureBox(box, rect, 1.75);
    // the picture's CSS position, in device pixels, from the node's, is the rounded spot
    expect(Math.round((box.left + at.left) * 1.75)).toBe(rect.x);
    expect((box.left + at.left) * 1.75).toBeCloseTo(rect.x, 9);
    expect((box.top + at.top) * 1.75).toBeCloseTo(rect.y, 9);
    expect(at.width * 1.75).toBeCloseTo(rect.w, 9);
    expect(at.height * 1.75).toBeCloseTo(rect.h, 9);
  });

  it("leaves a whole-pixel box where it is", () => {
    const box = { left: 10, top: 20, width: 300, height: 200 };
    expect(pictureBox(box, snapRect(box, 1), 1)).toEqual({ left: 0, top: 0, width: 300, height: 200 });
  });

  it("is in the window only when all of the rect is", () => {
    const win = { innerWidth: 1000, innerHeight: 800 };
    expect(insideWindow({ left: 0, top: 0, width: 1000, height: 800 }, win)).toBe(true);
    expect(insideWindow({ left: -1, top: 0, width: 100, height: 100 }, win)).toBe(false);
    expect(insideWindow({ left: 950, top: 0, width: 100, height: 100 }, win)).toBe(false);
    expect(insideWindow({ left: 10, top: 10, width: 0, height: 100 }, win)).toBe(false);
  });
});

describe("a window whose size is not a whole number of CSS px", () => {
  it.each([
    ["3840 x 2076 at 175 %", 3840, 2076, 1.75],
    ["2560 x 1392 at 150 %", 2560, 1392, 1.5],
    ["1920 x 1032 at 125 %", 1920, 1032, 1.25],
  ])("holds a pane that ends at its edges: %s", (_name, w, h, ratio) => {
    const win = { innerWidth: Math.floor(w / ratio), innerHeight: Math.floor(h / ratio) };
    const pane = { left: w / ratio - 530.5, top: 90, width: 530.5, height: h / ratio - 90 };
    expect(insideWindow(pane, win)).toBe(true);
    expect(insideWindow({ ...pane, left: pane.left + 2 }, win)).toBe(false);
    expect(insideWindow({ ...pane, top: pane.top + 2 }, win)).toBe(false);
  });
});

describe("when a tab is live", () => {
  const base: LiveInputs = { chatView: false, visible: true, clicked: true, zoom: 1, covered: false, moving: false, inside: true };
  const cases: [string, Partial<LiveInputs>, boolean][] = [
    ["on the canvas, clicked into, at 100 %, nothing over it", {}, true],
    ["on the canvas, never clicked into", { clicked: false }, false],
    ["on the canvas, at 90 %", { zoom: 0.9 }, false],
    ["on the canvas, at 110 %", { zoom: 1.1 }, false],
    ["on the canvas, a menu over it", { covered: true }, false],
    ["on the canvas, a pan or zoom or drag under way", { moving: true }, false],
    ["on the canvas, not in sight", { visible: false }, false],
    ["on the canvas, partly out of the window", { inside: false }, false],
    ["in the Chat view, with no click", { chatView: true, clicked: false }, true],
    ["in the Chat view at any zoom", { chatView: true, clicked: false, zoom: 0.5 }, true],
    ["in the Chat view while the canvas under it moves", { chatView: true, clicked: false, moving: true }, true],
    ["in the Chat view, a menu over it", { chatView: true, covered: true }, false],
    ["in the Chat view, not in sight", { chatView: true, visible: false }, false],
  ];
  it.each(cases)("%s", (_name, change, live) => {
    expect(wantsLive({ ...base, ...change })).toBe(live);
  });
});

describe("what is over a page", () => {
  const rectOf = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  const area = (box: DOMRect) => {
    const element = document.createElement("div");
    element.getBoundingClientRect = () => box;
    document.body.append(element);
    return element;
  };
  const win = { innerWidth: 1000, innerHeight: 800 };
  beforeEach(() => void (document.body.innerHTML = ""));

  it("sees another element at a point of the area", () => {
    const one = area(rectOf(100, 100, 300, 200));
    const menu = document.createElement("div");
    const doc = { elementFromPoint: (x: number) => (x > 250 ? menu : one), querySelectorAll: () => [] } as unknown as Document;
    expect(coveredBy(one, doc, win)).toBe(true);
  });

  it("is not covered by its own children, its ancestors or Excalidraw's canvas", () => {
    const one = area(rectOf(100, 100, 300, 200));
    const child = document.createElement("span");
    one.append(child);
    const canvas = document.createElement("canvas");
    canvas.className = "excalidraw__canvas";
    document.body.append(canvas);
    for (const hit of [child, document.body, canvas]) {
      const doc = { elementFromPoint: () => hit, querySelectorAll: () => [] } as unknown as Document;
      expect(coveredBy(one, doc, win)).toBe(false);
    }
  });

  it("sees a pop-up whose box meets the area, and not one that does not", () => {
    const one = area(rectOf(100, 100, 300, 200));
    const popup = (box: DOMRect) => {
      const p = document.createElement("div");
      p.getBoundingClientRect = () => box;
      return p;
    };
    const doc = (popups: Element[]) => ({ elementFromPoint: () => one, querySelectorAll: () => popups }) as unknown as Document;
    expect(coveredBy(one, doc([popup(rectOf(350, 250, 100, 100))]), win)).toBe(true);
    expect(coveredBy(one, doc([popup(rectOf(500, 500, 100, 100))]), win)).toBe(false);
    expect(coveredBy(one, doc([]), win)).toBe(false);
  });
});

describe("the swap", () => {
  const RECT: DeviceRect = { x: 100, y: 200, w: 800, h: 600 };
  const OTHER: DeviceRect = { x: 110, y: 200, w: 800, h: 600 };
  let log: string[];
  let clock: number;

  /** A screen of `frameMs` per frame; each await of a frame moves the clock. */
  function env(frameMs = 16): SwapEnv {
    return {
      place: async (_tab, mode, rect) => void log.push(`place ${mode}${rect ? ` ${rect.x}` : ""}`),
      picture: async () => {
        log.push("picture");
        return {} as ImageData;
      },
      focus: async () => void log.push("focus"),
      draw: () => void log.push("draw"),
      showPicture: (on) => void log.push(on ? "picture on" : "picture off"),
      now: () => clock,
      frame: async () => {
        clock += frameMs;
        log.push("frame");
      },
      onError: (what, error) => log.push(`error ${what} ${String(error)}`),
    };
  }
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  beforeEach(() => {
    log = [];
    clock = 0;
    forgetViews();
  });

  it("leaves live in the order picture, draw, at least 50 ms of frames, then place", async () => {
    const swap = createSwap("t1", "hidden", env());
    swap.want({ live: true, rect: RECT, rest: "hidden" });
    await settle();
    log.length = 0;
    clock = 1000;
    swap.want({ live: false, rect: RECT, rest: "hidden" });
    await settle();
    const place = log.indexOf("place hidden");
    expect(log.slice(0, 3)).toEqual(["picture", "draw", "picture on"]);
    expect(place).toBeGreaterThan(2);
    const frames = log.slice(3, place);
    expect(frames.every((one) => one === "frame")).toBe(true);
    // a 16 ms screen needs four frames to pass 50 ms
    expect(frames.length * 16).toBeGreaterThanOrEqual(PAINT_MS);
    expect((frames.length - 1) * 16).toBeLessThan(PAINT_MS);
  });

  it("waits by time, not by frames: a 240 Hz screen takes more frames for the same 50 ms", async () => {
    const swap = createSwap("t1", "hidden", env(4));
    swap.want({ live: true, rect: RECT, rest: "hidden" });
    await settle();
    log.length = 0;
    swap.want({ live: false, rect: RECT, rest: "hidden" });
    await settle();
    const frames = log.slice(3, log.indexOf("place hidden")).length;
    expect(frames).toBeGreaterThanOrEqual(Math.ceil(PAINT_MS / 4));
    expect(frames).toBeGreaterThan(SHOW_FRAMES * 4);
  });

  it("parks a tab an agent works in, in place of hiding it", async () => {
    const swap = createSwap("t1", "hidden", env());
    swap.want({ live: true, rect: RECT, rest: "parked" });
    await settle();
    log.length = 0;
    swap.want({ live: false, rect: RECT, rest: "parked" });
    await settle();
    expect(log).toContain("place parked");
    expect(log).not.toContain("place hidden");
  });

  it("returns to live in the order place, two frames, then the picture goes", async () => {
    const swap = createSwap("t1", "hidden", env());
    swap.want({ live: true, rect: RECT, rest: "hidden" });
    await settle();
    swap.want({ live: false, rect: RECT, rest: "hidden" });
    await settle();
    log.length = 0;
    swap.want({ live: true, rect: RECT, rest: "hidden" });
    await settle();
    expect(log).toEqual(["place live 100", ...Array<string>(SHOW_FRAMES).fill("frame"), "picture off"]);
    expect(SHOW_FRAMES).toBe(2);
  });

  it("places again at a new rect without showing the picture", async () => {
    const swap = createSwap("t1", "hidden", env());
    swap.want({ live: true, rect: RECT, rest: "hidden" });
    await settle();
    log.length = 0;
    swap.want({ live: true, rect: OTHER, rest: "hidden" });
    await settle();
    expect(log).toEqual(["place live 110"]);
  });

  it("does not place again at the same rect", async () => {
    const swap = createSwap("t1", "hidden", env());
    swap.want({ live: true, rect: RECT, rest: "hidden" });
    await settle();
    log.length = 0;
    swap.want({ live: true, rect: { ...RECT }, rest: "hidden" });
    await settle();
    expect(log).toEqual([]);
  });

  it("focuses the page once for each click", async () => {
    const swap = createSwap("t1", "hidden", env());
    swap.want({ live: true, rect: RECT, rest: "hidden", focus: 1 });
    await settle();
    swap.want({ live: true, rect: RECT, rest: "hidden", focus: 1 });
    await settle();
    expect(log.filter((one) => one === "focus")).toHaveLength(1);
    swap.want({ live: true, rect: RECT, rest: "hidden", focus: 2 });
    await settle();
    expect(log.filter((one) => one === "focus")).toHaveLength(2);
  });

  it("takes the first picture of a hidden tab by parking it first, then puts it away", async () => {
    const swap = createSwap("t1", "hidden", env());
    swap.want({ live: false, rect: RECT, rest: "hidden" });
    await settle();
    const order = log.filter((one) => one !== "frame");
    expect(order).toEqual(["place parked", "picture", "draw", "picture on", "place hidden"]);
  });

  it("takes no picture of a tab that has one, and keeps it shown", async () => {
    const swap = createSwap("t1", "hidden", env());
    swap.want({ live: false, rect: RECT, rest: "hidden" });
    await settle();
    log.length = 0;
    swap.want({ live: false, rect: OTHER, rest: "hidden" });
    await settle();
    expect(log).toEqual([]);
  });

  it("takes a new picture of a parked tab when asked, with no change of place", async () => {
    const swap = createSwap("t1", "parked", env());
    swap.want({ live: false, rect: RECT, rest: "parked" });
    await settle();
    log.length = 0;
    swap.refresh();
    await settle();
    expect(log.filter((one) => one !== "frame")).toEqual(["picture", "draw"]);
  });

  it("puts a view away on dispose: hidden, or parked for an agent's tab", async () => {
    const swap = createSwap("t1", "hidden", env());
    swap.want({ live: true, rect: RECT, rest: "hidden" });
    await settle();
    log.length = 0;
    swap.dispose("hidden");
    await settle();
    expect(log).toEqual(["place hidden"]);

    forgetViews();
    log.length = 0;
    const agents = createSwap("t2", "hidden", env());
    agents.want({ live: true, rect: RECT, rest: "parked" });
    await settle();
    log.length = 0;
    agents.dispose("parked");
    await settle();
    expect(log).toEqual(["place parked"]);
  });

  it("lets only one view of a tab be live: the other waits, and takes over when it wants to", async () => {
    const pane = createSwap("t1", "hidden", env());
    const node = createSwap("t1", "hidden", env());
    pane.want({ live: true, rect: RECT, rest: "hidden" });
    await settle();
    log.length = 0;
    // the node wants a picture: the pane holds the view, so the node does not touch it
    node.want({ live: false, rect: OTHER, rest: "hidden" });
    await settle();
    expect(log.filter((one) => one.startsWith("place"))).toEqual([]);
    node.want({ live: true, rect: OTHER, rest: "hidden" });
    await settle();
    expect(log).toContain("place live 110");
  });

  /** An `env` whose first `refusals` pictures are refused, as Windows does of a view it has not composed yet. */
  const refusing = (refusals: number): SwapEnv => {
    const base = env();
    let left = refusals;
    return {
      ...base,
      picture: async (tab) => {
        if (left > 0) {
          left -= 1;
          log.push("refused");
          throw new Error("the view did not draw");
        }
        return base.picture(tab);
      },
    };
  };
  const seen = () => log.filter((one) => one !== "frame");

  it("takes a view with no picture off the screen all the same, and pictures it at a later look", async () => {
    const swap = createSwap("t1", "hidden", refusing(2));
    swap.want({ live: true, rect: RECT, rest: "hidden" });
    await settle();
    log.length = 0;
    const away = { live: false, rect: RECT, rest: "hidden" } as const;
    swap.want(away);
    await settle();
    expect(seen()).toEqual(["refused", expect.stringMatching(/^error/), "place parked"]);
    log.length = 0;
    swap.want(away);
    await settle();
    // Told once, not at each look.
    expect(seen()).toEqual(["refused"]);
    log.length = 0;
    swap.want(away);
    await settle();
    expect(seen()).toEqual(["picture", "draw", "picture on", "place hidden"]);
  });

  it("shows the picture it had while the new one is refused", async () => {
    let refuse = false;
    const base = env();
    const swap = createSwap("t1", "hidden", { ...base, picture: (tab) => (refuse ? Promise.reject(new Error("not drawn")) : base.picture(tab)) });
    swap.want({ live: false, rect: RECT, rest: "hidden" });
    await settle();
    swap.want({ live: true, rect: RECT, rest: "hidden" });
    await settle();
    refuse = true;
    log.length = 0;
    swap.want({ live: false, rect: RECT, rest: "hidden" });
    await settle();
    expect(seen()).toEqual([expect.stringMatching(/^error/), "picture on", "place parked"]);
  });

  it("is placed live again, at its new rect, after a picture was refused", async () => {
    const swap = createSwap("t1", "hidden", refusing(1));
    swap.want({ live: true, rect: RECT, rest: "hidden" });
    await settle();
    swap.want({ live: false, rect: OTHER, rest: "hidden" });
    await settle();
    log.length = 0;
    swap.want({ live: true, rect: OTHER, rest: "hidden" });
    await settle();
    expect(seen()).toEqual(["place live 110"]);
  });

  it("tells a failed call and goes on", async () => {
    const broken: SwapEnv = { ...env(), place: async () => Promise.reject(new Error("gone")) };
    const swap = createSwap("t1", "hidden", broken);
    swap.want({ live: true, rect: RECT, rest: "hidden" });
    await settle();
    expect(log.some((one) => one.startsWith("error"))).toBe(true);
    const mode: ViewMode = "hidden";
    expect(mode).toBe("hidden");
  });
});
