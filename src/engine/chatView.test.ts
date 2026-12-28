import { describe, expect, it } from "vitest";
import { feedInput, rewindInput, secretsAsked, stepFailed, threadRequests, waitingOn } from "./chatView";
import { applyItem, chatPhase, emptyChat, type ChatState } from "./reducer";

let sequence = 0;
const event = (type: string, payload: Record<string, unknown>) => ({ kind: "event", sequence: ++sequence, event: { type, runId: payload.runId, payload } });
const run = (ordinal: number, status: string) => event("run.updated", { id: `run-${ordinal}`, ordinal, status });
const item = (id: string, type: string, ordinal: number, more: Record<string, unknown> = {}) =>
  event("turn-item.updated", { id, type, runId: `run-${Math.floor(ordinal / 1_000_000)}`, ordinal, status: "completed", ...more });
const apply = (state: ChatState, ...items: unknown[]) => items.reduce<ChatState>(applyItem, state);
const ids = (state: ChatState) => state.entries.map((entry) => entry.id);
const at = (second: number) => `2026-06-20T00:00:0${second}.000Z`;

const helper = (status: string) => item("helper", "subagent", 1_000_002, { status, title: null, prompt: "Read the tests\nthen say which fail", childThreadId: "child-1", result: null });
const todo = (more: Record<string, unknown> = {}) => item("todo", "todo_list", 1_000_003, { title: null, planId: "plan-1", steps: [{ id: "s1", text: "Read", status: "running" }], ...more });

describe("what the chat's list is made from", () => {
  it("keeps sub-agents and plans in the conversation, with what each is", () => {
    const state = apply(emptyChat, run(1, "running"), helper("running"), todo());
    expect(ids(state)).toEqual(["helper", "todo"]);
    const input = feedInput(state);
    expect(input.state).toBe(state);
    expect(input.agents).toEqual({ helper: { title: "Read the tests", childThreadId: "child-1", prompt: "Read the tests\nthen say which fail", result: "" } });
    expect(input.plans).toEqual({ todo: [{ text: "Read", status: "running" }] });
  });

  it("takes a plan's steps from the plan itself once the engine sent it", () => {
    const plan = event("plan.updated", { id: "plan-1", kind: "todo_list", steps: [{ id: "s1", text: "Read", status: "completed" }] });
    expect(feedInput(apply(emptyChat, run(1, "running"), todo(), plan)).plans).toEqual({ todo: [{ text: "Read", status: "completed" }] });
    expect(feedInput(apply(emptyChat, run(1, "running"), plan, todo())).plans).toEqual({ todo: [{ text: "Read", status: "completed" }] });
  });

  it("gives the time of a step, of a message by its own id, and the files of a change", () => {
    const state = apply(
      emptyChat,
      run(1, "completed"),
      item("edit", "file_change", 1_000_002, { fileName: "a.ts", changes: [{ operation: "update", path: "a.ts" }, { operation: "create", path: "b.ts" }], startedAt: at(1), completedAt: at(3) }),
      item("item-m", "assistant_message", 1_000_003, { messageId: "m", startedAt: at(4), completedAt: null }),
    );
    expect(feedInput(state).times).toEqual({ edit: { startedAt: at(1), completedAt: at(3) }, m: { startedAt: at(4), completedAt: null } });
    expect(feedInput(state).changes).toEqual({ edit: ["a.ts", "b.ts"] });
  });

  it("is not made again while a reply streams", () => {
    const state = apply(emptyChat, run(1, "running"), helper("running"), todo());
    const streamed = apply(state, { kind: "text-delta", sequence: ++sequence, target: "message", id: "m", offset: 0, chunk: "Hel" });
    expect(feedInput(streamed).times).toBe(feedInput(state).times);
    expect(feedInput(streamed).agents).toBe(feedInput(state).agents);
  });

  it("is the same from the snapshot as live", () => {
    const live = [run(1, "running"), helper("running"), todo()];
    const snapshot = {
      kind: "snapshot",
      snapshotSequence: sequence,
      projection: {
        thread: { id: "t" },
        runs: [live[0].event.payload],
        turnItems: [live[1].event.payload, live[2].event.payload],
        plans: [{ id: "plan-1", kind: "todo_list", steps: [{ id: "s1", text: "Read", status: "completed" }] }],
      },
    };
    const input = feedInput(apply(emptyChat, snapshot));
    expect(input.agents).toEqual(feedInput(apply(emptyChat, ...live)).agents);
    expect(input.plans).toEqual({ todo: [{ text: "Read", status: "completed" }] });
  });
});

describe("a chat that was taken back", () => {
  const message = (id: string, role: string, ofRun: number) => event("message.updated", { id, role, text: id, streaming: false, runId: `run-${ofRun}` });
  const two = () => apply(emptyChat, run(1, "completed"), message("q1", "user", 1), message("a1", "assistant", 1), run(2, "completed"), message("q2", "user", 2), item("cmd", "command_execution", 2_000_002, { title: "ls" }));

  it("no longer shows what was undone, and reads as the turn before it ended", () => {
    const state = apply(two(), run(1, "failed"), run(2, "rolled_back"));
    expect(ids(state)).toEqual(["q1", "a1"]);
    expect(chatPhase(state)).toBe("failed");
  });

  it("does not bring an undone turn back when the engine says something late about it", () => {
    const state = apply(two(), run(2, "rolled_back"), message("a2", "assistant", 2), item("late", "command_execution", 2_000_003, { title: "late" }));
    expect(ids(state)).toEqual(["q1", "a1"]);
  });

  it("goes on after the undone turn, whose number is not used again", () => {
    expect(ids(apply(two(), run(2, "rolled_back"), run(3, "running"), message("q3", "user", 3)))).toEqual(["q1", "a1", "q3"]);
  });
});

describe("what the approval and rewind rules read", () => {
  it("is what the engine last said, whole", () => {
    const state = apply(
      emptyChat,
      run(1, "running"),
      item("item-q", "user_message", 1_000_001, { messageId: "q", inputIntent: "turn_start" }),
      event("runtime-request.updated", { id: "r1", kind: "command", status: "pending", responseCapability: { type: "live", supportsFeedback: true } }),
      event("checkpoint.captured", { id: "c0", scopeId: "s", runId: null, appRunOrdinal: null, ordinalWithinScope: 0, status: "missing" }),
      event("checkpoint.captured", { id: "c0", scopeId: "s", runId: null, appRunOrdinal: null, ordinalWithinScope: 0, status: "ready" }),
    );
    expect(threadRequests("t1", state)).toEqual({
      threadId: "t1",
      runtimeRequests: [expect.objectContaining({ id: "r1", responseCapability: { type: "live", supportsFeedback: true } })],
      turnItems: [expect.objectContaining({ id: "item-q", inputIntent: "turn_start" })],
    });
    expect(rewindInput(state)).toMatchObject({
      runs: [{ id: "run-1", ordinal: 1, status: "running" }],
      checkpoints: [{ id: "c0", status: "ready", ordinalWithinScope: 0 }],
      turnItems: [{ type: "user_message", messageId: "q" }],
    });
  });
});

describe("the thread's own record", () => {
  it("is the engine's newest, from the snapshot and from any news that carries it whole", () => {
    const thread = { id: "t", projectId: "p", title: "One", worktreePath: null };
    const opened = apply(emptyChat, { kind: "snapshot", snapshotSequence: sequence, projection: { thread, subagents: [{ id: "n1", childThreadId: "c1" }] } });
    expect(opened.records.thread).toEqual(thread);
    expect(opened.records.subagents).toEqual({ n1: { id: "n1", childThreadId: "c1" } });
    const moved = apply(opened, event("thread.metadata-updated", { ...thread, worktreePath: "C:/w" }), event("subagent.updated", { id: "n1", childThreadId: "c1", status: "completed" }));
    expect(moved.records.thread).toMatchObject({ worktreePath: "C:/w" });
    expect(moved.records.subagents.n1).toMatchObject({ status: "completed" });
    // One that says a part only is not the thread.
    expect(apply(moved, event("thread.visit-recorded", { threadId: "t", visitedAt: at(1) })).records.thread).toBe(moved.records.thread);
  });
});

describe("opening a very long chat", () => {
  it("does not take longer and longer with each step", () => {
    const projection = (count: number) => ({
      kind: "snapshot",
      snapshotSequence: 1,
      projection: {
        thread: { id: "t" },
        runs: Array.from({ length: count / 20 }, (_, i) => ({ id: `run-${i + 1}`, ordinal: i + 1, status: "completed" })),
        messages: [],
        turnItems: Array.from({ length: count }, (_, i) => ({ id: `i${i}`, type: "command_execution", title: "ls", status: "completed", runId: `run-${Math.floor(i / 20) + 1}`, ordinal: (Math.floor(i / 20) + 1) * 1_000_000 + (i % 20) + 1 })),
      },
    });
    const took = (count: number) => {
      const snapshot = projection(count);
      const from = performance.now();
      expect(applyItem(emptyChat, snapshot).entries).toHaveLength(count);
      return performance.now() - from;
    };
    took(1_000);
    // Four times the steps: about four times the work, never sixteen. The floor keeps a busy PC from failing it.
    const small = Math.max(took(2_000), 10);
    expect(took(8_000)).toBeLessThan(small * 10);
  });
});

describe("how often the engine's records are gone through", () => {
  /** A chat whose records count each time they are gone through, whole. */
  function counted() {
    const state = apply(emptyChat, run(1, "running"), item("secret", "secret_request", 1_000_001, { label: "Token", secretStatus: "pending" }), item("step", "command_execution", 1_000_002, { input: "ls" }));
    let readings = 0;
    const items = new Proxy(state.records.items, { ownKeys: (target) => (readings++, Reflect.ownKeys(target)) });
    return { state: { ...state, records: { ...state.records, items } }, readings: () => readings };
  }
  const piece = (state: ChatState, offset: number) => apply(state, { kind: "text-delta", sequence: ++sequence, target: "message", id: "m", offset, chunk: "x" });

  it("is once for what waits on the person, whoever asks and however much text streams", () => {
    const { state, readings } = counted();
    // The lists ask with no thread, the chat with its own: each reads once.
    const ask = (chat: ChatState) => [waitingOn("", chat), waitingOn("thread-1", chat)];
    ask(state);
    const before = readings();
    let streamed = state;
    for (let offset = 0; offset < 5; offset++) ask((streamed = piece(streamed, offset)));
    expect(readings()).toBe(before);
  });

  it("is once for the secrets asked for", () => {
    const { state, readings } = counted();
    expect(secretsAsked(state).map(({ id }) => id)).toEqual(["secret"]);
    const before = readings();
    expect(secretsAsked(piece(state, 0))).toBe(secretsAsked(state));
    expect(readings()).toBe(before);
  });

  it("is once for a step's output, until the step changes", () => {
    let readings = 0;
    const printed = { id: "step", type: "command_execution", runId: "run-1", ordinal: 1_000_002, status: "completed", input: "ls" };
    const state = apply(emptyChat, run(1, "running"), event("turn-item.updated", Object.defineProperty({ ...printed }, "output", { enumerable: true, get: () => (readings++, "ls: command not found") })));
    expect([stepFailed(state, "step"), stepFailed(state, "step"), stepFailed(piece(state, 0), "step")]).toEqual([true, true, true]);
    expect(readings).toBe(1);
    expect(stepFailed(apply(state, event("turn-item.updated", { ...printed, output: "a.ts" })), "step")).toBe(false);
  });
});
