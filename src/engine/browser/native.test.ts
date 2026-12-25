// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NativeBrowserEvent, NativeTab } from "@/ipc/nativeBrowser";
import { followNativeBrowser, forgetNativeClosed, inLockedTab, nativeClosedStore, nativeModeOf, nativeProxyStore, popupsDroppedOf, replayShortcut, toBrowserTab, watchNativeNews, type NativeApi } from "./native";
import { shownTabs, tabToOpen, tabsToShow, noTabs, type ThreadTabs } from "./tabs";

const tab = (over: Partial<NativeTab> = {}): NativeTab => ({
  tabId: "a",
  threadId: "t1",
  url: "https://example.com/",
  title: "Example",
  loading: false,
  canGoBack: false,
  canGoForward: false,
  openedByAgent: false,
  mode: "hidden",
  ...over,
});

describe("a native tab as the pane's tab", () => {
  it("maps loading, loaded and blank to the nav states", () => {
    expect(toBrowserTab(tab({ loading: true }), 1).navStatus).toEqual({ _tag: "Loading", url: "https://example.com/", title: "Example" });
    expect(toBrowserTab(tab(), 1).navStatus).toEqual({ _tag: "Success", url: "https://example.com/", title: "Example" });
    expect(toBrowserTab(tab({ url: "about:blank", title: "" }), 1).navStatus).toEqual({ _tag: "Idle", url: "about:blank" });
    expect(toBrowserTab(tab({ url: "", title: "" }), 1).navStatus._tag).toBe("Idle");
  });

  it("carries the history buttons and the opener", () => {
    const mapped = toBrowserTab(tab({ canGoBack: true, canGoForward: true, openerTabId: "p" }), 1);
    expect(mapped).toMatchObject({ canGoBack: true, canGoForward: true, openerTabId: "p", tabId: "a", threadId: "t1" });
    expect(toBrowserTab(tab(), 1).openerTabId).toBeUndefined();
  });

  it("marks a tab an agent opened as the engine marks one: an owner, in the background, never put in front", () => {
    const person = toBrowserTab(tab(), 1);
    const agent = toBrowserTab(tab({ openedByAgent: true }), 1);
    expect(person.automationOwner).toBeUndefined();
    expect(agent.automationOwner).toBe("t1");
    expect(agent.runtime).toBe("server");
    expect(person.runtime).toBe("desktop");
  });

  it("keeps the view's mode for the view that draws it", () => {
    toBrowserTab(tab({ tabId: "m", mode: "parked" }), 1);
    expect(nativeModeOf("m")).toBe("parked");
    expect(nativeModeOf("unknown")).toBe("hidden");
  });

  it("keeps what the pane says of a tab: locked, and the windows its page asked for that were not opened", () => {
    toBrowserTab(tab({ tabId: "l", locked: true, popupsDropped: 2 }), 1);
    expect(inLockedTab("l")).toBe(true);
    expect(popupsDroppedOf("l")).toBe(2);
    toBrowserTab(tab({ tabId: "l" }), 2);
    expect(inLockedTab("l")).toBe(false);
    expect(popupsDroppedOf("l")).toBe(0);
  });

  it("orders by what was heard: a later stamp is newer as text", () => {
    expect(toBrowserTab(tab(), 9).updatedAt < toBrowserTab(tab(), 10).updatedAt).toBe(true);
  });
});

/** A fake app: its tab list, and a way to tell news. */
function app(tabs: NativeTab[] = []) {
  let hear: ((event: NativeBrowserEvent) => void) | null = null;
  const unlisten = vi.fn();
  const calls: [string, ...unknown[]][] = [];
  const api: NativeApi = {
    tabs: async (threadId) => {
      calls.push(["tabs", threadId]);
      return tabs;
    },
    open: async (threadId, folder, url) => {
      calls.push(["open", threadId, folder, url]);
      return tab({ tabId: "new", url: url ?? "about:blank", title: "" });
    },
    close: async (tabId) => void calls.push(["close", tabId]),
    navigate: async (tabId, url) => void calls.push(["navigate", tabId, url]),
    history: async (tabId, action) => void calls.push(["history", tabId, action]),
    listen: async (f) => {
      hear = f;
      return unlisten;
    },
  };
  return { api, calls, unlisten, tell: (event: NativeBrowserEvent) => hear?.(event) };
}
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("following a chat's native tabs", () => {
  afterEach(() => nativeProxyStore.setState({ up: true, reason: undefined }));

  it("lists the chat's tabs once, and marks the list read", async () => {
    const fake = app([tab(), tab({ tabId: "b" })]);
    const seen: ThreadTabs[] = [];
    const browser = followNativeBrowser("t1", "D:/p", (s) => seen.push(s), fake.api);
    await flush();
    expect(fake.calls).toContainEqual(["tabs", "t1"]);
    expect(browser.state().listed).toBe(true);
    expect(Object.keys(browser.state().tabs).sort()).toEqual(["a", "b"]);
    expect(seen.length).toBeGreaterThan(0);
    browser.stop();
  });

  it("says the list is read even when the app cannot list", async () => {
    const fake = app();
    fake.api.tabs = async () => Promise.reject(new Error("no host"));
    const browser = followNativeBrowser("t1", "D:/p", () => {}, fake.api);
    await flush();
    expect(browser.state().listed).toBe(true);
    expect(shownTabs(browser.state())).toEqual([]);
    browser.stop();
  });

  it("follows a tab's news, and ignores another chat's", async () => {
    const fake = app([tab()]);
    const browser = followNativeBrowser("t1", "D:/p", () => {}, fake.api);
    await flush();
    fake.tell({ kind: "tab", tab: tab({ title: "Second", loading: true }) });
    expect(browser.state().tabs.a.navStatus).toMatchObject({ _tag: "Loading", title: "Second" });
    fake.tell({ kind: "tab", tab: tab({ tabId: "x", threadId: "other" }) });
    expect(browser.state().tabs.x).toBeUndefined();
    fake.tell({ kind: "closed", tabId: "a", threadId: "other" });
    expect(browser.state().tabs.a).toBeDefined();
    fake.tell({ kind: "closed", tabId: "a", threadId: "t1" });
    expect(browser.state().tabs.a).toBeUndefined();
    browser.stop();
  });

  it("keeps why the app closed a tab by itself, for its chat, until it is read", async () => {
    const fake = app([tab()]);
    const browser = followNativeBrowser("t1", "D:/p", () => {}, fake.api);
    await flush();
    fake.tell({ kind: "closed", tabId: "a", threadId: "t1", reason: "lockGone" });
    expect(browser.state().tabs.a).toBeUndefined();
    expect(nativeClosedStore.getState().byThread.t1).toBe("lockGone");
    forgetNativeClosed("t1");
    expect(nativeClosedStore.getState().byThread.t1).toBeUndefined();
    // A tab the person or an agent closed says nothing.
    fake.tell({ kind: "tab", tab: tab({ tabId: "b" }) });
    fake.tell({ kind: "closed", tabId: "b", threadId: "t1" });
    expect(nativeClosedStore.getState().byThread.t1).toBeUndefined();
    browser.stop();
  });

  it("is not overwritten by a list that was on its way while news came", async () => {
    const fake = app([tab({ title: "old" })]);
    const slow = fake.api.tabs;
    let release: () => void = () => {};
    fake.api.tabs = async (id) => {
      await new Promise<void>((resolve) => (release = resolve));
      return slow(id);
    };
    const browser = followNativeBrowser("t1", "D:/p", () => {}, fake.api);
    await flush();
    fake.tell({ kind: "tab", tab: tab({ title: "newer" }) });
    release();
    await flush();
    expect(browser.state().tabs.a.navStatus.title).toBe("newer");
    browser.stop();
  });

  it("puts a tab the person's page opened in front, and one an agent opened in the background", async () => {
    const fake = app([tab()]);
    const states: ThreadTabs[] = [];
    const browser = followNativeBrowser("t1", "D:/p", (s) => states.push(s), fake.api);
    await flush();
    expect(browser.state().activeTabId).toBe("a");
    fake.tell({ kind: "tab", tab: tab({ tabId: "pop", openerTabId: "a" }) });
    expect(browser.state().activeTabId).toBe("pop");
    fake.tell({ kind: "tab", tab: tab({ tabId: "robot", openedByAgent: true }) });
    expect(browser.state().activeTabId).toBe("pop");
    // an agent's tab asks to be seen: the pane marks it, never switches to it
    const before = states[states.length - 2];
    expect(tabsToShow(before, browser.state(), true)).toContain("robot");
    expect(tabToOpen(browser.state(), null)?.tabId).toBe("pop");
    browser.stop();
  });

  it("opens in the project's folder and makes the tab the shown one", async () => {
    const fake = app();
    const browser = followNativeBrowser("t1", "D:/proj", () => {}, fake.api);
    await flush();
    const opened = await browser.open({ url: "https://a.test/" });
    expect(fake.calls).toContainEqual(["open", "t1", "D:/proj", "https://a.test/"]);
    expect(opened.tabId).toBe("new");
    expect(browser.state().activeTabId).toBe("new");
    browser.stop();
  });

  it("goes somewhere, back, forward and reload through the app", async () => {
    const fake = app([tab()]);
    const browser = followNativeBrowser("t1", "D:/p", () => {}, fake.api) as ReturnType<typeof followNativeBrowser>;
    await browser.navigate("a", "https://b.test/");
    await browser.history("a", "back");
    await browser.history("a", "forward");
    await browser.history("a", "reload");
    expect(fake.calls.filter(([what]) => what === "navigate" || what === "history")).toEqual([
      ["navigate", "a", "https://b.test/"],
      ["history", "a", "back"],
      ["history", "a", "forward"],
      ["history", "a", "reload"],
    ]);
    browser.stop();
  });

  it("closes a tab, and gives it back when the app cannot", async () => {
    const fake = app([tab()]);
    const browser = followNativeBrowser("t1", "D:/p", () => {}, fake.api);
    await flush();
    await browser.close("a");
    expect(browser.state().closing.has("a")).toBe(true);
    fake.api.close = async () => Promise.reject(new Error("no"));
    const other = followNativeBrowser("t1", "D:/p", () => {}, { ...fake.api, close: async () => Promise.reject(new Error("no")) });
    await flush();
    await expect(other.close("a")).rejects.toThrow("no");
    expect(other.state().closing.has("a")).toBe(false);
    browser.stop();
    other.stop();
  });

  it("asks for no size: the page takes its place's", async () => {
    const browser = followNativeBrowser("t1", "D:/p", () => {}, app().api);
    await expect(browser.resize("a", { _tag: "fill" })).resolves.toBeUndefined();
    browser.stop();
  });

  it("stops listening, and tells nothing after stop", async () => {
    const fake = app([tab()]);
    const seen = vi.fn();
    const browser = followNativeBrowser("t1", "D:/p", seen, fake.api);
    await flush();
    browser.stop();
    const count = seen.mock.calls.length;
    fake.tell({ kind: "tab", tab: tab({ title: "later" }) });
    expect(seen.mock.calls.length).toBe(count);
    expect(fake.unlisten).toHaveBeenCalled();
  });

  it("selects a tab", async () => {
    const fake = app([tab(), tab({ tabId: "b" })]);
    const browser = followNativeBrowser("t1", "D:/p", () => {}, fake.api);
    await flush();
    browser.select("b");
    expect(browser.state().activeTabId).toBe("b");
    browser.stop();
  });
});

describe("what is not a tab's own", () => {
  afterEach(() => nativeProxyStore.setState({ up: true, reason: undefined }));

  it("replays a shortcut as a key on the document", () => {
    const keys: KeyboardEvent[] = [];
    document.addEventListener("keydown", (event) => keys.push(event), { once: true });
    replayShortcut({ kind: "shortcut", tabId: "a", threadId: "t1", key: "k", ctrl: true, shift: false, alt: true });
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ key: "k", ctrlKey: true, shiftKey: false, altKey: true });
    expect(keys[0].bubbles).toBe(true);
  });

  it("follows the guard proxy, once for all views", async () => {
    const fake = app();
    const one = watchNativeNews(fake.api.listen);
    const two = watchNativeNews(fake.api.listen);
    await flush();
    fake.tell({ kind: "proxy", up: false, reason: "port taken" });
    expect(nativeProxyStore.getState()).toMatchObject({ up: false, reason: "port taken" });
    fake.tell({ kind: "proxy", up: true });
    expect(nativeProxyStore.getState()).toEqual({ up: true, reason: undefined });
    fake.tell({ kind: "proxy", up: true, reason: "pac" });
    expect(nativeProxyStore.getState()).toEqual({ up: true, reason: "pac" });
    one();
    expect(fake.unlisten).not.toHaveBeenCalled();
    two();
    expect(fake.unlisten).toHaveBeenCalledTimes(1);
  });

  it("re-dispatches a shortcut heard by the news", async () => {
    const fake = app();
    const stop = watchNativeNews(fake.api.listen);
    await flush();
    const keys: KeyboardEvent[] = [];
    document.addEventListener("keydown", (event) => keys.push(event), { once: true });
    fake.tell({ kind: "shortcut", tabId: "a", threadId: "t1", key: "p", ctrl: true, shift: true, alt: false });
    expect(keys[0]).toMatchObject({ key: "p", ctrlKey: true, shiftKey: true });
    stop();
  });
});

void noTabs;
