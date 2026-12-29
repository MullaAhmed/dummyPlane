/*
 * Cases ported from upstream v0.1.16, apps/web/src/components/preview/agentOpenedPreviews.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { activate, applyEvent, applyList, closeFailed, closeStarted, noTabs, shownTabs, tabsToShow, tabToOpen, type BrowserTab, type ThreadTabs } from "../browser/tabs";

const tab = (tabId: string, more: Partial<BrowserTab> = {}): BrowserTab => ({
  threadId: "thread",
  tabId,
  navStatus: { _tag: "Loading", url: "http://localhost:5173/" },
  canGoBack: false,
  canGoForward: false,
  runtime: "server",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...more,
});
/** An agent's tab it asks to have seen. */
const shown = (tabId: string, more: Partial<BrowserTab> = {}) => tab(tabId, { automationOwner: "agent", reveal: true, ...more });
const listed = (...sessions: BrowserTab[]) => (revision: number, from: ThreadTabs = noTabs) => applyList(from, { sessions, serverEpoch: "a", revision });

describe("the tabs an agent opens", () => {
  it("are not announced by the first list, only when opened after it", () => {
    const first = listed(shown("restored"))(1);
    expect(tabsToShow(noTabs, first, true)).toEqual([]);
    const next = listed(shown("restored"), shown("new"))(2, first);
    expect(tabsToShow(first, next, true)).toEqual(["new"]);
  });

  it("are announced again only when the agent asks again", () => {
    const first = listed(shown("a", { revealRequest: { id: "1", force: false } }))(1);
    const same = listed(shown("a", { revealRequest: { id: "1", force: false } }))(2, first);
    expect(tabsToShow(first, same, true)).toEqual([]);
    const again = listed(shown("a", { revealRequest: { id: "2", force: false } }))(3, same);
    expect(tabsToShow(same, again, true)).toEqual(["a"]);
  });

  it("are announced against the person's wish only when the agent insists", () => {
    const first = listed()(1);
    const next = listed(shown("plain"), shown("forced", { revealRequest: { id: "1", force: true } }))(2, first);
    expect(tabsToShow(first, next, false)).toEqual(["forced"]);
  });

  it("are not announced when the person opened them, or a close of theirs failed", () => {
    const first = listed(shown("kept"))(1);
    const mine = listed(shown("kept"), tab("mine"), shown("desktop", { runtime: "desktop" }))(2, first);
    expect(tabsToShow(first, mine, true)).toEqual([]);
    const closing = closeStarted(mine, "kept");
    expect(tabsToShow(closing, closeFailed(closing, "kept"), true)).toEqual([]);
  });

  it("give way to their opener when a popup closes itself", () => {
    const state = activate(listed(tab("a"), tab("b"), tab("popup", { openerTabId: "a" }))(1), "popup");
    const closed = applyEvent(state, { type: "closed", threadId: "thread", tabId: "popup", serverEpoch: "a", revision: 2 });
    expect(closed.activeTabId).toBe("a");
  });

  it("stay out of sight while the agent keeps them in the background", () => {
    const state = listed(tab("mine"), tab("hidden", { automationOwner: "agent", reveal: false }))(1);
    expect(shownTabs(state).map((one) => one.tabId)).toEqual(["mine"]);
  });

  it("are never what opening the browser shows while in the background or closing", () => {
    const state = listed(tab("a"), tab("b"), tab("agent", { reveal: false }))(1);
    const active = activate(state, "agent");
    expect(tabToOpen(active, "a")?.tabId).toBe("a");
    expect(tabToOpen(active)?.tabId).toBe("b");
    expect(tabToOpen(closeStarted(active, "b"))?.tabId).toBe("a");
    expect(tabToOpen(listed(tab("agent", { reveal: false }))(1))).toBeNull();
    expect(tabToOpen(activate(state, "a"), "b")?.tabId).toBe("a");
  });
});
