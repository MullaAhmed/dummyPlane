// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserTab } from "@/engine/browser/tabs";
import type { NativeBrowserEvent } from "@/ipc/nativeBrowser";

const world = vi.hoisted(() => ({
  calls: [] as [string, ...unknown[]][],
  hear: null as ((event: NativeBrowserEvent) => void) | null,
}));

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/nativeBrowser", () => ({
  nativePlace: async (_tab: string, mode: string, rect?: { x: number; y: number; w: number; h: number }) => void world.calls.push(["place", mode, rect ? `${rect.x},${rect.y},${rect.w},${rect.h}` : ""]),
  nativePicture: async () => {
    world.calls.push(["picture"]);
    return { width: 400, height: 300, data: new Uint8ClampedArray(4) };
  },
  nativeFocus: async () => void world.calls.push(["focus"]),
  nativeDialog: async (_tab: string, id: string, accept: boolean, text?: string) => void world.calls.push(["dialog", id, accept, text]),
  nativeDownload: async (_tab: string, id: string, allow: boolean) => void world.calls.push(["download", id, allow]),
  onNativeBrowser: async (f: (event: NativeBrowserEvent) => void) => {
    world.hear = f;
    return () => {
      world.hear = null;
    };
  },
}));

import { canvasStore } from "@/canvas/canvasStore";
import { forgetViews } from "@/engine/browser/nativeSwap";
import { NativeView } from "./NativeView";

const TAB: BrowserTab = { threadId: "t1", tabId: "a", navStatus: { _tag: "Success", url: "https://example.com/", title: "Example" }, canGoBack: false, canGoForward: false, updatedAt: "1" };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const BOX = { left: 100, top: 100, width: 400, height: 300, right: 500, bottom: 400, x: 100, y: 100, toJSON: () => ({}) } as DOMRect;
const waitMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const places = () => world.calls.filter(([what]) => what === "place").map(([, mode, rect]) => `${mode}${rect ? ` ${rect}` : ""}`);

async function show(props: Partial<{ tab: BrowserTab; place: "pane" | "node"; visible: boolean }> = {}) {
  await act(async () => root.render(<NativeView tab={props.tab ?? TAB} place={props.place ?? "pane"} visible={props.visible ?? true} />));
  await act(async () => waitMs(props.place === "node" ? 160 : 30));
}
const press = async (x: number, y: number, target: Element = document.body) => {
  await act(async () => {
    target.dispatchEvent(new MouseEvent("pointerdown", { clientX: x, clientY: y, bubbles: true }));
    await waitMs(20);
  });
};

beforeEach(() => {
  forgetViews();
  world.calls = [];
  world.hear = null;
  Object.defineProperty(window, "devicePixelRatio", { value: 1.5, configurable: true });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-native-page") ? BOX : ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
  });
  canvasStore.setState((s) => ({ view: { ...s.view, zoom: 1 } }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("the page of a native tab, in the Chat view", () => {
  it("is live at its box in whole device pixels, with no click", async () => {
    await show({ place: "pane" });
    expect(places()).toContain("live 150,150,600,450");
    expect(host.querySelector<HTMLCanvasElement>("[data-native-picture]")!.style.visibility).toBe("hidden");
  });

  it("is hidden when it is not in sight", async () => {
    await show({ place: "pane", visible: false });
    expect(places().some((one) => one.startsWith("live"))).toBe(false);
  });

  it("is hidden on unmount, and parked for a tab an agent works in", async () => {
    await show({ place: "pane" });
    world.calls = [];
    await act(async () => root.render(<div />));
    expect(places()).toEqual(["hidden"]);

    world.calls = [];
    const agent = { ...TAB, tabId: "b", automationOwner: "t1" };
    await act(async () => root.render(<NativeView tab={agent} place="pane" visible />));
    await act(async () => waitMs(30));
    world.calls = [];
    await act(async () => root.render(<div />));
    expect(places()).toEqual(["parked"]);
  });
});

describe("the page of a native tab, on the canvas", () => {
  it("shows its picture and not the view until the person clicks into it", async () => {
    await show({ place: "node" });
    await act(async () => waitMs(150));
    expect(places().some((one) => one.startsWith("live"))).toBe(false);
    expect(world.calls.some(([what]) => what === "picture")).toBe(true);
    // the first picture is taken from a parked view, which then goes hidden
    expect(places()).toEqual(["parked", "hidden"]);
    expect(host.querySelector<HTMLCanvasElement>("[data-native-picture]")!.style.visibility).toBe("visible");
  });

  it("goes live, and has the keyboard, when the person clicks the picture; a click elsewhere puts the picture back, after 50 ms of frames", async () => {
    await show({ place: "node" });
    await act(async () => waitMs(150));
    await press(300, 250);
    expect(places()).toContain("live 150,150,600,450");
    expect(world.calls.filter(([what]) => what === "focus")).toHaveLength(1);
    await act(async () => waitMs(80));
    expect(host.querySelector<HTMLCanvasElement>("[data-native-picture]")!.style.visibility).toBe("hidden");

    world.calls = [];
    const before = performance.now();
    await press(20, 20);
    expect(world.calls[0]).toEqual(["picture"]);
    await act(async () => waitMs(150));
    expect(places()).toEqual(["hidden"]);
    expect(performance.now() - before).toBeGreaterThanOrEqual(50);
    expect(host.querySelector<HTMLCanvasElement>("[data-native-picture]")!.style.visibility).toBe("visible");
  });

  it("does not go live at another zoom, and swaps to the picture when the zoom leaves 100 %", async () => {
    await show({ place: "node" });
    await press(300, 250);
    expect(places()).toContain("live 150,150,600,450");
    world.calls = [];
    await act(async () => {
      canvasStore.setState((s) => ({ view: { ...s.view, zoom: 0.8 } }));
      await waitMs(150);
    });
    expect(world.calls[0]).toEqual(["picture"]);
    expect(places()).toEqual(["hidden"]);
    world.calls = [];
    await press(300, 250);
    expect(places().some((one) => one.startsWith("live"))).toBe(false);
  });

  it("swaps to the picture while the canvas pans, and comes back when it is still", async () => {
    await show({ place: "node" });
    await press(300, 250);
    world.calls = [];
    await act(async () => {
      canvasStore.setState((s) => ({ view: { ...s.view, scrollX: s.view.scrollX + 40 } }));
      await waitMs(60);
    });
    expect(world.calls[0]).toEqual(["picture"]);
    await act(async () => waitMs(400));
    expect(places()).toContain("live 150,150,600,450");
  });

  it("gives way to a menu opened over it", async () => {
    await show({ place: "node" });
    await press(300, 250);
    world.calls = [];
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    menu.getBoundingClientRect = () => ({ left: 300, top: 200, width: 100, height: 100, right: 400, bottom: 300, x: 300, y: 200, toJSON: () => ({}) }) as DOMRect;
    await act(async () => {
      document.body.append(menu);
      await waitMs(150);
    });
    expect(world.calls[0]).toEqual(["picture"]);
    expect(places()).toEqual(["hidden"]);
    world.calls = [];
    await act(async () => {
      menu.remove();
      await waitMs(150);
    });
    expect(places()).toContain("live 150,150,600,450");
  });
});

describe("what the page asks", () => {
  const tell = (event: NativeBrowserEvent) => act(async () => world.hear?.(event));

  it("shows a page's dialog and answers it", async () => {
    await show({ place: "pane" });
    await tell({ kind: "dialog", tabId: "a", threadId: "t1", dialog: { dialogId: "d1", kind: "confirm", message: "Sure?", defaultText: "" } });
    expect(host.querySelector("[data-page-dialog='confirm']")?.textContent).toContain("Sure?");
    // a dialog is drawn over the page: the view gives way
    await act(async () => waitMs(150));
    expect(places()[places().length - 1]).toBe("hidden");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-page-dialog] button[type=submit]")!.click());
    expect(world.calls).toContainEqual(["dialog", "d1", true, undefined]);
  });

  it("ignores another tab's news", async () => {
    await show({ place: "pane" });
    await tell({ kind: "dialog", tabId: "other", threadId: "t1", dialog: { dialogId: "d1", kind: "alert", message: "Hi", defaultText: "" } });
    expect(host.querySelector("[data-page-dialog]")).toBeNull();
  });

  it("asks before a download and answers it", async () => {
    await show({ place: "pane" });
    await tell({ kind: "download", tabId: "a", threadId: "t1", download: { downloadId: "w1", url: "https://example.com/files/report.pdf", state: "asked" } });
    const bar = host.querySelector("[data-page-download='asked']")!;
    expect(bar.textContent).toContain("report.pdf");
    await act(async () => [...bar.querySelectorAll("button")].find((b) => b.textContent === "Save")!.click());
    expect(world.calls).toContainEqual(["download", "w1", true]);
    expect(host.querySelector("[data-page-download]")).toBeNull();
  });
});
