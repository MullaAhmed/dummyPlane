import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatStore } from "./chatStore";
import { emptyChat } from "./reducer";
import { FAILED_AGAIN_MS, noteTold, owedNote, WAIT_MS, watchUnheard } from "./unheardCalls";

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

  it("stops the turn once and says why, a failed step's too, once it is looked up again", async () => {
    show(step("a", { output: undefined, exitCode: 3, status: "failed" }));
    await settled();
    expect(stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(FAILED_AGAIN_MS);
    expect(asked).toEqual(["a", "a"]);
    expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
    expect(chatStore.getState().chats.n1.errors).not.toEqual([]);
    // The agent is told at its next message that dummyPlane stopped it, not the user, until that message arrives.
    expect(owedNote("n1")).toMatch(/stopped by dummyPlane, not by the user/);
    expect(owedNote("n2")).toBeNull();
    noteTold("n1");
    expect(owedNote("n1")).toBeNull();
    show(step("a", { output: undefined, exitCode: 3, status: "failed" }), step("b", { output: undefined, status: "pending" }));
    await settled();
    expect(asked).toEqual(["a", "a"]);
  });

  it("lets a call of a tool the session does not have be: it never ran, as its transcript says a moment later", async () => {
    show(step("pony", { type: "dynamic_tool", toolName: "pony_Bash", status: "failed", output: undefined, outputOmitted: true }));
    await settled();
    expect(asked).toEqual(["pony"]);
    // Its "No such tool available" is written: the server no longer counts it missed.
    heard.add("pony");
    await vi.advanceTimersByTimeAsync(FAILED_AGAIN_MS);
    expect(asked).toEqual(["pony", "pony"]);
    expect(stop).not.toHaveBeenCalled();
    expect(chatStore.getState().chats.n1.errors).toEqual([]);
  });

  it("takes its line back once the next turn begins", async () => {
    const run = (id: string, ordinal: number, status: string) => ({ id, ordinal, status, begun: true });
    chatStore.getState().update("n1", (chat) => ({ ...chat, runs: { r1: run("r1", 1, "running") } }));
    show(step("a"));
    await settled();
    expect(stop).toHaveBeenCalledOnce();
    expect(chatStore.getState().chats.n1.errors).toHaveLength(1);
    chatStore.getState().update("n1", (chat) => ({ ...chat, errors: [...chat.errors, "another error"], runs: { r1: run("r1", 1, "interrupted") } }));
    expect(chatStore.getState().chats.n1.errors).toHaveLength(2);
    chatStore.getState().update("n1", (chat) => ({ ...chat, runs: { ...chat.runs, r2: run("r2", 2, "running") } }));
    expect(chatStore.getState().chats.n1.errors).toEqual(["another error"]);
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

  describe("in a message that asks for several calls", () => {
    const TURN = "provider-turn:1";
    /** The provider turn, its token usage last written at `usageAt` (none at all when null). */
    const turn = (usageAt: string | null, status = "running") =>
      chatStore.getState().update("n1", (chat) => ({
        ...chat,
        records: { ...chat.records, turns: { [TURN]: { id: TURN, status, ...(usageAt ? { tokenUsage: { usedTokens: 9, updatedAt: usageAt } } : {}) } } },
      }));
    const edit = (call: string, startedAt: string, more: object = {}) =>
      step(call, { type: "file_change", status: "running", output: undefined, input: undefined, startedAt, providerTurnId: TURN, ...more });
    const batch = (more: object = {}) => [edit("e1", "2026-12-20T11:00:00Z", more), edit("e2", "2026-12-20T11:00:04Z", more), edit("e3", "2026-12-20T11:00:08Z", more)];

    it("does not stop slow edits while the message is still being written, and asks once it is whole", async () => {
      // Its usage was written at the message's start, before the first block.
      turn("2026-12-20T10:59:58Z");
      show(...batch());
      await vi.advanceTimersByTimeAsync(4 * WAIT_MS);
      expect(asked).toEqual([]);
      expect(stop).not.toHaveBeenCalled();
      // The message ends; Claude asks the hook about each call.
      ["e1", "e2", "e3"].forEach((call) => heard.add(call));
      turn("2026-12-20T11:00:12Z");
      await vi.advanceTimersByTimeAsync(WAIT_MS);
      // The first runs; the others wait behind it.
      expect(asked).toEqual(["e1"]);
      show(...batch({ status: "completed" }));
      await settled();
      expect(asked.sort()).toEqual(["e1", "e2", "e3"]);
      expect(stop).not.toHaveBeenCalled();
    });

    it("does not stop a single long Write while Claude still writes it, however long, and stops it unheard once it is whole", async () => {
      turn("2026-12-20T10:59:58Z");
      // A 14 KB file: its one call reads running for long before the message ends.
      show(edit("w1", "2026-12-20T11:00:00Z", { type: "file_change" }));
      await vi.advanceTimersByTimeAsync(12 * WAIT_MS);
      expect(asked).toEqual([]);
      expect(stop).not.toHaveBeenCalled();
      // The message ends and its hook is not heard: the watch still stops it.
      turn("2026-12-20T11:01:00Z");
      await vi.advanceTimersByTimeAsync(WAIT_MS);
      expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
    });

    it("still stops a call of the batch its hook never heard, once the message is whole", async () => {
      turn("2026-12-20T10:59:58Z");
      heard.add("e1");
      heard.add("e2");
      show(...batch());
      await vi.advanceTimersByTimeAsync(4 * WAIT_MS);
      turn("2026-12-20T11:00:12Z");
      // The two before it are done: it runs.
      show(...batch().map((one, at) => (at < 2 ? { ...one, status: "completed" } : one)));
      await vi.advanceTimersByTimeAsync(WAIT_MS - 1);
      expect(stop).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
    });

    // Claude refuses a stop of a task that had ended at once, and writes that down when the message it is still writing ends.
    const refused = () => step("over", { type: "dynamic_tool", toolName: "TaskStop", status: "failed", output: undefined, outputOmitted: true, startedAt: "2026-12-20T11:00:00Z", providerTurnId: TURN });

    it("does not stop a call Claude refused while the rest of its message is still being written, however long", async () => {
      turn("2026-12-20T10:59:58Z");
      show(refused());
      await vi.advanceTimersByTimeAsync(20 * FAILED_AGAIN_MS);
      expect(stop).not.toHaveBeenCalled();
      // The message ends, and its transcript says the call never ran.
      turn("2026-12-20T11:00:20Z");
      heard.add("over");
      await vi.advanceTimersByTimeAsync(FAILED_AGAIN_MS);
      expect(asked).toEqual(["over", "over"]);
      expect(stop).not.toHaveBeenCalled();
      expect(chatStore.getState().chats.n1.errors).toEqual([]);
    });

    it("still stops a failed call nothing accounts for, once its message is whole or its turn is over", async () => {
      for (const end of [() => turn("2026-12-20T11:00:20Z"), () => turn("2026-12-20T10:59:58Z", "completed")]) {
        unwatch();
        stop.mockClear();
        chatStore.setState({ chats: { n1: emptyChat }, links: {} });
        unwatch = watchUnheard(stop);
        turn("2026-12-20T10:59:58Z");
        show(refused());
        await vi.advanceTimersByTimeAsync(20 * FAILED_AGAIN_MS);
        expect(stop).not.toHaveBeenCalled();
        end();
        await vi.advanceTimersByTimeAsync(FAILED_AGAIN_MS - 1);
        expect(stop).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
      }
    });

    it("still stops at once a call that ran unheard beside a refused one, its message whole or not", async () => {
      turn("2026-12-20T10:59:58Z");
      show(refused(), edit("w1", "2026-12-20T11:00:01Z", { status: "completed" }));
      await settled();
      expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
    });

    it("lets a refused call of a chat closed meanwhile be", async () => {
      turn("2026-12-20T10:59:58Z");
      show(refused());
      await settled();
      chatStore.setState({ chats: {}, links: {} });
      await vi.advanceTimersByTimeAsync(2 * FAILED_AGAIN_MS);
      expect(asked).toEqual(["over"]);
      expect(stop).not.toHaveBeenCalled();
    });

    // Claude runs the calls of one message one after the other: the hook of a second one is asked when the first is over.
    const bash = (call: string, startedAt: string, more: object = {}) => edit(call, startedAt, { type: "command_execution", ...more });
    const FIRST = "2026-12-20T11:00:00Z";
    const SECOND = "2026-12-20T11:00:01Z";

    it("does not stop a second command waiting behind a slow one, whose clock starts when the first ends", async () => {
      turn("2026-12-20T11:00:02Z");
      heard.add("install");
      show(bash("install", FIRST), bash("cat", SECOND));
      await vi.advanceTimersByTimeAsync(20 * WAIT_MS);
      expect(stop).not.toHaveBeenCalled();
      expect(asked).toEqual(["install"]);
      // The first ends; the second runs, and its hook is not heard.
      show(bash("install", FIRST, { status: "completed" }), bash("cat", SECOND));
      await vi.advanceTimersByTimeAsync(WAIT_MS - 1);
      expect(stop).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
    });

    it("does not stop a command waiting behind a call of an MCP server, and stops it unheard once that ended", async () => {
      turn("2026-12-20T11:00:02Z");
      // The server is told of it, and answers that it is no call of its guard's (`heard_calls.rs` heard_in_chats).
      heard.add("msg");
      const message = (status: string) => step("msg", { type: "dynamic_tool", toolName: "mcp__dummyplane__message_agent", status, startedAt: FIRST, providerTurnId: TURN, output: undefined, input: undefined });
      show(message("running"), bash("du", SECOND));
      await vi.advanceTimersByTimeAsync(4 * WAIT_MS);
      expect(stop).not.toHaveBeenCalled();
      expect(asked).toEqual(["msg"]);
      show(message("completed"), bash("du", SECOND));
      await vi.advanceTimersByTimeAsync(WAIT_MS);
      expect(asked).toEqual(["msg", "du"]);
      expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
    });

    it("tells which of two waits when both began in the same millisecond, by their place", async () => {
      turn("2026-12-20T11:00:02Z");
      heard.add("slow");
      show(bash("last", FIRST, { ordinal: 1_000_003 }), bash("slow", FIRST, { ordinal: 1_000_002 }));
      await vi.advanceTimersByTimeAsync(4 * WAIT_MS);
      expect(stop).not.toHaveBeenCalled();
      expect(asked).toEqual(["slow"]);
      // Its turn comes, unheard: stopped as any.
      show(bash("last", FIRST, { ordinal: 1_000_003 }), bash("slow", FIRST, { ordinal: 1_000_002, status: "completed" }));
      await vi.advanceTimersByTimeAsync(WAIT_MS);
      expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
    });

    it("does not count one that began to wait before the first was seen", async () => {
      turn("2026-12-20T11:00:02Z");
      heard.add("install");
      show(bash("cat", SECOND));
      await vi.advanceTimersByTimeAsync(WAIT_MS / 2);
      show(bash("install", FIRST), bash("cat", SECOND));
      await vi.advanceTimersByTimeAsync(4 * WAIT_MS);
      expect(stop).not.toHaveBeenCalled();
    });

    it("still stops the first of a message, unheard, whatever waits behind it, and a waiting one that ran", async () => {
      turn("2026-12-20T11:00:02Z");
      show(bash("rm", FIRST), bash("cat", SECOND));
      await vi.advanceTimersByTimeAsync(WAIT_MS);
      expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
      stop.mockClear();
      heard.add("long");
      show(bash("long", FIRST), bash("ran", SECOND, { status: "completed" }));
      await settled();
      expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
    });

    it("still stops a nested agent's own long call, which does not wait for the agent's step to end", async () => {
      turn("2026-12-20T11:00:02Z");
      heard.add("agent");
      show(edit("agent", FIRST, { type: "dynamic_tool", toolName: "Agent" }), bash("rm", SECOND));
      await vi.advanceTimersByTimeAsync(WAIT_MS);
      expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
    });

    it("still stops a long unasked Bash delete of a whole message", async () => {
      turn("2026-12-20T11:00:01Z");
      show(step("rm", { status: "running", output: undefined, input: "rm -rf build", providerTurnId: TURN }));
      await vi.advanceTimersByTimeAsync(WAIT_MS);
      expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
    });

    it("waits from the step's start, as before, when the turn says nothing of its usage", async () => {
      turn(null);
      show(edit("e1", "2026-12-20T11:00:00Z"));
      await vi.advanceTimersByTimeAsync(WAIT_MS);
      expect(stop).toHaveBeenCalledExactlyOnceWith("n1");
    });
  });
});
