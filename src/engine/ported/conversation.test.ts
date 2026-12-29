/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/orchestrationV2Projection.test.ts, threadStream.test.ts and threadWorkflows.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { applyItem, emptyChat, queuedMessages, withSent, type ChatState } from "../reducer";

let sequence = 0;
const event = (type: string, payload: Record<string, unknown>) => ({ kind: "event", sequence: ++sequence, event: { type, runId: payload.runId, payload } });
const run = (ordinal: number, status: string, more: Record<string, unknown> = {}) => event("run.updated", { id: `run-${ordinal}`, ordinal, status, ...more });
const message = (id: string, text: string, ofRun = 1, more: Record<string, unknown> = {}) =>
  event("message.updated", { id, role: "assistant", text, streaming: false, runId: `run-${ofRun}`, ...more });
/** A message's place: the engine says it on a turn item of its own, which names the message. */
const placed = (messageId: string, ordinal: number, ofRun = 1, more: Record<string, unknown> = {}) =>
  event("turn-item.updated", { id: `item-${messageId}`, type: "assistant_message", messageId, runId: `run-${ofRun}`, ordinal, status: "completed", ...more });
const command = (id: string, ordinal: number, ofRun = 1, more: Record<string, unknown> = {}) =>
  event("turn-item.updated", { id, type: "command_execution", runId: `run-${ofRun}`, ordinal, status: "completed", title: id, ...more });
const piece = (id: string, offset: number, chunk: string) => ({ kind: "text-delta", sequence: ++sequence, target: "message", id, offset, chunk });
const apply = (state: ChatState, ...items: unknown[]) => items.reduce<ChatState>(applyItem, state);
const ids = (state: ChatState) => state.entries.map((entry) => entry.id);
const textOf = (state: ChatState, id: string) => state.entries.find((entry) => entry.id === id && entry.kind === "message") as { text: string } | undefined;

describe("the order of a conversation", () => {
  it("is the engine's: what comes late goes where it belongs, not last", () => {
    const state = apply(emptyChat, run(1, "running"), command("late-shown", 1_000_005), command("first", 1_000_002), message("answer", "Done"), placed("answer", 1_000_003));
    expect(ids(state)).toEqual(["first", "answer", "late-shown"]);
  });

  it("follows a step that moved", () => {
    const state = apply(emptyChat, run(1, "running"), command("a", 1_000_001), command("b", 1_000_002));
    expect(ids(apply(state, command("a", 1_000_004)))).toEqual(["b", "a"]);
  });

  it("is the same from the snapshot as live", () => {
    const items = [
      { id: "b", type: "command_execution", runId: "run-1", ordinal: 1_000_002, status: "completed", title: "b" },
      { id: "item-m", type: "assistant_message", messageId: "m", runId: "run-1", ordinal: 1_000_003, status: "completed" },
      { id: "a", type: "command_execution", runId: "run-1", ordinal: 1_000_001, status: "completed", title: "a" },
    ];
    const runs = [{ id: "run-1", ordinal: 1, status: "running" }];
    const snapshot = { kind: "snapshot", snapshotSequence: sequence, projection: { thread: { id: "t" }, runs, messages: [{ id: "m", role: "assistant", text: "Hi", runId: "run-1" }], turnItems: items } };
    expect(ids(apply(emptyChat, snapshot, command("a2", 1_000_001.5)))).toEqual(["a", "a2", "b", "m"]);
  });
});

describe("live text", () => {
  it("never shows text with a hole in it: a piece was lost, and the chat is to be read again", () => {
    const state = apply(emptyChat, run(1, "running"), piece("m", 0, "Hel"), piece("m", 3, "lo"));
    expect(textOf(state, "m")?.text).toBe("Hello");
    expect(state.missed).toBe(false);
    const holed = apply(state, piece("m", 99, " CORRUPT"));
    expect(textOf(holed, "m")?.text).toBe("Hello");
    expect(holed.missed).toBe(true);
    // The full read settles it.
    const snapshot = { kind: "snapshot", snapshotSequence: sequence, projection: { thread: { id: "t" }, runs: [], messages: [{ id: "m", role: "assistant", text: "Hello again", runId: "run-1" }], turnItems: [] } };
    expect(apply(holed, snapshot)).toMatchObject({ missed: false });
    expect(textOf(apply(holed, snapshot), "m")?.text).toBe("Hello again");
  });
});

describe("a message sent while the agent works", () => {
  const queued = (id: string, ofRun: number, text: string, more: Record<string, unknown> = {}) => [
    message(id, text, ofRun, { role: "user" }),
    event("turn-item.updated", { id: `item-${id}`, type: "user_message", messageId: id, runId: `run-${ofRun}`, ordinal: ofRun * 1_000_000 + 1, status: "pending", inputIntent: "queued_turn", text, ...more }),
  ];

  it("waits out of the conversation, in the queue, until its turn starts", () => {
    const working = apply(emptyChat, run(1, "running"), command("step", 1_000_002));
    const waiting = apply(working, run(2, "queued", { queuePosition: 1 }), ...queued("next", 2, "And the tests"));
    expect(ids(waiting)).toEqual(["step"]);
    expect(queuedMessages(waiting)).toEqual([{ runId: "run-2", messageId: "next", text: "And the tests", held: false }]);

    const started = apply(waiting, run(1, "completed"), run(2, "starting"));
    expect(ids(started)).toEqual(["step", "next"]);
    expect(queuedMessages(started)).toEqual([]);
  });

  it("stays in view when nothing is ahead of it: it does not leave and come back while its turn starts", () => {
    const sent = withSent(apply(emptyChat, run(1, "completed")), "next", "Go on");
    const echoed = apply(sent, run(2, "queued", { queuePosition: 1 }), ...queued("next", 2, "Go on"));
    expect(ids(echoed)).toEqual(["next"]);
    expect(queuedMessages(echoed)).toEqual([]);
    // Held, it waits: the run before was stopped, and nothing moves until it is resumed.
    expect(ids(apply(echoed, run(2, "queued", { queuePosition: 1, queueHeld: true })))).toEqual([]);
  });

  it("is in the conversation whichever the engine says first, the start or the message", () => {
    const working = apply(emptyChat, run(1, "completed"), run(2, "queued"), ...queued("next", 2, "Go on"));
    const dispatched = queued("next", 2, "Go on", { status: "completed" });
    expect(ids(apply(working, ...dispatched, run(2, "starting")))).toEqual(["next"]);
    expect(ids(apply(working, run(2, "starting"), ...dispatched))).toEqual(["next"]);
  });

  it("is listed in the order the queue will run, moved ones included, and says when the queue is held", () => {
    const items = (a: number, b: number, held = false) => [run(2, "queued", { queuePosition: a, queueHeld: held }), run(3, "queued", { queuePosition: b, queueHeld: held })];
    const state = apply(emptyChat, run(1, "running"), ...items(1, 2), ...queued("one", 2, "One"), ...queued("two", 3, "Two"));
    expect(queuedMessages(state).map((entry) => entry.text)).toEqual(["One", "Two"]);
    const moved = apply(state, ...items(2, 1));
    expect(queuedMessages(moved).map((entry) => entry.text)).toEqual(["Two", "One"]);
    expect(queuedMessages(apply(moved, ...items(2, 1, true))).every((entry) => entry.held)).toBe(true);
  });

  it("leaves the queue when it is taken out of it, and never turns up in the conversation", () => {
    const state = apply(emptyChat, run(1, "running"), run(2, "queued", { queuePosition: 1 }), ...queued("next", 2, "Never mind"), run(2, "cancelled"));
    expect(queuedMessages(state)).toEqual([]);
    expect(ids(state)).toEqual([]);
  });

  it("stands where it was said when it steers the work under way", () => {
    const state = apply(
      emptyChat,
      run(1, "running"),
      command("before", 1_000_002),
      message("steer", "Use the other file", 1, { role: "user" }),
      event("turn-item.updated", { id: "item-steer", type: "user_message", messageId: "steer", runId: "run-1", ordinal: 1_000_003, status: "completed", inputIntent: "steer" }),
      command("after", 1_000_004),
    );
    expect(ids(state)).toEqual(["before", "steer", "after"]);
    expect(queuedMessages(state)).toEqual([]);
  });

  it("is not shown twice: drawn at once here, then queued by the engine", () => {
    const sent = withSent(apply(emptyChat, run(1, "running")), "next", "And the tests");
    expect(ids(sent)).toEqual(["next"]);
    const state = apply(sent, run(2, "queued", { queuePosition: 1 }), ...queued("next", 2, "And the tests"));
    expect(ids(state)).toEqual([]);
    expect(queuedMessages(state)).toHaveLength(1);
  });
});
