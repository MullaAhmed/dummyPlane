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

export function applyEvent(_state: ThreadTabs, _event: BrowserEvent): ThreadTabs {
  throw new Error("applyEvent is not written yet");
}

export function applyList(_state: ThreadTabs, _list: TabList): ThreadTabs {
  throw new Error("applyList is not written yet");
}

/** The engine's answer to an open or a resize. */
export function applyTab(_state: ThreadTabs, _tab: BrowserTab): ThreadTabs {
  throw new Error("applyTab is not written yet");
}

export function closeStarted(_state: ThreadTabs, _tabId: string): ThreadTabs {
  throw new Error("closeStarted is not written yet");
}

export function closeFailed(_state: ThreadTabs, _tabId: string): ThreadTabs {
  throw new Error("closeFailed is not written yet");
}

export function activate(_state: ThreadTabs, _tabId: string): ThreadTabs {
  throw new Error("activate is not written yet");
}

/** Without those closing and those an agent keeps in the background. */
export function shownTabs(_state: ThreadTabs): BrowserTab[] {
  throw new Error("shownTabs is not written yet");
}

/** What opening the browser shows. */
export function tabToOpen(_state: ThreadTabs, _wanted?: string | null): BrowserTab | null {
  throw new Error("tabToOpen is not written yet");
}

/** The tabs an agent just asked to have seen. */
export function tabsToShow(_before: ThreadTabs, _after: ThreadTabs, _autoShow: boolean): string[] {
  throw new Error("tabsToShow is not written yet");
}
