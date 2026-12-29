/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/threadExecution.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { activeRun, applyItem, chatPhase, emptyChat, withStopAsked, type ChatState } from "../reducer";

const run = (sequence: number, ordinal: number, status: string, more: Record<string, unknown> = {}) => ({
  kind: "event",
  sequence,
  event: { type: "run.updated", payload: { id: `run-${ordinal}`, ordinal, status, ...more } },
});
const after = (...items: unknown[]) => items.reduce<ChatState>(applyItem, emptyChat);

/** What the chat's state says, and which run its Stop would stop. */
describe("where a chat stands", () => {
  it("is at the work under way, not at the message queued behind it: Stop stops the work", () => {
    const state = after(run(1, 1, "running"), run(2, 2, "queued"));
    expect(activeRun(state)?.id).toBe("run-1");
    expect(chatPhase(state)).toBe("running");
    expect(chatPhase(withStopAsked(state, "run-1"))).toBe("stopping");
  });

  it("offers no Stop for a message that only waits its turn", () => {
    const state = after(run(1, 1, "completed"), run(2, 2, "queued"));
    expect(activeRun(state)).toBeUndefined();
    expect(chatPhase(state)).toBe("queued");
  });

  it("offers Stop from the first moment of a run, before the agent is there", () => {
    for (const status of ["preparing", "starting"]) {
      const state = after(run(1, 1, status));
      expect(activeRun(state)?.id).toBe("run-1");
      expect(chatPhase(state)).toBe("running");
    }
  });

  it("does not carry a failure over to the run after it", () => {
    const failed = after(run(1, 1, "failed"));
    expect(chatPhase(failed)).toBe("failed");
    expect(chatPhase([run(2, 2, "starting")].reduce<ChatState>(applyItem, failed))).toBe("running");
    expect(chatPhase([run(2, 2, "completed")].reduce<ChatState>(applyItem, failed))).toBe("idle");
  });

  it("reads as the run that was stopped while its queue is held, not as work to come", () => {
    const held = after(run(1, 1, "interrupted"), run(2, 2, "queued", { queueHeld: true }));
    expect(chatPhase(held)).toBe("interrupted");
    expect(chatPhase([run(3, 2, "queued", { queueHeld: false })].reduce<ChatState>(applyItem, held))).toBe("queued");
  });

  it("settles a run taken back with a rewind", () => {
    const state = after(run(1, 1, "completed"), run(2, 2, "rolled_back"));
    expect(activeRun(state)).toBeUndefined();
    expect(chatPhase(state)).toBe("idle");
  });
});
