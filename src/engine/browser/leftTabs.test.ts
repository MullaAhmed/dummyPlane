import { afterEach, describe, expect, it, vi } from "vitest";
import { closeTabsOf, removedThread } from "./leftTabs";
import { tabSleep } from "./sleep";

vi.mock("../link", () => ({ engineLink: { connection: { call: () => Promise.resolve() } } }));

afterEach(() => {
  for (const tab of tabSleep.all()) tabSleep.forget(tab.threadId, tab.tabId);
});

describe("a gone chat's tabs", () => {
  it("are known by the list's news of a chat archived or deleted, and by nothing else", () => {
    expect(removedThread({ kind: "thread.removed", sequence: 4, location: "active", threadId: "t1" })).toBe("t1");
    expect(removedThread({ kind: "thread.updated", sequence: 4, location: "active", thread: { id: "t1" } })).toBeNull();
    expect(removedThread({ kind: "thread.patched", sequence: 4, threadId: "t1", patch: {} })).toBeNull();
    expect(removedThread({ kind: "thread.removed" })).toBeNull();
    expect(removedThread(null)).toBeNull();
  });

  it("are closed, every one, and only the chat's own", async () => {
    const calls: [string, unknown][] = [];
    const call = vi.fn(async (tag: string, payload: unknown) => {
      calls.push([tag, payload]);
      return tag === "preview.list" ? { sessions: [{ threadId: "t1", tabId: "a" }, { threadId: "t1", tabId: "b" }, { threadId: "t2", tabId: "c" }] } : undefined;
    });
    expect(await closeTabsOf({ call } as never, "t1")).toEqual(["a", "b"]);
    expect(calls).toEqual([
      ["preview.list", { threadId: "t1" }],
      ["preview.close", { threadId: "t1", tabId: "a" }],
      ["preview.close", { threadId: "t1", tabId: "b" }],
    ]);
  });

  it("go on closing past one the engine refuses", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const call = vi.fn(async (tag: string, payload: { tabId?: string }) => {
      if (tag === "preview.list") return { sessions: [{ threadId: "t1", tabId: "a" }, { threadId: "t1", tabId: "b" }] };
      if (payload.tabId === "a") throw new Error("busy");
    });
    expect(await closeTabsOf({ call } as never, "t1")).toEqual(["b"]);
    warn.mockRestore();
  });

  it("asleep are forgotten: there is no chat left to wake them in", async () => {
    vi.useFakeTimers();
    const watch = tabSleep.watch("t1", "a");
    for (let i = 0; i < 3; i += 1) watch.frame();
    watch.leave({ url: "http://localhost:5173/" });
    await vi.advanceTimersByTimeAsync(31_000);
    expect(tabSleep.all().map((tab) => tab.tabId)).toEqual(["a"]);
    vi.useRealTimers();
    await closeTabsOf({ call: async () => ({ sessions: [] }) } as never, "t1");
    expect(tabSleep.all()).toEqual([]);
  });
});
