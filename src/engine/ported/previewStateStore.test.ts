/*
 * Cases ported from upstream v0.1.16, apps/web/src/previewStateStore.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { activate, applyEvent, applyList, applyTab, closeFailed, closeStarted, noTabs, shownTabs, type BrowserEvent, type BrowserTab, type ThreadTabs } from "../browser/tabs";

const at = (second: number) => `2026-01-01T00:00:0${second}.000Z`;
const tab = (tabId: string, more: Partial<BrowserTab> = {}): BrowserTab => ({
  threadId: "thread",
  tabId,
  navStatus: { _tag: "Success", url: "http://localhost:5173/", title: "" },
  canGoBack: false,
  canGoForward: false,
  runtime: "server",
  updatedAt: at(0),
  ...more,
});
const event = (type: BrowserEvent["type"], tabId: string, revision: number, more: Partial<BrowserEvent> = {}): BrowserEvent => ({
  type,
  threadId: "thread",
  tabId,
  serverEpoch: "a",
  revision,
  ...more,
});
const opened = (one: BrowserTab, revision: number) => event("opened", one.tabId, revision, { snapshot: one });
const after = (...events: BrowserEvent[]) => events.reduce<ThreadTabs>(applyEvent, noTabs);
const two = () => after(opened(tab("a"), 1), opened(tab("b"), 2));
const names = (state: ThreadTabs) => shownTabs(state).map((one) => one.tabId);

describe("the tabs of a chat's browser", () => {
  it("takes a new size of a tab in the background without showing it", () => {
    const state = applyEvent(two(), event("resized", "a", 3, { snapshot: tab("a", { viewport: { _tag: "preset", presetId: "pixel-7", width: 412, height: 915 }, updatedAt: at(1) }) }));
    expect(state.activeTabId).toBe("b");
    expect(state.tabs.a.viewport).toMatchObject({ width: 412 });
  });

  it("marks a page that failed, keeping Back and Forward where the engine does not say", () => {
    const back = after(opened(tab("a", { canGoBack: true }), 1));
    const failed = applyEvent(back, event("failed", "a", 2, { url: "http://localhost:5173/", title: "", code: -2, description: "Page crashed" }));
    expect(failed.tabs.a).toMatchObject({ canGoBack: true, navStatus: { _tag: "LoadFailed", description: "Page crashed" } });
    const gone = applyEvent(failed, event("failed", "a", 3, { url: "u", title: "", canGoBack: false, canGoForward: true }));
    expect(gone.tabs.a).toMatchObject({ canGoBack: false, canGoForward: true });
  });

  it("hides a tab at once when it is closed here, and brings it back if the close fails", () => {
    const closing = closeStarted(two(), "b");
    expect(names(closing)).toEqual(["a"]);
    expect(closing.activeTabId).toBe("a");
    expect(names(closeFailed(closing, "b"))).toEqual(["a", "b"]);
  });

  it("does not bring back a closed tab from a list read before the close", () => {
    const state = applyList(closeStarted(two(), "b"), { sessions: [tab("a"), tab("b")], serverEpoch: "a", revision: 2 });
    expect(names(state)).toEqual(["a"]);
  });

  it("keeps several tabs and switches between them", () => {
    const state = activate(two(), "a");
    expect(names(state)).toEqual(["a", "b"]);
    expect(state.activeTabId).toBe("a");
    expect(activate(state, "gone")).toBe(state);
  });

  it("drops a tab the engine's list no longer has, without jumping to another", () => {
    const state = applyList(activate(two(), "a"), { sessions: [tab("a")], serverEpoch: "a", revision: 3 });
    expect(Object.keys(state.tabs)).toEqual(["a"]);
    expect(state.activeTabId).toBe("a");
    expect(state.listed).toBe(true);
  });

  it("ignores a list, or news, older than what it heard", () => {
    const state = after(opened(tab("a"), 5));
    expect(applyList(state, { sessions: [], serverEpoch: "a", revision: 4 })).toBe(state);
    expect(applyEvent(state, event("closed", "a", 4))).toBe(state);
  });

  it("believes a restarted engine though it counts from the start again", () => {
    const state = applyList(after(opened(tab("a"), 12)), { sessions: [], serverEpoch: "b", revision: 0 });
    expect(state).toMatchObject({ tabs: {}, serverEpoch: "b", revision: 0, activeTabId: null });
  });

  it("does not put an older answer over newer news of a tab", () => {
    const state = applyTab(after(opened(tab("a", { navStatus: { _tag: "Success", url: "new" }, updatedAt: at(2) }), 1)), tab("a", { navStatus: { _tag: "Success", url: "old" }, updatedAt: at(1) }));
    expect(state.tabs.a.navStatus.url).toBe("new");
  });
});
