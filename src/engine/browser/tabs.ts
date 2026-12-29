/*
 * Code from upstream v0.1.16, apps/web/src/previewStateStore.ts and components/preview/agentOpenedPreviews.ts,
 * rewritten for dummyPlane. Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */

/** The browser tabs of one chat, as the engine tells of them: opened by the person or by the agent. */
import type { ViewportSetting } from "./devices";

export interface BrowserTab {
  threadId: string;
  tabId: string;
  navStatus: { _tag: "Idle" | "Loading" | "Success" | "LoadFailed"; url?: string; title?: string; code?: number; description?: string };
  canGoBack: boolean;
  canGoForward: boolean;
  viewport?: ViewportSetting;
  runtime?: "desktop" | "server";
  profileId?: string;
  /** Set for a tab an agent opened. */
  automationOwner?: string;
  /** True: an agent asks for it to be seen; false: it keeps it in the background. */
  reveal?: boolean;
  revealRequest?: { id: string; force: boolean };
  openerTabId?: string;
  updatedAt: string;
}

export interface BrowserEvent {
  type: "opened" | "navigated" | "resized" | "failed" | "closed";
  threadId: string;
  tabId: string;
  serverEpoch: string;
  revision: number;
  snapshot?: BrowserTab;
  url?: string;
  title?: string;
  code?: number;
  description?: string;
  canGoBack?: boolean;
  canGoForward?: boolean;
}

export interface TabList {
  sessions: readonly BrowserTab[];
  serverEpoch: string;
  revision: number;
}

export interface ThreadTabs {
  tabs: Readonly<Record<string, BrowserTab>>;
  activeTabId: string | null;
  /** Closed from here, not yet said closed by the engine. */
  closing: ReadonlySet<string>;
  serverEpoch: string | null;
  revision: number;
  /** A whole list was read: a tab missing from now on is gone. */
  listed: boolean;
}

export const noTabs: ThreadTabs = { tabs: {}, activeTabId: null, closing: new Set(), serverEpoch: null, revision: 0, listed: false };

/** In the background at the agent's wish. */
const hidden = (tab: BrowserTab) => tab.runtime === "server" && tab.reveal === false;

export function shownTabs(state: ThreadTabs): BrowserTab[] {
  return Object.values(state.tabs).filter((tab) => !hidden(tab) && !state.closing.has(tab.tabId));
}

/** What opening the browser shows: the one wanted or active if it may be seen, else the newest that may. */
export function tabToOpen(state: ThreadTabs, wanted?: string | null): BrowserTab | null {
  const seen = shownTabs(state);
  const active = seen.find((tab) => tab.tabId === state.activeTabId);
  return active ?? seen.find((tab) => tab.tabId === wanted) ?? seen[seen.length - 1] ?? null;
}

/** `state` with these tabs; an active tab that is gone or closing gives way to its opener, else to the newest. */
function withTabs(state: ThreadTabs, tabs: ThreadTabs["tabs"], closing: ReadonlySet<string> = state.closing): ThreadTabs {
  const next = { ...state, tabs, closing };
  const id = state.activeTabId;
  if (id !== null && tabs[id] && !closing.has(id)) return next;
  const opener = id === null ? undefined : (state.tabs[id]?.openerTabId ?? undefined);
  const back = opener && tabs[opener] && !closing.has(opener) ? opener : (tabToOpen({ ...next, activeTabId: null })?.tabId ?? null);
  return { ...next, activeTabId: back };
}

/** The same engine's news older than what was heard changes nothing; another engine counts from its own start. */
const stale = (state: ThreadTabs, from: { serverEpoch: string; revision: number }) => state.serverEpoch === from.serverEpoch && from.revision < state.revision;

/** The engine's answer to an open or a resize. */
export function applyTab(state: ThreadTabs, tab: BrowserTab): ThreadTabs {
  const before = state.tabs[tab.tabId];
  if (before && before.updatedAt > tab.updatedAt) return state;
  return withTabs({ ...state, activeTabId: state.activeTabId ?? tab.tabId }, { ...state.tabs, [tab.tabId]: tab });
}

export function applyEvent(state: ThreadTabs, event: BrowserEvent): ThreadTabs {
  if (stale(state, event)) return state;
  const next = { ...state, serverEpoch: event.serverEpoch, revision: event.revision };
  if (event.type === "closed") {
    if (!state.tabs[event.tabId]) return next;
    const { [event.tabId]: _gone, ...tabs } = state.tabs;
    return withTabs(next, tabs, new Set([...state.closing].filter((id) => id !== event.tabId)));
  }
  if (event.type === "failed") {
    const tab = state.tabs[event.tabId];
    if (!tab) return next;
    const navStatus = { _tag: "LoadFailed" as const, url: event.url, title: event.title, code: event.code, description: event.description };
    const failed = { ...tab, navStatus, canGoBack: event.canGoBack ?? tab.canGoBack, canGoForward: event.canGoForward ?? tab.canGoForward };
    return { ...next, tabs: { ...state.tabs, [event.tabId]: failed } };
  }
  if (!event.snapshot) return next;
  const activeTabId = event.type === "opened" && !hidden(event.snapshot) ? event.tabId : (state.activeTabId ?? event.tabId);
  return withTabs({ ...next, activeTabId }, { ...state.tabs, [event.tabId]: event.snapshot });
}

export function applyList(state: ThreadTabs, list: TabList): ThreadTabs {
  if (stale(state, list)) return state;
  const same = state.serverEpoch === list.serverEpoch;
  const tabs: Record<string, BrowserTab> = {};
  for (const tab of list.sessions) {
    const before = same ? state.tabs[tab.tabId] : undefined;
    tabs[tab.tabId] = before && before.updatedAt > tab.updatedAt ? before : tab;
  }
  const closing = new Set(same ? [...state.closing].filter((id) => tabs[id]) : []);
  return withTabs({ ...state, serverEpoch: list.serverEpoch, revision: list.revision, listed: true }, tabs, closing);
}

export function closeStarted(state: ThreadTabs, tabId: string): ThreadTabs {
  return state.tabs[tabId] ? withTabs(state, state.tabs, new Set([...state.closing, tabId])) : state;
}

export function closeFailed(state: ThreadTabs, tabId: string): ThreadTabs {
  return state.closing.has(tabId) ? { ...state, closing: new Set([...state.closing].filter((id) => id !== tabId)) } : state;
}

export function activate(state: ThreadTabs, tabId: string): ThreadTabs {
  return state.tabs[tabId] && state.activeTabId !== tabId ? { ...state, activeTabId: tabId } : state;
}

/**
 * The tabs an agent just asked to have seen: new ones, or with a new request. The first list is where one starts from,
 * not news. `autoShow` off, only an agent that insists is heard.
 */
export function tabsToShow(before: ThreadTabs, after: ThreadTabs, autoShow: boolean): string[] {
  if (!before.listed) return [];
  return Object.values(after.tabs)
    .filter((tab) => tab.runtime === "server" && tab.reveal === true && !after.closing.has(tab.tabId) && !before.closing.has(tab.tabId))
    .filter((tab) => (tab.revealRequest ? before.tabs[tab.tabId]?.revealRequest?.id !== tab.revealRequest.id : !before.tabs[tab.tabId]))
    .filter((tab) => autoShow || tab.revealRequest?.force === true)
    .map((tab) => tab.tabId);
}
