// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => {
  type Events = Record<string, (...args: any[]) => void>;
  interface Picture {
    target: { threadId: string; tabId: string; paused?: boolean };
    events: Events;
    sent: any[];
    paused: boolean[];
    stopped: boolean;
    caps: [number, number][];
    control: { canOperate: boolean; controller: string } | null;
  }
  return {
    pictures: [] as Picture[],
    tabs: new Map<string, (tabs: object[]) => void>(),
    opened: [] as object[],
    painted: [] as HTMLCanvasElement[],
    link: { phase: "connected", generation: 1 } as { phase: string; generation?: number; error?: string | null },
    listeners: new Set<() => void>(),
    retry: vi.fn(),
    upload: vi.fn(async () => {}),
    /** The engine connection the app's own calls go through (a tab put to sleep is closed there). */
    calls: [] as [string, object][],
  };
});

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/engine/link", () => ({
  engineLink: {
    get link() {
      return world.link;
    },
    connection: { call: async (tag: string, payload: object) => void world.calls.push([tag, payload]) },
    onChange: (heard: () => void) => {
      world.listeners.add(heard);
      return () => world.listeners.delete(heard);
    },
    want: () => {},
    retryNow: world.retry,
  },
}));
vi.mock("@/engine/workplace", () => ({ workplaceOf: async (cwd: string) => ({ project: cwd, worktree: null }) }));
vi.mock("@/engine/browser/stream", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/engine/browser/stream")>()),
  // happy-dom decodes no picture: a frame is painted as it comes, until the painter is stopped.
  createPreviewFramePainter: (canvas: HTMLCanvasElement, painted: () => void) => {
    let stopped = false;
    return {
      paint: () => {
        if (stopped) return;
        world.painted.push(canvas);
        painted();
      },
      stop: () => {
        stopped = true;
      },
    };
  },
}));
vi.mock("@/engine/browser/live", async () => {
  const { applyList, noTabs } = await import("@/engine/browser/tabs");
  return {
    followBrowser: (threadId: string, onState: (state: unknown) => void) => {
      let list: any[] = [];
      let revision = 0;
      let state = noTabs;
      const tell = (tabs: object[]) => {
        list = tabs as any[];
        revision += 1;
        state = applyList(state, { sessions: list, serverEpoch: "a", revision });
        onState(state);
      };
      world.tabs.set(threadId, tell);
      return {
        state: () => state,
        open: async (what: { url?: string }) => {
          world.opened.push({ threadId, ...what });
          const tab = { threadId, tabId: `new${world.opened.length}`, navStatus: { _tag: what.url ? "Success" : "Idle", url: what.url }, canGoBack: false, canGoForward: false, runtime: "server", updatedAt: "2" };
          tell([...list, tab]);
          return tab;
        },
        resize: async () => {},
        close: async (tabId: string) => tell(list.filter((tab) => tab.tabId !== tabId)),
        select: () => {},
        stop: () => world.tabs.delete(threadId),
      };
    },
    openPicture: (target: { threadId: string; tabId: string; paused?: boolean }, events: Record<string, (...args: any[]) => void>) => {
      const picture = { target, events, sent: [] as any[], paused: [] as boolean[], stopped: false, caps: [] as [number, number][], control: null as { canOperate: boolean; controller: string } | null };
      world.pictures.push(picture);
      return {
        send: (input: { type: string }) => {
          const held = picture.control;
          if (!held?.canOperate || (input.type !== "takeControl" && held.controller !== "you")) return false;
          // The pane tells its size 150 ms after it opens, in the middle of a test on a busy PC: no test is about it.
          if (input.type !== "resize") picture.sent.push(input);
          return true;
        },
        setPaused: (paused: boolean) => picture.paused.push(paused),
        setFrameCap: (width: number, height: number) => {
          picture.caps.push([width, height]);
          return true;
        },
        stop: () => {
          picture.stopped = true;
        },
      };
    },
    downloadFile: vi.fn(),
    uploadFiles: world.upload,
  };
});

import { TooltipProvider } from "@/components/ui/tooltip";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { setAnswerHold } from "@/lib/answerHold";
import { ChatBrowser } from "./ChatBrowser";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chat = (name: string, threadId: string): NodeRecord => ({
  workspaceId: "w",
  kind: "terminal",
  payload: { title: name, name, agent: "claude", cwd: "/work/example-project", shell: "default", command: "", engine: { threadId, model: "claude-sonnet-5-6" } },
});
const tab = (tabId: string, url = "https://example.com/docs", extra: object = {}) => ({
  threadId: "t-quill",
  tabId,
  navStatus: { _tag: "Success", url, title: `Title ${tabId}` },
  canGoBack: true,
  canGoForward: false,
  runtime: "server",
  updatedAt: "1",
  ...extra,
});

let root: Root;
let host: HTMLDivElement;

const draw = (nodeId = "quill", inSight = true) =>
  act(async () =>
    root.render(
      <TooltipProvider>
        <ChatBrowser key={nodeId} nodeId={nodeId} place="pane" inSight={inSight} />
      </TooltipProvider>,
    ),
  );
const tell = (tabs: object[], threadId = "t-quill") => act(async () => world.tabs.get(threadId)!(tabs));
const picture = () => world.pictures[world.pictures.length - 1];
const control = (controller: string, extra: object = {}) =>
  act(async () => {
    const next = { canOperate: true, controller, generation: 1, dialog: null, ...extra };
    picture().control = next;
    picture().events.onControl(next);
  });
/** A tab on screen, its page 400 × 300, painted, held by `controller`. */
async function shown(controller = "you", tabs: object[] = [tab("a")]) {
  await draw();
  await tell(tabs);
  await control(controller);
  await act(async () => {
    picture().events.onConnectedChange(true);
    picture().events.onViewport({ width: 400, height: 300 });
    picture().events.onFrame(new ArrayBuffer(1));
  });
  picture().sent.length = 0;
}
const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T & HTMLElement>(selector)!;
const button = (name: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name)!;
const text = () => host.textContent ?? "";
async function press(on: Element, type: "keydown" | "keyup", init: KeyboardEventInit) {
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
  await act(async () => void on.dispatchEvent(event));
  return event;
}
const typeInto = (field: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const submit = (field: HTMLInputElement) => act(async () => void field.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));

beforeEach(async () => {
  world.pictures.length = 0;
  world.opened.length = 0;
  world.painted.length = 0;
  world.link = { phase: "connected", generation: 1 };
  world.retry.mockClear();
  world.calls.length = 0;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  nodesStore.setState({ nodes: { quill: chat("Quill", "t-quill"), wren: chat("Wren", "t-wren") } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("what the browser says before there is a page", () => {
  it("says it is opening, then that there is no tab, and opens a blank one", async () => {
    await draw();
    await tell([]);
    expect(text()).toContain("No tab yet");
    await act(async () => button("New tab").click());
    expect(world.opened).toEqual([{ threadId: "t-quill" }]);
    expect(text()).toContain("Starting the browser");
    expect(world.pictures).toHaveLength(1);
  });

  it("says it is not connected, and tries again at the person's word", async () => {
    world.link = { phase: "blocked", error: "engine-owned: elsewhere" };
    await draw();
    expect(text()).toContain("Not connected");
    await act(async () => button("Try again").click());
    expect(world.retry).toHaveBeenCalled();
  });

  it("explains a long start: the browser is downloaded the first time", async () => {
    vi.useFakeTimers();
    try {
      await draw();
      await tell([tab("a")]);
      expect(text()).not.toContain("128 MB");
      await act(async () => void vi.advanceTimersByTime(4100));
      expect(text()).toContain("128 MB");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["onHostSetup", { need: "sandbox", command: "sudo npx t3 browser setup" }, "sandbox set up"],
    ["onUnavailable", "no browser here", "Could not start the browser"],
    ["onFailed", new Error("refused"), "The picture was lost"],
  ])("says what %s means and starts again on Try again", async (event, value, words) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await draw();
    await tell([tab("a")]);
    await act(async () => picture().events[event](value));
    expect(text()).toContain(words);
    expect(text()).not.toContain("t3");
    await act(async () => button("Try again").click());
    expect(world.pictures).toHaveLength(2);
    expect(world.pictures[0].stopped).toBe(true);
  });

  it("asks for an address on a blank tab, which may send no picture", async () => {
    await draw();
    await tell([tab("a", "about:blank", { navStatus: { _tag: "Idle" } })]);
    await act(async () => picture().events.onConnectedChange(true));
    expect(text()).toContain("Type an address above");
    expect(text()).not.toContain("Starting the browser");
  });

  it("says a closed tab is closed", async () => {
    await draw();
    await tell([tab("a")]);
    await act(async () => picture().events.onGone());
    expect(text()).toContain("This tab is closed");
  });
});

describe("who holds the tab", () => {
  it("takes one nobody holds", async () => {
    await draw();
    await tell([tab("a")]);
    await control("unclaimed");
    expect(picture().sent).toEqual([{ type: "takeControl" }]);
  });

  it("never takes an agent's by itself: it says who has it, and takes over when asked", async () => {
    await shown("agent");
    expect(picture().sent).toEqual([]);
    expect(text()).toContain("Quill is using this tab");
    expect($<HTMLInputElement>('input[aria-label="Address"]').readOnly).toBe(true);
    await act(async () => button("Take over").click());
    expect(picture().sent).toEqual([{ type: "takeControl" }]);
  });

  it("only says another view has it", async () => {
    await shown("another-viewer");
    expect(text()).toContain("in use in another view");
    expect(button("Take over")).toBeUndefined();
  });
});

describe("the person's hand", () => {
  const box = () => vi.spyOn($("canvas"), "getBoundingClientRect").mockReturnValue({ left: 100, top: 50, width: 200, height: 150 } as DOMRect);
  const mouse = (on: EventTarget, type: string, init: MouseEventInit) => act(async () => void on.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init })));

  it("sends the mouse as the page's own pixels, on a picture the canvas has scaled", async () => {
    await shown();
    box();
    await mouse($("canvas"), "mousedown", { clientX: 150, clientY: 100, button: 0, buttons: 1, detail: 1 });
    await mouse(window, "mouseup", { clientX: 250, clientY: 125, button: 0, buttons: 0, detail: 1 });
    expect(picture().sent).toEqual([
      expect.objectContaining({ type: "mouse", action: "down", x: 100, y: 100, button: "left", clickCount: 1 }),
      expect.objectContaining({ type: "mouse", action: "up", x: 300, y: 150 }),
    ]);
    expect(document.activeElement).toBe($("textarea"));
  });

  it("sends one move a frame, and the wheel's turns added up", async () => {
    await shown();
    box();
    // The frames are the test's to run.
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => frames.push(run));
    await mouse($("canvas"), "mousemove", { clientX: 110, clientY: 60 });
    await mouse($("canvas"), "mousemove", { clientX: 150, clientY: 100 });
    const wheel = (deltaY: number) => act(async () => void $("canvas").dispatchEvent(Object.assign(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY }), { clientX: 150, clientY: 100 })));
    await wheel(10);
    await wheel(15);
    await act(async () => frames.splice(0).forEach((run) => run(0)));
    vi.unstubAllGlobals();
    expect(picture().sent).toEqual([expect.objectContaining({ type: "mouse", action: "move", x: 100, y: 100 }), expect.objectContaining({ type: "wheel", deltaY: 25 })]);
  });

  it("sends keys and pasted text to the page and nowhere else, Enter as a line break", async () => {
    await shown();
    const heard = vi.fn();
    document.addEventListener("keydown", heard);
    const sink = $("textarea");
    await act(async () => sink.focus());
    expect((await press(sink, "keydown", { key: "a", code: "KeyA" })).defaultPrevented).toBe(true);
    await press(sink, "keyup", { key: "a", code: "KeyA" });
    await press(sink, "keydown", { key: "Enter", code: "Enter" });
    expect((await press(sink, "keydown", { key: "v", code: "KeyV", ctrlKey: true })).defaultPrevented).toBe(false);
    await act(async () => void sink.dispatchEvent(Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => "pasted" } })));
    expect(picture().sent).toEqual([
      expect.objectContaining({ type: "key", action: "down", key: "a", text: "a" }),
      expect.objectContaining({ type: "key", action: "up", key: "a" }),
      expect.objectContaining({ type: "key", action: "down", key: "Enter", text: "\r" }),
      { type: "text", text: "pasted" },
    ]);
    expect(heard).not.toHaveBeenCalled();
    document.removeEventListener("keydown", heard);
  });

  it("is left by Shift+Escape, which the page never gets, with the keys still down let go", async () => {
    await shown();
    const sink = $("textarea");
    await act(async () => sink.focus());
    expect(text()).toContain("Shift+Escape to leave the page");
    await press(sink, "keydown", { key: "Shift", code: "ShiftLeft", shiftKey: true });
    await press(sink, "keydown", { key: "Escape", code: "Escape", shiftKey: true });
    expect(picture().sent.map((input) => `${input.action} ${input.key}`)).toEqual(["down Shift", "up Shift"]);
    expect(document.activeElement).toBe($("[data-page]"));
    // And back in by keyboard.
    await press($("[data-page]"), "keydown", { key: "Enter" });
    expect(document.activeElement).toBe(sink);
  });
});

describe("a moving page left unseen", () => {
  const frames = (count: number) =>
    act(async () => {
      for (let i = 0; i < count; i += 1) picture().events.onFrame(new ArrayBuffer(1));
    });

  it("sleeps 30 s after it went out of sight, shows as asleep, and opens again where it was when looked at", async () => {
    vi.useFakeTimers();
    try {
      await shown("you", [tab("a", "http://localhost:4291/moving", { viewport: { _tag: "freeform", width: 1470, height: 956 }, profileId: "work" })]);
      await frames(5);
      await draw("quill", false);
      await act(async () => void vi.advanceTimersByTime(29_000));
      expect(world.calls).toEqual([]);
      await act(async () => void vi.advanceTimersByTime(1_000));
      expect(world.calls).toEqual([["preview.close", { threadId: "t-quill", tabId: "a" }]]);
      // The engine says it closed: the tab stays in the strip, asleep.
      await tell([]);
      expect($("[data-tab-sleeping]")).not.toBeNull();
      expect($("[data-tab-asleep]").textContent).toContain("Asleep");
      expect(text()).toContain("Title a");
      await draw("quill", true);
      expect(world.opened).toEqual([{ threadId: "t-quill", url: "http://localhost:4291/moving", viewport: { _tag: "freeform", width: 1470, height: 956 }, profileId: "work" }]);
      expect($("[data-tab-sleeping]")).toBeNull();
      expect(picture().target.tabId).toBe("new1");
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves awake a page the person typed into, and one an agent drives", async () => {
    vi.useFakeTimers();
    try {
      await shown();
      await frames(5);
      await press($("[data-page-keys]"), "keydown", { key: "a", code: "KeyA", keyCode: 65 });
      await draw("quill", false);
      await act(async () => void vi.advanceTimersByTime(120_000));
      await draw("quill", true);
      await control("agent");
      await frames(5);
      await draw("quill", false);
      await act(async () => void vi.advanceTimersByTime(120_000));
      expect(world.calls).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a still page and an agent's tab awake", async () => {
    vi.useFakeTimers();
    try {
      await shown("you", [tab("a"), tab("b", "https://example.com/agent", { automationOwner: "agent-1" })]);
      await draw("quill", false);
      await act(async () => void vi.advanceTimersByTime(120_000));
      await act(async () => void button("Title b").click());
      await draw("quill", true);
      await frames(5);
      await draw("quill", false);
      await act(async () => void vi.advanceTimersByTime(120_000));
      expect(world.calls).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("out of sight", () => {
  it("lets the tab go and takes no frames, then takes it up again", async () => {
    await shown();
    await draw("quill", false);
    expect(picture().sent).toEqual([{ type: "releaseControl" }]);
    expect(picture().paused.at(-1)).toBe(true);
    await control("unclaimed");
    expect(picture().sent).toHaveLength(1);
    await draw("quill", true);
    expect(picture().paused.at(-1)).toBe(false);
    expect(picture().sent.at(-1)).toEqual({ type: "takeControl" });
    expect(world.pictures).toHaveLength(1);
  });

  it("pauses while the window is hidden", async () => {
    await shown();
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(picture().paused.at(-1)).toBe(true);
    state.mockReturnValue("visible");
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(picture().paused.at(-1)).toBe(false);
  });
});

describe("the size of picture asked for", () => {
  it("follows the screen's pixels: a window taken to a sharper screen asks for more", async () => {
    vi.useFakeTimers();
    try {
      const changes = new Set<() => void>();
      vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: true, addEventListener: (_: string, heard: () => void) => changes.add(heard), removeEventListener: (_: string, heard: () => void) => changes.delete(heard) }) as unknown as MediaQueryList);
      await shown();
      // A page larger than its place: drawn at 800 × 600, half the size it has.
      await act(async () => picture().events.onViewport({ width: 1600, height: 1200 }));
      await act(async () => void vi.advanceTimersByTime(400));
      // Twice what is drawn, so that the half the engine sends while the page moves is what is drawn.
      expect(picture().caps.at(-1)).toEqual([1600, 1216]);
      const before = picture().caps.length;
      vi.stubGlobal("devicePixelRatio", 2);
      await act(async () => changes.forEach((heard) => heard()));
      await act(async () => void vi.advanceTimersByTime(400));
      expect(picture().caps).toHaveLength(before + 1);
      // Drawn at all the engine renders (3200 × 2400): twice that, so that no frame is ever shrunk.
      expect(picture().caps.at(-1)).toEqual([6400, 4800]);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});

describe("from one chat to the next", () => {
  it("stops the old picture, none of its frames painted on the new one", async () => {
    await shown();
    const old = picture();
    const canvas = $("canvas");
    await draw("wren");
    await tell([{ ...tab("b"), threadId: "t-wren" }], "t-wren");
    expect(old.stopped).toBe(true);
    expect(picture().target).toMatchObject({ threadId: "t-wren", tabId: "b" });
    world.painted.length = 0;
    await act(async () => old.events.onFrame(new ArrayBuffer(1)));
    expect(world.painted).toEqual([]);
    expect($("canvas")).not.toBe(canvas);
    await act(async () => picture().events.onFrame(new ArrayBuffer(1)));
    expect(world.painted).toEqual([$("canvas")]);
  });
});

describe("the tabs and the address", () => {
  it("keeps the person's tab when an agent asks for another to be seen, and marks that one", async () => {
    await shown();
    await tell([tab("a"), tab("b", "https://example.com/other", { reveal: true, automationOwner: "agent" })]);
    expect($('[role="tab"][aria-selected="true"]').dataset.tab).toBe("a");
    expect($('[data-tab="b"]').textContent).toContain("The agent asks you to look");
    await act(async () => $('[data-tab="b"]').click());
    expect($('[data-tab="b"]').textContent).not.toContain("asks you to look");
    expect(picture().target.tabId).toBe("b");
  });

  it("moves between tabs with the arrows and closes one with Delete", async () => {
    await shown("you", [tab("a"), tab("b")]);
    const current = () => $('[role="tab"][aria-selected="true"]').dataset.tab;
    await press($(`[data-tab="${current()}"]`), "keydown", { key: "Home" });
    expect(current()).toBe("a");
    await press($('[data-tab="a"]'), "keydown", { key: "ArrowRight" });
    expect(current()).toBe("b");
    await press($('[data-tab="b"]'), "keydown", { key: "Delete" });
    expect(host.querySelectorAll('[role="tab"]')).toHaveLength(1);
    expect(current()).toBe("a");
  });

  it("goes where the field says, and says when that is no address it opens", async () => {
    await shown();
    const field = $<HTMLInputElement>('input[aria-label="Address"]');
    expect(field.value).toBe("https://example.com/docs");
    await typeInto(field, "file:///C:/secret.txt");
    await submit(field);
    expect(text()).toContain("Only web addresses open here");
    expect(picture().sent).toEqual([]);
    await typeInto(field, "localhost:5173");
    await submit(field);
    expect(picture().sent).toEqual([{ type: "navigate", url: "http://localhost:5173/" }]);
    await act(async () => button("Back").click());
    await act(async () => button("Reload").click());
    expect(picture().sent.slice(1)).toEqual([{ type: "history", delta: -1 }, { type: "reload" }]);
    expect(button("Forward").disabled).toBe(true);
  });

  it("opens a tab on an address typed where there is none", async () => {
    await draw();
    await tell([]);
    const field = $<HTMLInputElement>('input[aria-label="Address"]');
    await typeInto(field, "example.com");
    await submit(field);
    expect(world.opened).toEqual([{ threadId: "t-quill", url: "https://example.com/" }]);
  });
});

describe("what a page asks", () => {
  it("is signed with its site, and keeps nothing typed into a sign-in", async () => {
    await shown();
    await control("you", { dialog: { type: "auth", message: "Sign in to dummyPlane", defaultValue: "", authChallengeId: "c1" } });
    expect($('[role="alertdialog"]').getAttribute("aria-label")).toBe("example.com asks you to sign in");
    expect(text()).not.toContain("Sign in to dummyPlane");
    await typeInto($<HTMLInputElement>('input[aria-label="Username"]'), "me");
    await typeInto($<HTMLInputElement>('input[aria-label="Password"]'), "secret");
    await act(async () => button("Sign in").click());
    expect(picture().sent).toEqual([{ type: "dialog", accept: true, authChallengeId: "c1", username: "me", password: "secret" }]);
    expect($<HTMLInputElement>('input[aria-label="Password"]').value).toBe("");
  });

  it("shows an alert's words as text under its site's name", async () => {
    await shown();
    await control("you", { dialog: { type: "alert", message: "<b>Saved</b>", defaultValue: "", dialogId: "d1" } });
    expect($('[role="alertdialog"]').textContent).toContain("example.com says<b>Saved</b>");
    await act(async () => button("OK").click());
    expect(picture().sent).toEqual([{ type: "dialog", accept: true }]);
  });

  it("answers a page's list", async () => {
    await shown();
    await act(async () => picture().events.onSelectMenu({ id: "m", options: [{ label: "One", disabled: false }, { label: "Two", disabled: false }], selectedIndex: 0, x: 10, y: 10, width: 80, height: 20 }));
    await act(async () => button("Two").click());
    expect(picture().sent).toEqual([{ type: "selectMenu", id: "m", index: 1 }]);
    expect(host.querySelector('[role="listbox"]')).toBeNull();
  });

  it("gives a file the person picks, or none", async () => {
    await shown();
    const chooser = { multiple: false, accept: "", uploadUrl: "u", credentials: false };
    await act(async () => picture().events.onFileChooser(chooser));
    expect(text()).toContain("The page asks for a file");
    await act(async () => button("Cancel").click());
    expect(world.upload).toHaveBeenCalledWith(chooser, []);
  });
});
