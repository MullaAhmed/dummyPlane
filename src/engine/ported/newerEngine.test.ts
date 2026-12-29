/*
 * Cases ported from upstream v0.1.16, packages/contracts/src/orchestrationV2.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { applyItem, chatPhase, emptyChat, type ChatState } from "../reducer";

/** The chat reads what an engine newer than this app sends: what it does not know is left out, never fatal. */
const event = (sequence: number, type: string, payload: unknown) => ({ kind: "event", sequence, event: { id: `event-${sequence}`, type, runId: "run-1", payload } });
const said = (id: string, text: string) => ({ id, role: "assistant", text, streaming: false, runId: "run-1" });
const turnItem = (id: string, type: string, extra: Record<string, unknown>) => ({ id, type, threadId: "thread-1", runId: "run-1", ordinal: 1, status: "completed", title: null, ...extra });
const after = (...items: unknown[]) => items.reduce<ChatState>(applyItem, emptyChat);
const ids = (state: ChatState) => state.entries.map((entry) => entry.id);

describe("an engine newer than the app", () => {
  it("sends an event of a type not known here: it is skipped, those around it are not", () => {
    const state = after(
      event(1, "run.created", { id: "run-1", ordinal: 1, status: "running" }),
      event(2, "message.updated", said("m-1", "before")),
      event(3, "run.from-a-future-engine", { runId: "run-1" }),
      event(4, "message.updated", said("m-2", "after")),
    );
    expect(ids(state)).toEqual(["m-1", "m-2"]);
    expect(chatPhase(state)).toBe("running");
  });

  it("sends a step of a type not known here, with no words to show: no blank line, in a snapshot or live", () => {
    const known = turnItem("item-known", "system_notice", { message: "Hello" });
    const future = (id: string) => turnItem(id, "hologram", { beam: "ref-1" });
    const snapshot = { kind: "snapshot", snapshotSequence: 5, projection: { thread: { id: "thread-1" }, runs: [], messages: [], turnItems: [future("item-a"), known], runtimeRequests: [] } };
    const state = after(snapshot, event(6, "turn-item.updated", future("item-b")), event(7, "message.updated", said("m-1", "after")));
    expect(ids(state)).toEqual(["item-known", "m-1"]);
  });

  it("sends a step of a type not known here that has a title: it is said in one line", () => {
    const state = after(event(1, "turn-item.updated", turnItem("item-a", "hologram", { title: "Projected the plan" })));
    expect(state.entries).toEqual([expect.objectContaining({ id: "item-a", kind: "tool", title: "Projected the plan" })]);
  });

  it("drops or empties a field: nothing throws, and what can be read is kept", () => {
    const state = after(
      { kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "thread-1" }, turnItems: [null, 3, { id: "x" }], messages: [{}], runs: null } },
      { kind: "hologram", sequence: 2 },
      { kind: "event", sequence: 3 },
      event(4, "message.updated", null),
      event(5, "run.updated", { id: "run-1", status: "a-new-status" }),
      event(6, "message.updated", said("m-1", "still here")),
    );
    expect(ids(state)).toEqual(["m-1"]);
    expect(state.launched).toBe(true);
  });
});
