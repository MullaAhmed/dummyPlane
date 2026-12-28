import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@excalidraw/excalidraw", () => ({}));
import { moveEngineTabs, openable, openInNative, previewOffers, resetMoved, takeOffer } from "./nativeRoutes";

beforeEach(() => resetMoved());

describe("the roads to the engine's tab, while the built-in browser is on", () => {
  it("opens only http and https addresses", () => {
    expect(openable("https://example.com/a")).toBe("https://example.com/a");
    expect(openable("http://localhost:5173/")).toBe("http://localhost:5173/");
    for (const bad of ["file:///C:/x", "javascript:alert(1)", "chrome://settings", "nonsense", 4, undefined, `https://e.com/${"a".repeat(9_000)}`]) expect(openable(bad)).toBeUndefined();
  });

  it("offers a page's wish to the person and loads nothing by itself; a bad address is a new empty tab; nothing for a chat with no card", async () => {
    const open = vi.fn(async () => undefined);
    const use = { projectOf: async (thread: string) => (thread === "t-ada" ? "/work/proj" : undefined), open, tabs: async () => [] };
    expect(await openInNative("t-ada", "https://example.com/", use)).toBe(true);
    expect(await openInNative("t-ada", "javascript:alert(1)", use)).toBe(true);
    expect(await openInNative("t-other", "https://example.com/", use)).toBe(false);
    // T3-1: no address of the page's is loaded in the person's profile without their click.
    expect(open.mock.calls).toEqual([["t-ada", "/work/proj", undefined]]);
    expect(previewOffers.getState().offers["t-ada"]).toEqual(["https://example.com/"]);
    takeOffer("t-ada", "https://example.com/");
    expect(previewOffers.getState().offers["t-ada"]).toEqual([]);
  });

  it("opens one blank tab for presses that come together, and none for a chat that has a tab", async () => {
    const tabs: string[] = [];
    const open = vi.fn(async () => void tabs.push("tab"));
    const use = { projectOf: async () => "/work/proj", open, tabs: async () => tabs };
    expect(await Promise.all([1, 2, 3].map(() => openInNative("t-ada", undefined, use)))).toEqual([true, true, true]);
    expect(await openInNative("t-ada", undefined, use)).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("closes the engine's tabs left from before the switch and offers their addresses, once per chat", async () => {
    const call = vi.fn(async (method: string, _params: object) =>
      method === "preview.list"
        ? { sessions: [{ threadId: "t-ada", tabId: "a", navStatus: { url: "https://example.com/" } }, { tabId: "b", navStatus: { _tag: "Idle" } }, { threadId: "t-other", tabId: "c" }] }
        : undefined,
    );
    expect(await moveEngineTabs({ call } as never, "t-ada", "/work/proj")).toEqual(["https://example.com/"]);
    expect(call.mock.calls.filter(([method]) => method === "preview.close").map(([, params]) => params)).toEqual([
      { threadId: "t-ada", tabId: "a" },
      { threadId: "t-ada", tabId: "b" },
    ]);
    expect(previewOffers.getState().offers["t-ada"]).toContain("https://example.com/");
    expect(await moveEngineTabs({ call } as never, "t-ada", "/work/proj")).toEqual([]);
    expect(call).toHaveBeenCalledTimes(3);
  });
});
