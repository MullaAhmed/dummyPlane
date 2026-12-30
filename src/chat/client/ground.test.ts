// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_GROUND_SETTINGS, groundStore } from "@/app/ground";
import { themeMessage } from "./bridge";
import { chatGroundStore, fileIn, groundFor, groundMessage, type ChatGround } from "./ground";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));

/** A background of one pixel, told from another by its object. */
const drawn = (): ChatGround => ({ box: { x: -16, y: -16, width: 1056, height: 800 }, width: 1, height: 1, pixels: new Uint8ClampedArray([1, 2, 3, 255]) });
const frameAt = (place: { left: number; top: number }) => ({ getBoundingClientRect: () => place }) as unknown as HTMLIFrameElement;
const frames = async () => {
  await new Promise((resolve) => requestAnimationFrame(resolve));
  await new Promise((resolve) => setTimeout(resolve));
};
const picture = () => groundStore.setState({ settings: { ...DEFAULT_GROUND_SETTINGS, id: "aurora" } });

let watched: (() => void)[] = [];
let off = () => {};
beforeEach(() => {
  watched = [];
  vi.stubGlobal("ResizeObserver", class {
    constructor(heard: () => void) {
      watched.push(heard);
    }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => {
  off();
  off = () => {};
  groundStore.setState({ settings: DEFAULT_GROUND_SETTINGS });
  vi.unstubAllGlobals();
});

describe("the background the Chat view's page draws", () => {
  it("is sent once the page is there, as pixels and the place they fill from the page's own corner", async () => {
    const [told, ground] = [[] as object[], drawn()];
    const one = groundFor(frameAt({ left: 0, top: 42 }), (message) => told.push(message), async () => ground);
    off = one.stop;
    await frames();
    expect(told).toEqual([]);
    await one.ready();
    expect(told).toEqual([{ dp: "ground", at: { x: -16, y: -58, width: 1056, height: 800 }, picture: { width: 1, height: 1, pixels: ground.pixels.buffer } }]);
    // The app draws the very same round the page.
    expect(chatGroundStore.getState().ground).toBe(ground);
  });

  it("is told its place alone when only that changed, and nothing when nothing did", async () => {
    const told: { at?: object; picture?: object }[] = [];
    const place = { left: 0, top: 42 };
    const one = groundFor(frameAt(place), (message) => told.push(message), async () => drawn());
    off = one.stop;
    await one.ready();
    watched.forEach((heard) => heard());
    expect(told).toHaveLength(1);
    place.top = 80;
    watched.forEach((heard) => heard());
    expect(told).toHaveLength(2);
    expect(told[1]).toEqual({ dp: "ground", at: { x: -16, y: -96, width: 1056, height: 800 } });
  });

  it("is drawn anew as the background or its sliders change, the last asked for alone", async () => {
    const told: { picture?: { pixels: ArrayBuffer } }[] = [];
    const answers: ((ground: ChatGround | null) => void)[] = [];
    const one = groundFor(frameAt({ left: 0, top: 0 }), (message) => told.push(message), () => new Promise((resolve) => answers.push(resolve)));
    off = one.stop;
    const there = one.ready();
    picture();
    await frames();
    expect(answers).toHaveLength(2);
    const [late, last] = [drawn(), drawn()];
    answers[1](last);
    answers[0](late);
    await there;
    await frames();
    expect(told.map((message) => message.picture?.pixels)).toEqual([last.pixels.buffer]);
  });

  it("is read by its address when it is a file of the app's, and drawn from its CSS when it is gradients", () => {
    expect(fileIn("url(/assets/fresco-1a2b3c.webp)")).toBe("/assets/fresco-1a2b3c.webp");
    expect(fileIn(' url("/src/assets/backgrounds/fresco.webp") ')).toBe("/src/assets/backgrounds/fresco.webp");
    expect(fileIn("radial-gradient(55% 60% at 18% 22%, #2F6F7E 0%, transparent 70%), linear-gradient(135deg, #0C1222 0%, #0E1016 100%)")).toBeNull();
    expect(fileIn("none")).toBeNull();
  });

  it("is none on a plain background, and leaves with the view", async () => {
    const told: object[] = [];
    let ground: ChatGround | null = drawn();
    const one = groundFor(frameAt({ left: 0, top: 0 }), (message) => told.push(message), async () => ground);
    await one.ready();
    ground = null;
    picture();
    await frames();
    expect(told.at(-1)).toEqual({ dp: "ground", at: null });
    one.stop();
    expect(chatGroundStore.getState().ground).toBeNull();
    picture();
    await frames();
    expect(told).toHaveLength(2);
    expect(groundMessage(null, () => ({ left: 1, top: 1 }), true)).toEqual({ dp: "ground", at: null });
  });

  it("shows the page all the same when its picture cannot be drawn", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const told: object[] = [];
    const one = groundFor(frameAt({ left: 0, top: 0 }), (message) => told.push(message), () => Promise.reject(new Error("no canvas")));
    off = one.stop;
    await one.ready();
    expect(told).toEqual([{ dp: "ground", at: null }]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("gives a page that draws no picture the app's tokens and none of a pane's, whatever the app stands on", () => {
    document.documentElement.style.setProperty("--dp-hover", "rgba(244,244,241,0.06)");
    document.documentElement.style.setProperty("--dp-glass-hover", "rgba(244,244,241,0.03)");
    const plain = themeMessage("window").vars;
    expect(themeMessage().vars).toEqual(plain);
    expect(plain["--dp-over-hover"]).toBe("rgba(244,244,241,0.03)");
    picture();
    // A paired browser draws none yet: its colours stand on the page's own grounds. The app's frame takes a pane's.
    expect(themeMessage("window").vars).toEqual(plain);
    expect(themeMessage().vars["--app-theme-sidebar-row-hover"]).toBe("rgba(244,244,241,0.03)");
    document.documentElement.removeAttribute("style");
  });
});
