import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claudeSessionLive } from "@/ipc/claudeSessions";
import type { EngineConnection } from "./connection";
import { beginTurn, endAgent, END_LIMIT_MS, endingOf, TURN_ON_ITS_WAY_MS } from "./endAgent";

vi.mock("@/ipc/claudeSessions", () => ({ claudeSessionLive: vi.fn() }));

const thread = { providerSessions: [{ id: "p1", status: "ready" }, { id: "p0", status: "stopped" }], providerThreads: [{ id: "pt", driver: "claudeAgent", nativeThreadRef: { nativeId: "claude-1" } }], runs: [{ id: "r1", status: "completed" }] };
let read: unknown;
const call = vi.fn();
const connection = { call } as unknown as EngineConnection;
const commands = () => call.mock.calls.filter(([tag]) => tag === "orchestration.dispatchCommand").map(([, what]) => what);
const end = (nodeId: string, still = () => true) => endAgent(connection, nodeId, "t1", still);

beforeEach(() => {
  vi.useFakeTimers();
  read = thread;
  call.mockReset().mockImplementation(async (tag: string) => (tag === "orchestration.getThreadProjection" ? read : undefined));
  vi.mocked(claudeSessionLive).mockReset().mockResolvedValue(false);
});
afterEach(() => vi.useRealTimers());

describe("endAgent", () => {
  it("detaches the open session through the engine, and never stops the thread", async () => {
    expect(await end("a")).toBe("ended");
    expect(commands()).toEqual([expect.objectContaining({ type: "provider-session.detach", threadId: "t1", providerSessionId: "p1" })]);
  });

  it("is under way until the session's record clears", async () => {
    vi.mocked(claudeSessionLive).mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    const ending = end("a");
    await vi.advanceTimersByTimeAsync(0);
    expect(endingOf("a")).toBeDefined();
    await vi.advanceTimersByTimeAsync(100);
    expect(await ending).toBe("ended");
    expect(claudeSessionLive).toHaveBeenCalledWith("claude-1");
    expect(endingOf("a")).toBeUndefined();
  });

  it("lets a message go after a while when the record does not clear", async () => {
    vi.mocked(claudeSessionLive).mockResolvedValue(true);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const ending = end("a");
    await vi.advanceTimersByTimeAsync(END_LIMIT_MS + 100);
    await ending;
    expect(endingOf("a")).toBeUndefined();
  });

  it.each<[string, unknown]>([
    ["a run under way", { ...thread, runs: [...thread.runs, { id: "r2", status: "running" }] }],
    ["runs it does not name", { ...thread, runs: undefined }],
    ["work in the background", { ...thread, providerThreads: [{ ...thread.providerThreads[0], pendingBackgroundTasks: [{}] }] }],
    ["no session it can name", { ...thread, providerThreads: [] }],
  ])("leaves it running when the engine says %s", async (_what, said) => {
    read = said;
    expect(await end("a")).toBe("held");
    expect(commands()).toEqual([]);
  });

  it("has nothing to end once the engine ended it by itself", async () => {
    read = { ...thread, providerSessions: [{ id: "p1", status: "stopped" }] };
    expect(await end("a")).toBe("none");
  });

  it("leaves it running when it is no longer due once the engine has answered", async () => {
    expect(await end("a", () => false)).toBe("held");
    expect(commands()).toEqual([]);
  });

  it("leaves it running while a turn is made ready, however long that takes, and for a moment after", async () => {
    const readied = beginTurn("b");
    await vi.advanceTimersByTimeAsync(TURN_ON_ITS_WAY_MS * 3);
    expect(await end("b")).toBe("held");
    readied();
    expect(await end("b")).toBe("held");
    await vi.advanceTimersByTimeAsync(TURN_ON_ITS_WAY_MS);
    expect(await end("b")).toBe("ended");
  });

  it("holds no message back after an end the engine refused", async () => {
    call.mockImplementation(async (tag: string) => {
      if (tag === "orchestration.getThreadProjection") return read;
      throw new Error("refused");
    });
    await expect(end("a")).rejects.toThrow("refused");
    expect(endingOf("a")).toBeUndefined();
  });
});
