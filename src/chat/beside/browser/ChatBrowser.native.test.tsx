// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadTabs } from "@/engine/browser/tabs";

const world = vi.hoisted(() => ({
  native: true as boolean | null,
  agentsTabs: new Set<string>(),
  lockedTabs: new Set<string>(),
  dropped: new Map<string, number>(),
  left: new Set<string>(),
  silent: new Set<string>(),
  openedShown: [] as unknown[][],
  closedStore: null as null | { setState: (state: { byThread: Record<string, string> }) => void; getState: () => { byThread: Record<string, string> } },
  nativeFollowed: [] as { threadId: string; folder: string }[],
  engineFollowed: [] as string[],
  calls: [] as [string, ...unknown[]][],
  tell: null as ((tabs: object[]) => void) | null,
  shown: [] as { tabId: string; place: string; visible: boolean }[],
  guardStore: null as null | { setState: (state: { up: boolean; reason?: string }) => void },
  nativeOpened: [] as unknown[][],
  picked: [] as string[],
  picking: false,
  onAsks: null as ((asks: boolean) => void) | null,
}));
vi.mock("@/ipc/nativeBrowser", async (original) => ({
  ...(await original<object>()),
  nativePick: (tabId: string) => {
    world.picked.push(tabId);
    return new Promise(() => {});
  },
  nativePickCancel: async () => {},
  nativeOpenShown: async (...args: unknown[]) => {
    world.openedShown.push(args);
    return { tabId: "new" };
  },
  nativeOpen: async (...args: unknown[]) => {
    world.nativeOpened.push(args);
    return { tabId: "fresh" };
  },
}));

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/engine/link", () => ({
  engineLink: { link: { phase: "connected", generation: 1 }, connection: null, onChange: () => () => {}, want: () => {}, retryNow: () => {} },
}));
vi.mock("@/engine/workplace", () => ({ workplaceOf: async (cwd: string) => ({ project: "D:/proj", worktree: cwd }) }));
vi.mock("@/engine/browser/backend", () => ({ useNativeBackend: () => world.native }));
vi.mock("@/engine/browser/native", async () => {
  const { applyList, noTabs } = await import("@/engine/browser/tabs");
  const { createStore } = await import("zustand");
  return {
    inAgentsProfile: (tabId: string) => world.agentsTabs?.has(tabId) ?? false,
    inLockedTab: (tabId: string) => world.lockedTabs?.has(tabId) ?? false,
    lockLeftIn: (tabId: string) => world.left?.has(tabId) ?? false,
    frameSilentIn: (tabId: string) => world.silent?.has(tabId) ?? false,
    popupsDroppedOf: (tabId: string) => world.dropped?.get(tabId) ?? 0,
    nativeClosedStore: (world.closedStore = createStore<{ byThread: Record<string, string> }>(() => ({ byThread: {} }))),
    forgetNativeClosed: (threadId: string) => {
      const { [threadId]: _gone, ...rest } = world.closedStore!.getState().byThread;
      world.closedStore!.setState({ byThread: rest });
    },
    nativeProxyStore: (world.guardStore = createStore<{ up: boolean; reason?: string }>(() => ({ up: true }))),
    followNativeBrowser: (threadId: string, folder: string, onState: (state: unknown) => void) => {
      world.nativeFollowed.push({ threadId, folder });
      let state = noTabs;
      let revision = 0;
      world.tell = (tabs) => {
        revision += 1;
        state = applyList(state, { sessions: tabs as never[], serverEpoch: "native", revision });
        onState(state as ThreadTabs);
      };
      return {
        state: () => state,
        open: async (what: { url?: string }) => void world.calls.push(["open", what.url]),
        resize: async () => {},
        close: async (tabId: string) => void world.calls.push(["close", tabId]),
        select: () => {},
        navigate: async (tabId: string, url: string) => void world.calls.push(["navigate", tabId, url]),
        history: async (tabId: string, action: string) => void world.calls.push(["history", tabId, action]),
        stop: () => {},
      };
    },
  };
});
vi.mock("@/engine/browser/live", () => ({
  followBrowser: (threadId: string) => {
    world.engineFollowed.push(threadId);
    return { state: () => ({}), open: async () => ({}), resize: async () => {}, close: async () => {}, select: () => {}, stop: () => {} };
  },
  openPicture: () => ({ send: () => false, setPaused: () => {}, setFrameCap: () => true, stop: () => {} }),
  downloadFile: vi.fn(),
  uploadFiles: vi.fn(),
}));
vi.mock("./NativeView", () => ({
  NativeView: (props: { tab: { tabId: string }; place: string; visible: boolean; picking?: boolean; onAsks?: (asks: boolean) => void }) => {
    world.picking = props.picking === true;
    world.onAsks = props.onAsks ?? null;
    world.shown.push({ tabId: props.tab.tabId, place: props.place, visible: props.visible });
    return <div data-native-view={props.tab.tabId} />;
  },
}));

import { TooltipProvider } from "@/components/ui/tooltip";
import { canvasStore } from "@/canvas/canvasStore";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { ChatBrowser } from "./ChatBrowser";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const chat: NodeRecord = {
  workspaceId: "w",
  kind: "terminal",
  payload: { title: "Quill", name: "Quill", agent: "claude", cwd: "/work/example-project", shell: "default", command: "", engine: { threadId: "t-quill", model: "claude-sonnet-5-5" } },
};
const tab = (tabId: string, extra: object = {}) => ({
  threadId: "t-quill",
  tabId,
  navStatus: { _tag: "Success", url: "https://example.com/docs", title: `Title ${tabId}` },
  canGoBack: true,
  canGoForward: true,
  runtime: "desktop",
  updatedAt: "1",
  ...extra,
});

let root: Root;
let host: HTMLDivElement;
const draw = (place: "pane" | "node" = "pane") =>
  act(async () =>
    root.render(
      <TooltipProvider>
        <ChatBrowser nodeId="quill" place={place} />
      </TooltipProvider>,
    ),
  );
const button = (name: string) => [...document.body.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === name)!;

beforeEach(() => {
  world.native = true;
  world.agentsTabs.clear();
  world.lockedTabs.clear();
  world.dropped.clear();
  world.left.clear();
  world.silent.clear();
  world.openedShown = [];
  world.closedStore?.setState({ byThread: {} });
  world.nativeOpened = [];
  world.picked = [];
  canvasStore.setState((s) => ({ view: { ...s.view, zoom: 1 } }));
  world.nativeFollowed = [];
  world.engineFollowed = [];
  world.calls = [];
  world.shown = [];
  world.guardStore?.setState({ up: true });
  nodesStore.setState({ nodes: { quill: chat } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("which browser the pane follows", () => {
  it("follows the app's own tabs, in the project's folder, when the built-in browser is on", async () => {
    await draw();
    await act(async () => void 0);
    expect(world.nativeFollowed).toEqual([{ threadId: "t-quill", folder: "D:/proj" }]);
    expect(world.engineFollowed).toEqual([]);
  });

  it("follows the engine's when it is off", async () => {
    world.native = false;
    await draw();
    expect(world.engineFollowed).toEqual(["t-quill"]);
    expect(world.nativeFollowed).toEqual([]);
  });

  it("closes the engine's tabs left from before the switch, and opens their addresses only on the person's click (T3-1)", async () => {
    const { engineLink } = await import("@/engine/link");
    const engine: [string, object][] = [];
    (engineLink as { connection: unknown }).connection = {
      call: async (method: string, params: object) => {
        engine.push([method, params]);
        return method === "preview.list" ? { sessions: [{ threadId: "t-quill", tabId: "old", navStatus: { url: "https://example.com/left" } }] } : undefined;
      },
    };
    try {
      await draw();
      await act(async () => void 0);
      await vi.waitFor(() => expect(engine.map(([method]) => method)).toEqual(["preview.list", "preview.close"]));
      expect(engine[1][1]).toEqual({ threadId: "t-quill", tabId: "old" });
      // Nothing loads by itself in the person's profile: the address is offered.
      await vi.waitFor(() => expect(host.textContent).toContain("asks to open https://example.com/left"));
      expect(world.nativeOpened).toEqual([]);
      const open = [...host.querySelectorAll("button")].find((b) => b.textContent === "Open")!;
      await act(async () => open.click());
      await vi.waitFor(() => expect(world.nativeOpened).toEqual([["t-quill", "D:/proj", "https://example.com/left", false]]));
      expect(host.textContent).not.toContain("asks to open https://example.com/left");
    } finally {
      (engineLink as { connection: unknown }).connection = null;
    }
  });

  it("follows neither until the app has answered", async () => {
    world.native = null;
    await draw();
    expect(world.engineFollowed).toEqual([]);
    expect(world.nativeFollowed).toEqual([]);
  });
});

describe("the pane with the built-in browser", () => {
  const withTab = async (place: "pane" | "node" = "pane") => {
    await draw(place);
    await act(async () => void 0);
    await act(async () => world.tell!([tab("a")]));
  };

  it("shows the native page for the tab, and tells it its place", async () => {
    await withTab("node");
    expect(host.querySelector("[data-native-view='a']")).not.toBeNull();
    expect(world.shown[world.shown.length - 1]).toMatchObject({ tabId: "a", place: "node", visible: true });
  });

  it("sends an address, back, forward and reload to the tab", async () => {
    await withTab();
    const field = host.querySelector<HTMLInputElement>("input[aria-label='Address']")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "example.org");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => void field.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await act(async () => button("Back").click());
    await act(async () => button("Forward").click());
    await act(async () => button("Reload").click());
    expect(world.calls).toEqual([
      ["navigate", "a", "https://example.org/"],
      ["history", "a", "back"],
      ["history", "a", "forward"],
      ["history", "a", "reload"],
    ]);
  });

  it("says plainly when the guard has stopped", async () => {
    world.guardStore!.setState({ up: false });
    await withTab();
    expect(host.textContent).toContain("The browser's guard stopped: pages are cut off until it restarts");
    expect(host.querySelector("[data-guard-down]")).not.toBeNull();
    expect(host.querySelector("[data-native-view='a']")).toBeNull();
    await act(async () => world.guardStore!.setState({ up: true }));
    expect(host.querySelector("[data-guard-down]")).toBeNull();
    expect(host.querySelector("[data-native-view='a']")).not.toBeNull();
  });

  it("says plainly that a proxy script cannot be followed", async () => {
    world.guardStore!.setState({ up: true, reason: "pac" });
    await withTab();
    expect(host.textContent).toContain("cannot follow");
    expect(host.querySelector("[data-native-view='a']")).not.toBeNull();
  });

  it("says on a tab of the agents' own browser that agents use what is signed in there", async () => {
    await withTab();
    expect(host.textContent).not.toContain("agents can use");
    world.agentsTabs.add("a");
    await act(async () => world.tell!([tab("a", { title: "again" })]));
    expect(host.textContent).toContain("Anything you sign in to in this tab, agents can use");
  });

  it("says in one quiet line that passkeys, print and payment are off in a tab an agent works in, with a way to a new tab", async () => {
    await withTab();
    expect(host.textContent).not.toContain("because an agent works in it");
    world.lockedTabs.add("a");
    await act(async () => world.tell!([tab("a", { title: "again" })]));
    expect(host.textContent).toContain("Passkeys, Windows Hello, print and payment are off in this tab because an agent works in it.");
    expect(host.textContent).toContain("Pop-ups open as separate tabs, so a sign-in in a pop-up does not work here.");
    const line = host.querySelector("[data-problem='info']");
    expect(line?.getAttribute("role")).toBe("status");
    const open = [...host.querySelectorAll("button")].find((b) => b.textContent === "Open in a new tab")!;
    await act(async () => open.click());
    // A tab of the person's own, at the same page: not the agent's, nor an address the person typed.
    await vi.waitFor(() => expect(world.openedShown).toEqual([["t-quill", "D:/proj", "https://example.com/docs"]]));
    expect(world.nativeOpened).toEqual([]);
  });

  it("offers no new tab of the person's on a tab an agent works in on its own: its address is the agent's", async () => {
    await withTab();
    world.lockedTabs.add("robot");
    await act(async () => world.tell!([tab("a"), tab("robot", { runtime: "server", automationOwner: "t-quill", reveal: true })]));
    const robot = [...host.querySelectorAll("[role='tab'], button")].find((b) => b.textContent?.includes("Title robot"));
    if (robot) await act(async () => (robot as HTMLElement).click());
    await vi.waitFor(() => expect(host.textContent).toContain("because an agent works in it"));
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Open in a new tab")).toBe(false);
    // In the agents' own browser too.
    world.lockedTabs.add("a");
    world.agentsTabs.add("a");
    world.lockedTabs.delete("robot");
    const own = [...host.querySelectorAll("[role='tab'], button")].find((b) => b.textContent?.includes("Title a"));
    if (own) await act(async () => (own as HTMLElement).click());
    await act(async () => world.tell!([tab("a", { title: "Title a" }), tab("robot", { runtime: "server", automationOwner: "t-quill", reveal: true })]));
    expect(host.textContent).toContain("because an agent works in it");
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Open in a new tab")).toBe(false);
  });

  it("says when an agent's lock may have left something in the page, with a reload", async () => {
    await withTab();
    expect(host.textContent).not.toContain("yours alone again");
    world.left.add("a");
    await act(async () => world.tell!([tab("a", { title: "again" })]));
    expect(host.textContent).toContain("An agent could not work in this tab, so it is yours alone again");
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === "Reload")).toBe(true);
    world.left.clear();
    world.silent.add("a");
    await act(async () => world.tell!([tab("a", { title: "silent" })]));
    expect(host.textContent).not.toContain("yours alone again");
    expect(host.textContent).toContain("Agents get nothing more of this page until you reload it");
  });

  it("says when the page asked for windows that were not opened", async () => {
    await withTab();
    expect(host.textContent).not.toContain("were not opened");
    world.dropped.set("a", 4);
    await act(async () => world.tell!([tab("a", { title: "again" })]));
    expect(host.textContent).toContain("This page asked to open 4 windows without a click, or too many at once: they were not opened");
  });

  it("says why the app closed a tab by itself, until the person has read it", async () => {
    await withTab();
    await act(async () => world.closedStore!.setState({ byThread: { "t-quill": "lockGone" } }));
    expect(host.textContent).toContain("its passkey lock no longer answered");
    const ok = [...host.querySelectorAll("button")].find((b) => b.textContent === "OK")!;
    await act(async () => ok.click());
    expect(host.textContent).not.toContain("its passkey lock no longer answered");
    await act(async () => world.closedStore!.setState({ byThread: { "t-quill": "pageFailed" } }));
    expect(host.textContent).toContain("its page stopped while its passkey lock was on");
    await act(async () => world.closedStore!.setState({ byThread: { "t-quill": "frameHeld" } }));
    expect(host.textContent).toContain("a part of its page did not get its passkey lock in time");
  });

  it("does not put a tab an agent opened in front of the person", async () => {
    await withTab();
    await act(async () => world.tell!([tab("a"), tab("robot", { runtime: "server", automationOwner: "t-quill", reveal: false })]));
    expect(host.querySelector("[data-native-view='a']")).not.toBeNull();
    expect(host.querySelector("[data-native-view='robot']")).toBeNull();
  });
});

describe("the button that picks something in the page for the chat", () => {
  const pick = () => button("Pick an element for the chat");
  const why = () => pick().getAttribute("aria-disabled");
  const shown = async (extra: object = {}, place: "pane" | "node" = "pane") => {
    await draw(place);
    await act(async () => world.tell!([tab("a", extra)]));
  };

  it("begins it in the tab shown, stays pressed, and ends it", async () => {
    await shown();
    expect([why(), pick().getAttribute("aria-pressed")]).toEqual([null, "false"]);
    expect(world.picked).toEqual([]);
    await act(async () => pick().click());
    expect([world.picked, world.picking, pick().getAttribute("aria-pressed")]).toEqual([["a"], true, "true"]);
    await act(async () => pick().click());
    expect([world.picking, pick().getAttribute("aria-pressed")]).toEqual([false, "false"]);
  });

  const nothing = async () => {
    expect(why()).toBe("true");
    await act(async () => pick().click());
    expect(world.picked).toEqual([]);
  };
  it("does nothing in a tab an agent opened", async () => {
    await shown({ automationOwner: "t-quill" });
    await nothing();
  });
  it("does nothing in a tab locked for an agent, nor in the agents' own profile", async () => {
    world.lockedTabs.add("a");
    await shown();
    await nothing();
    world.lockedTabs.clear();
    world.agentsTabs.add("a");
    await act(async () => world.tell!([tab("a", { updatedAt: "2" })]));
    await nothing();
  });
  it("does nothing over a page that asks something or asks for a sign-in", async () => {
    await shown();
    await act(async () => world.onAsks!(true));
    await nothing();
    await act(async () => world.onAsks!(false));
    expect(why()).toBeNull();
  });
  it("does nothing in an empty tab, one that did not load, or one whose lock is not all gone", async () => {
    for (const navStatus of [{ _tag: "Idle", url: "about:blank" }, { _tag: "LoadFailed", url: "https://a.test/" }]) {
      await shown({ navStatus });
      await nothing();
    }
    world.left.add("a");
    await shown();
    await nothing();
  });
  it("works on the canvas at 100 % alone, where its page is live", async () => {
    await act(async () => canvasStore.setState((s) => ({ view: { ...s.view, zoom: 0.8 } })));
    await shown({}, "node");
    await nothing();
    await act(async () => canvasStore.setState((s) => ({ view: { ...s.view, zoom: 1 } })));
    expect(why()).toBeNull();
  });
  it("is not there where the built-in browser is not", async () => {
    world.native = false;
    await draw();
    expect(pick()).toBeUndefined();
  });
});
