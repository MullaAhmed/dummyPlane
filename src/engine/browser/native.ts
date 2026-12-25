/**
 * The built-in browser of one chat (native WebView2 tabs, Windows), kept for the pane the way `followBrowser` keeps the
 * engine's: the same `Browser`, fed by the app's tab list and its "browser-native" news. Going somewhere, back, forward
 * and reload go straight to the tab. Contract: src/ipc/nativeBrowser.ts. Design: docs/design/native-browser.md.
 */
import type { UnlistenFn } from "@tauri-apps/api/event";
import { createStore } from "zustand";
import {
  nativeClose,
  nativeHistory,
  nativeNavigate,
  nativeOpen,
  nativeTabs,
  onNativeBrowser,
  type NativeBrowserEvent,
  type NativeClosedReason,
  type NativeTab,
  type ViewMode,
} from "@/ipc/nativeBrowser";
import type { Browser } from "./live";
import { activate, applyEvent, applyList, applyTab, closeFailed, closeStarted, noTabs, type BrowserTab, type ThreadTabs } from "./tabs";

export interface NativeBrowser extends Browser {
  navigate(tabId: string, url: string): Promise<void>;
  history(tabId: string, action: "back" | "forward" | "reload" | "stop"): Promise<void>;
}

/** What the browser follows its app by: injected by the tests. */
export interface NativeApi {
  tabs: (threadId: string) => Promise<NativeTab[]>;
  open: (threadId: string, projectFolder: string, url?: string) => Promise<NativeTab>;
  close: (tabId: string) => Promise<void>;
  navigate: (tabId: string, url: string) => Promise<void>;
  history: (tabId: string, action: "back" | "forward" | "reload" | "stop") => Promise<void>;
  listen: (f: (event: NativeBrowserEvent) => void) => Promise<UnlistenFn>;
}

export const nativeApi: NativeApi = {
  tabs: (threadId) => nativeTabs(threadId),
  open: (threadId, projectFolder, url) => nativeOpen(threadId, projectFolder, url, false),
  close: (tabId) => nativeClose(tabId),
  navigate: (tabId, url) => nativeNavigate(tabId, url),
  history: (tabId, action) => nativeHistory(tabId, action),
  listen: (f) => onNativeBrowser(f),
};

const EPOCH = "native";

/** Stamps order what was heard: a later one is newer, as `updatedAt` is compared as text. */
const stampOf = (n: number) => String(n).padStart(12, "0");

/**
 * A tab of the app as the pane's own kind. A tab an agent opened is marked as the engine's agent tabs are (its owner, and
 * "asks to be seen": the eye on its tab) and is never made the active one by being heard of.
 */
export function toBrowserTab(tab: NativeTab, stamp: number): BrowserTab {
  modes.set(tab.tabId, tab.mode);
  if (tab.agentsProfile) agentsTabs.add(tab.tabId);
  else agentsTabs.delete(tab.tabId);
  if (tab.locked) lockedTabs.add(tab.tabId);
  else lockedTabs.delete(tab.tabId);
  if (tab.lockLeft) leftTabs.add(tab.tabId);
  else leftTabs.delete(tab.tabId);
  if (tab.frameSilent) silentTabs.add(tab.tabId);
  else silentTabs.delete(tab.tabId);
  if (tab.popupsDropped) popupsDropped.set(tab.tabId, tab.popupsDropped);
  else popupsDropped.delete(tab.tabId);
  const url = tab.url;
  const blank = url === "" || url === "about:blank";
  const navStatus: BrowserTab["navStatus"] = tab.loading
    ? { _tag: "Loading", url, title: tab.title }
    : blank
      ? { _tag: "Idle", url }
      : { _tag: "Success", url, title: tab.title };
  return {
    threadId: tab.threadId,
    tabId: tab.tabId,
    navStatus,
    canGoBack: tab.canGoBack,
    canGoForward: tab.canGoForward,
    runtime: tab.openedByAgent ? "server" : "desktop",
    ...(tab.openedByAgent ? { automationOwner: tab.threadId, reveal: true } : {}),
    ...(tab.openerTabId ? { openerTabId: tab.openerTabId } : {}),
    updatedAt: stampOf(stamp),
  };
}

/** How the app last said each tab's view stands (live, parked, hidden): what a view starts from. */
const modes = new Map<string, ViewMode>();
export const nativeModeOf = (tabId: string): ViewMode => modes.get(tabId) ?? "hidden";

/** The tabs in the project's agents' profile (apart from the person's sign-ins), as the app last said. */
const agentsTabs = new Set<string>();
export const inAgentsProfile = (tabId: string): boolean => agentsTabs.has(tabId);

/** The tabs whose passkeys, Windows Hello, print and payment are kept out (an agent works in them), as the app last said. */
const lockedTabs = new Set<string>();
export const inLockedTab = (tabId: string): boolean => lockedTabs.has(tabId);

/** The person's tabs whose page may still have a part of an agent's lock that was taken out again, as the app last said. */
const leftTabs = new Set<string>();
export const lockLeftIn = (tabId: string): boolean => leftTabs.has(tabId);

/** The person's tabs where a part of the page did not get its passkey lock, as the app last said. */
const silentTabs = new Set<string>();
export const frameSilentIn = (tabId: string): boolean => silentTabs.has(tabId);

/** How many windows a tab's page asked for that were not opened, as the app last said. */
const popupsDropped = new Map<string, number>();
export const popupsDroppedOf = (tabId: string): number => popupsDropped.get(tabId) ?? 0;

/** The tab the app last closed by itself in each chat, and why: the pane says so until the person has read it. */
export const nativeClosedStore = createStore<{ byThread: Record<string, NativeClosedReason> }>()(() => ({ byThread: {} }));
export const forgetNativeClosed = (threadId: string) =>
  nativeClosedStore.setState((s) => {
    const { [threadId]: _gone, ...rest } = s.byThread;
    return { byThread: rest };
  });

/** The guard proxy: while it is down, every page is cut off. */
export const nativeProxyStore = createStore<{ up: boolean; reason?: string }>()(() => ({ up: true }));

/** Where a key the page took from the app goes: pressed again on the document, so the app's shortcuts work. */
export function replayShortcut(event: Extract<NativeBrowserEvent, { kind: "shortcut" }>, target: Document = document): void {
  target.dispatchEvent(new KeyboardEvent("keydown", { key: event.key, ctrlKey: event.ctrl, shiftKey: event.shift, altKey: event.alt, bubbles: true, cancelable: true }));
}

let newsUsers = 0;
let newsStop: (() => void) | null = null;

/**
 * Listens, once for all views, to the news that is no tab's own: the shortcuts and the guard proxy. Counted: the last
 * to let go stops it.
 */
export function watchNativeNews(listen: NativeApi["listen"] = (f) => onNativeBrowser(f)): () => void {
  if (newsUsers++ === 0) {
    let over = false;
    let unlisten: UnlistenFn | null = null;
    void listen((event) => {
      if (event.kind === "shortcut") replayShortcut(event);
      else if (event.kind === "proxy") nativeProxyStore.setState({ up: event.up, reason: event.reason });
    }).then((un) => {
      if (over) un();
      else unlisten = un;
    }, () => undefined);
    newsStop = () => {
      over = true;
      unlisten?.();
    };
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--newsUsers === 0) {
      newsStop?.();
      newsStop = null;
    }
  };
}

/** The tabs of a chat, read once and followed from then on. */
export function followNativeBrowser(threadId: string, projectFolder: string, onState: (state: ThreadTabs) => void, api: NativeApi = nativeApi): NativeBrowser {
  let state = noTabs;
  let stopped = false;
  let revision = 0;
  let stamp = 0;
  const set = (next: ThreadTabs) => {
    if (next === state || stopped) return;
    state = next;
    onState(state);
  };
  /** A tab a page opened from the one the person looks at: the person's, so it comes to the front. */
  const popup = (tab: NativeTab) => !tab.openedByAgent && !!tab.openerTabId && !state.tabs[tab.tabId] && state.listed;

  const hear = (event: NativeBrowserEvent) => {
    if (event.kind === "tab" && event.tab.threadId === threadId) {
      const opened = popup(event.tab);
      set(applyEvent(state, { type: opened ? "opened" : "navigated", threadId, tabId: event.tab.tabId, serverEpoch: EPOCH, revision: ++revision, snapshot: toBrowserTab(event.tab, ++stamp) }));
    } else if (event.kind === "closed" && event.threadId === threadId) {
      const reason = event.reason;
      if (reason) nativeClosedStore.setState((s) => ({ byThread: { ...s.byThread, [threadId]: reason } }));
      set(applyEvent(state, { type: "closed", threadId, tabId: event.tabId, serverEpoch: EPOCH, revision: ++revision }));
    }
  };

  let unlisten: UnlistenFn | null = null;
  const releaseNews = watchNativeNews(api.listen);
  void api.listen(hear).then(
    (un) => {
      if (stopped) un();
      else unlisten = un;
    },
    () => undefined,
  );
  // Read after the listening is asked for, so no news falls between; stamped before it is asked, so news heard while it
  // is on its way is never overwritten by it.
  const at = ++stamp;
  void api
    .tabs(threadId)
    .then((tabs) => set(applyList(state, { sessions: tabs.map((tab) => toBrowserTab(tab, at)), serverEpoch: EPOCH, revision: ++revision })))
    .catch(() => set(applyList(state, { sessions: [], serverEpoch: EPOCH, revision: ++revision })));

  const taken = (tab: NativeTab) => {
    const mapped = toBrowserTab(tab, ++stamp);
    set(applyTab(state, mapped));
    return mapped;
  };

  return {
    state: () => state,
    open: async (what = {}) => {
      const tab = taken(await api.open(threadId, projectFolder, what.url));
      set(activate(state, tab.tabId));
      return tab;
    },
    // The page takes the size of its place: there is no other size to ask for.
    resize: async () => {},
    close: async (tabId) => {
      set(closeStarted(state, tabId));
      try {
        await api.close(tabId);
      } catch (error) {
        set(closeFailed(state, tabId));
        throw error;
      }
    },
    select: (tabId) => set(activate(state, tabId)),
    navigate: (tabId, url) => api.navigate(tabId, url),
    history: (tabId, action) => api.history(tabId, action),
    stop: () => {
      stopped = true;
      unlisten?.();
      releaseNews();
    },
  };
}
