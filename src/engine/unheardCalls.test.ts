import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatStore } from "./chatStore";
import { emptyChat } from "./reducer";
import { WAIT_MS, watchUnheard } from "./unheardCalls";

/** The calls the stand-in server was asked about, and the ones it was told of as asked about before. */
const asked = vi.hoisted(() => [] as string[]);
const heard = vi.hoisted(() => new Set<string>());
vi.mock("@/ipc/engine", () => ({
  engineMissedCalls: vi.fn(async (steps: { call: string }[]) => {
    asked.push(...steps.map((step) => step.call));
    return { since: Date.parse("2026-12-20T10:00:00Z"), calls: steps.map((step) => step.call).filter((call) => !heard.has(call)) };
  }),
}));

const step = (call: string, more: object = {}) => ({
  id: `item-${call}`,
  type: "command_execution",
  status: "completed",
  startedAt: "2026-12-20T11:00:00Z",
  nativeItemRef: { driver: "claudeAgent", nativeId: call },
  input: "ls",
  output: "a",
  ...more,
});
const show = (...items: ReturnType<typeof step>[]) =>
  chatStore.getState().update("n1", (chat) => ({ ...chat, records: { ...chat.records, items: Object.fromEntries(items.map((item) => [item.id, item])) } }));
const settled = () => vi.advanceTimersByTimeAsync(0);

describe("a chat's step the guard was never asked about", () => {
  const stop = vi.fn();
  let unwatch = () => {};
  beforeEach(() => {
    vi.useFakeTimers();
    asked.length = 0;
    heard.clear();
    stop.mockClear();
    chatStore.setState({ chats: { n1: emptyChat }, links: {} });
    unwatch = watchUnheard(stop);
  });
  afterEach(() => {
    unwatch();
    vi.useRealTimers();
  });

  it("stops the turn once and says why, a failed step's too", async () => {
    show(step("a", { output: undefined, exitCode: 3, status: "failed" }));
    await settled();
    expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
    expect(chatStore.getState().chats.n1.errors).not.toEqual([]);
    show(step("a", { output: undefined, exitCode: 3, status: "failed" }), step("b", { output: undefined, status: "pending" }));
    await settled();
    expect(asked).toEqual(["a"]);
  });

  it("counts a chat's command steps, which carry no words and no code", async () => {
    show(step("a", { output: undefined, outputOmitted: true, outputIndicatesFailure: true, status: "failed" }), step("b", { output: undefined }));
    await settled();
    expect(asked).toEqual(["a", "b"]);
    expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
  });

  it("leaves a step the guard was asked about, one from before the server, another agent's and one that never ran", async () => {
    heard.add("a");
    show(
      step("a"),
      step("old", { startedAt: "2026-12-20T09:00:00Z" }),
      step("codex", { nativeItemRef: { driver: "codex", nativeId: "codex" } }),
      step("refused", { output: undefined, status: "failed" }),
    );
    await settled();
    expect(stop).not.toHaveBeenCalled();
    expect(asked).toEqual(["a", "old"]);
  });

  it("stops a step still running after some seconds without its question", async () => {
    show(step("long", { output: undefined, status: "running" }));
    await vi.advanceTimersByTimeAsync(WAIT_MS - 1);
    expect(stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
  });
});
