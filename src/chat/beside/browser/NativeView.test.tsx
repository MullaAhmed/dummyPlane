// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrowserTab } from "@/engine/browser/tabs";
import type { NativeAuth, NativeBrowserEvent } from "@/ipc/nativeBrowser";

const world = vi.hoisted(() => ({
  calls: [] as [string, ...unknown[]][],
  hear: null as ((event: NativeBrowserEvent) => void) | null,
  pendingAuths: [] as NativeAuth[],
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
  nativeAuthPending: async () => world.pendingAuths ?? [],
  nativeAnswerAuth: async (_tab: string, id: string, answer: unknown) => void world.calls.push(["auth", id, answer]),
  onNativeBrowser: async (f: (event: NativeBrowserEvent) => void) => {
    world.hear = f;
    return () => {
      world.hear = null;
    };
  },
}));

import { canvasStore } from "@/canvas/canvasStore";
import { forgetViews } from "@/engine/browser/nativeSwap";
import { setAnswerHold } from "@/lib/answerHold";
import { NativeView } from "./NativeView";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

const TAB: BrowserTab = { threadId: "t1", tabId: "a", navStatus: { _tag: "Success", url: "https://example.com/", title: "Example" }, canGoBack: false, canGoForward: false, updatedAt: "1" };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const BOX = { left: 100, top: 100, width: 400, height: 300, right: 500, bottom: 400, x: 100, y: 100, toJSON: () => ({}) } as DOMRect;
const waitMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const places = () => world.calls.filter(([what]) => what === "place").map(([, mode, rect]) => `${mode}${rect ? ` ${rect}` : ""}`);

async function show(props: Partial<{ tab: BrowserTab; place: "pane" | "node"; visible: boolean; picking: boolean }> = {}) {
  await act(async () => root.render(<NativeView tab={props.tab ?? TAB} place={props.place ?? "pane"} visible={props.visible ?? true} picking={props.picking} chat="Quill" project="example-project" />));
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
  it("is live with the keyboard while something is picked in it, a press elsewhere included, and rests after", async () => {
    await show({ place: "node" });
    expect(places().some((one) => one.startsWith("live"))).toBe(false);
    await press(10, 10);
    await show({ place: "node", picking: true });
    expect(places()).toContain("live 150,150,600,450");
    expect(world.calls.filter(([what]) => what === "focus")).toHaveLength(1);
    world.calls = [];
    await press(10, 10);
    expect(places()).toEqual([]);
    await show({ place: "node", picking: false });
    await act(async () => waitMs(150));
    expect(places().at(-1)).toBe("hidden");
  });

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

  describe("with another node over it", () => {
    // Over the page's bottom right corner, between the points looked at: (420, 330) to (480, 380).
    const cover = (over: Record<string, string[]>) => act(async () => {
      canvasStore.setState((s) => ({ over, nodeRects: { ...s.nodeRects, card: { x: 420, y: 330, width: 60, height: 50 } } }));
      await waitMs(150);
    });
    const showNode = async () => {
      await act(async () => root.render(<div data-node-id="web"><NativeView tab={TAB} place="node" visible chat="Quill" project="example-project" /></div>));
      await act(async () => waitMs(160));
    };
    beforeEach(() => canvasStore.setState((s) => ({ view: { ...s.view, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0 } })));
    afterEach(() => canvasStore.setState({ over: {}, nodeRects: {} }));

    it("takes neither a press on that node nor the keyboard", async () => {
      await showNode();
      await cover({ card: ["web"] });
      world.calls = [];
      await press(450, 350);
      await act(async () => waitMs(150));
      expect(world.calls).toEqual([]);
      // Nor once that node is gone: the person did not click into the page.
      await cover({});
      expect(world.calls).toEqual([]);
    });

    it("gives way to one that comes over it, and comes back when it leaves", async () => {
      await showNode();
      await press(300, 250);
      expect(places()).toContain("live 150,150,600,450");
      world.calls = [];
      await cover({ card: ["web"] });
      expect(world.calls[0]).toEqual(["picture"]);
      expect(places()).toEqual(["hidden"]);
      world.calls = [];
      await cover({});
      expect(places()).toEqual(["live 150,150,600,450"]);
    });

    it("stays live over a node that lies under it, or over its header alone", async () => {
      await showNode();
      await press(300, 250);
      world.calls = [];
      await cover({ web: ["card"] });
      await act(async () => {
        canvasStore.setState({ over: { card: ["web"] }, nodeRects: { card: { x: 420, y: 20, width: 60, height: 50 } } });
        await waitMs(150);
      });
      expect(places()).toEqual([]);
    });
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

  it("asks a page's sign-in inside the app, naming its site, project and chat, and answers that request alone", async () => {
    await show({ place: "pane" });
    await tell({ kind: "auth", tabId: "a", threadId: "t1", auth: { authId: "a1", origin: "http://intranet.example:8080", scheme: "NTLM", https: false } });
    const box = host.querySelector("[data-page-dialog='auth']")!;
    expect(box.textContent).toContain("http://intranet.example:8080 asks you to sign in");
    expect(box.textContent).toContain("In example-project, in Quill's browser");
    expect(box.textContent).toContain("NTLM");
    expect(box.textContent).toContain("not https");
    // Drawn over the page: the view gives way.
    await act(async () => waitMs(150));
    expect(places()[places().length - 1]).toBe("hidden");
    const [user, password] = [...box.querySelectorAll("input")] as HTMLInputElement[];
    await act(async () => {
      for (const [field, value] of [[user, "ana"], [password, "pw"]] as const) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await act(async () => box.querySelector<HTMLButtonElement>("button[type=submit]")!.click());
    expect(world.calls).toContainEqual(["auth", "a1", { username: "ana", password: "pw" }]);
    expect(host.querySelector("[data-page-dialog='auth']")).toBeNull();
  });

  it("cancels a sign-in, says nothing of https for an https site, and reads a request asked before it was shown", async () => {
    world.pendingAuths = [{ authId: "a2", origin: "https://sso.example", scheme: "Basic", https: true }];
    try {
      await show({ place: "pane" });
      const box = host.querySelector("[data-page-dialog='auth']")!;
      expect(box.textContent).toContain("https://sso.example");
      expect(box.textContent).not.toContain("not https");
      await act(async () => [...box.querySelectorAll("button")].find((b) => b.textContent === "Cancel")!.click());
      expect(world.calls).toContainEqual(["auth", "a2", null]);
    } finally {
      world.pendingAuths = [];
    }
  });

  it("says when a part of the page from another site asks (L5-4)", async () => {
    await show({ place: "pane" });
    await tell({ kind: "auth", tabId: "a", threadId: "t1", auth: { authId: "a4", origin: "https://ads.example", scheme: "Basic", https: true, pageOrigin: "https://news.example" } });
    const box = host.querySelector("[data-page-dialog='auth']")!;
    expect(box.textContent).toContain("A part of the page from another site asks: the tab shows https://news.example");
    await tell({ kind: "authClosed", tabId: "a", threadId: "t1", authId: "a4" });
    await tell({ kind: "auth", tabId: "a", threadId: "t1", auth: { authId: "a5", origin: "https://news.example", scheme: "Basic", https: true, pageOrigin: "https://news.example" } });
    expect(host.querySelector("[data-page-dialog='auth']")!.textContent).not.toContain("another site");
  });

  it("puts away a sign-in the app ended (the tab moved on or closed)", async () => {
    await show({ place: "pane" });
    await tell({ kind: "auth", tabId: "a", threadId: "t1", auth: { authId: "a3", origin: "https://x.example", scheme: "Digest", https: true } });
    expect(host.querySelector("[data-page-dialog='auth']")).not.toBeNull();
    await tell({ kind: "authClosed", tabId: "a", threadId: "t1", authId: "a3" });
    expect(host.querySelector("[data-page-dialog='auth']")).toBeNull();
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
