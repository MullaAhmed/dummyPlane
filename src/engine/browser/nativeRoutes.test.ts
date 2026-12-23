import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@excalidraw/excalidraw", () => ({}));
import { moveEngineTabs, openable, openInNative, resetMoved } from "./nativeRoutes";

beforeEach(() => resetMoved());

describe("the roads to the engine's tab, while the built-in browser is on", () => {
  it("opens only http and https addresses", () => {
    expect(openable("https://example.com/a")).toBe("https://example.com/a");
    expect(openable("http://localhost:5173/")).toBe("http://localhost:5173/");
    for (const bad of ["file:///C:/x", "javascript:alert(1)", "chrome://settings", "nonsense", 4, undefined, `https://e.com/${"a".repeat(9_000)}`]) expect(openable(bad)).toBeUndefined();
  });

  it("opens a page's wish in the chat's own tab, a bad address as a new tab, and nothing for a chat with no card", async () => {
    const open = vi.fn(async () => undefined);
    const use = { projectOf: async (thread: string) => (thread === "t-ada" ? "/work/proj" : undefined), open };
    expect(await openInNative("t-ada", "https://example.com/", use)).toBe(true);
    expect(await openInNative("t-ada", "javascript:alert(1)", use)).toBe(true);
    expect(await openInNative("t-other", "https://example.com/", use)).toBe(false);
    expect(open.mock.calls).toEqual([
      ["t-ada", "/work/proj", "https://example.com/"],
      ["t-ada", "/work/proj", undefined],
    ]);
  });

  it("closes the engine's tabs left from before the switch and opens their addresses in ours, once per chat", async () => {
    const call = vi.fn(async (method: string, _params: object) =>
      method === "preview.list"
        ? { sessions: [{ threadId: "t-ada", tabId: "a", navStatus: { url: "https://example.com/" } }, { tabId: "b", navStatus: { _tag: "Idle" } }, { threadId: "t-other", tabId: "c" }] }
        : undefined,
    );
    const open = vi.fn(async () => undefined);
    expect(await moveEngineTabs({ call } as never, "t-ada", "/work/proj", { open })).toEqual(["https://example.com/"]);
    expect(call.mock.calls.filter(([method]) => method === "preview.close").map(([, params]) => params)).toEqual([
      { threadId: "t-ada", tabId: "a" },
      { threadId: "t-ada", tabId: "b" },
    ]);
    expect(open).toHaveBeenCalledWith("t-ada", "/work/proj", "https://example.com/");
    expect(await moveEngineTabs({ call } as never, "t-ada", "/work/proj", { open })).toEqual([]);
    expect(call).toHaveBeenCalledTimes(3);
  });
});
