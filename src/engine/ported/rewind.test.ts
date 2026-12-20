/*
 * Cases ported from T3 Code v0.1.16, apps/web/src/session-logic.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { planSteps, rewindTargets, type RewindCheckpoint, type RewindRun, type RewindTurnItem } from "../rewind";

const run = (ordinal: number, status = "completed"): RewindRun => ({ id: `run-${ordinal}`, ordinal, status });
const checkpoint = (ordinal: number, status = "ready"): RewindCheckpoint => ({ id: `cp-${ordinal}`, scopeId: "root", runId: `run-${ordinal}`, appRunOrdinal: ordinal, status });
const said = (ordinal: number, messageId = `m-${ordinal}`, inputIntent = "turn_start"): RewindTurnItem => ({ type: "user_message", runId: `run-${ordinal}`, messageId, inputIntent });
const replied = (ordinal: number): RewindTurnItem => ({ type: "assistant_message", runId: `run-${ordinal}`, messageId: `a-${ordinal}` });
const fromStart = (ordinal: number) => ({ runId: `run-${ordinal}`, to: "start" as const });
const after = (ordinal: number, previous: number) => ({ runId: `run-${ordinal}`, to: { scopeId: "root", checkpointId: `cp-${previous}` } });
/** A chat where the person wrote once in each of these runs. */
const chat = (runs: RewindRun[], checkpoints: RewindCheckpoint[]) =>
  rewindTargets({ runs, checkpoints, turnItems: runs.flatMap((r) => [said(r.ordinal), replied(r.ordinal)]) });

describe("the messages a person can edit or go back to", () => {
  it("offers the message that started a run, never one that steered it later", () => {
    const targets = rewindTargets({
      runs: [run(1), run(2)],
      checkpoints: [checkpoint(1), checkpoint(2)],
      turnItems: [said(1, "m-start"), said(1, "m-steer", "steer"), said(1, "m-promoted", "promoted_queued_to_steer"), replied(1), said(2, "m-queued", "queued_turn"), replied(2)],
    });
    expect(targets).toEqual({ "m-start": fromStart(1), "m-queued": after(2, 1) });
  });

  it("keeps messages editable around runs that were stopped or rewound", () => {
    const runs = [run(1, "rolled_back"), run(2), run(3, "rolled_back"), run(4), run(5, "interrupted")];
    expect(chat(runs, [checkpoint(2), checkpoint(3, "stale"), checkpoint(4)])).toEqual({ "m-2": fromStart(2), "m-4": after(4, 2), "m-5": after(5, 4) });
    // With no snapshot of the files, or a failed one, the place in the conversation still holds.
    expect(chat([run(1), run(2), run(3)], [checkpoint(1, "missing"), checkpoint(2, "error")])).toEqual({ "m-1": fromStart(1), "m-2": after(2, 1), "m-3": after(3, 2) });
  });

  it("goes back to a run the agent woke for by itself, though nobody wrote in it", () => {
    const targets = rewindTargets({
      runs: [run(1), run(2), run(3)],
      checkpoints: [checkpoint(1), checkpoint(2), checkpoint(3)],
      turnItems: [said(1), { type: "notification", runId: "run-2" }, said(3)],
    });
    expect(targets).toEqual({ "m-1": fromStart(1), "m-3": after(3, 2) });
  });

  it("offers nothing for a run still at work", () => {
    for (const status of ["preparing", "queued", "starting", "running", "waiting"]) {
      expect(chat([run(1), run(2, status)], [checkpoint(1)])).toEqual({ "m-1": fromStart(1) });
    }
  });

  it("offers nothing when the checkpoint before a message is not known", () => {
    expect(chat([run(1), run(2)], [checkpoint(2)])).toEqual({ "m-1": fromStart(1) });
    expect(chat([run(1), run(2)], [checkpoint(1, "stale"), checkpoint(2)])).toEqual({ "m-1": fromStart(1) });
    // Earlier history is not loaded: what came before the first run held is unknown, not the start of the chat.
    expect(chat([run(4), run(5)], [checkpoint(4), checkpoint(5)])).toEqual({ "m-5": after(5, 4) });
    expect(chat([run(1), run(100), run(101)], [checkpoint(1), checkpoint(99), checkpoint(100)])).toEqual({ "m-1": fromStart(1), "m-101": after(101, 100) });
  });

  it("lets a cancelled run's message be edited, but has no checkpoint of that run to go back to", () => {
    const targets = chat([run(1), run(2, "cancelled"), run(3)], [checkpoint(1), checkpoint(3)]);
    expect(targets).toEqual({ "m-1": fromStart(1), "m-2": after(2, 1) });
  });

  it("never goes back to the checkpoint of a tracked repository", () => {
    const repository = (id: string): RewindCheckpoint => ({ id, scopeId: "example-project", runId: "run-1", appRunOrdinal: null, status: "ready" });
    expect(chat([run(1), run(2)], [repository("cp-repo-before"), checkpoint(1), repository("cp-repo-after")])).toEqual({ "m-1": fromStart(1), "m-2": after(2, 1) });
    expect(chat([run(1), run(2)], [repository("cp-repo-before")])).toEqual({ "m-1": fromStart(1) });
  });

  it("sends the first message back to the start of the chat, and leaves inherited messages alone", () => {
    // A forked chat shows its source's messages; their runs are not this chat's.
    const inherited: RewindTurnItem = { type: "user_message", runId: "parent-run-7", messageId: "m-inherited", inputIntent: "turn_start" };
    const targets = rewindTargets({ runs: [run(1)], checkpoints: [checkpoint(1)], turnItems: [inherited, said(1), replied(1)] });
    expect(targets).toEqual({ "m-1": fromStart(1) });
  });
});

describe("the steps of the chat's plan", () => {
  const step = (id: string, status: string) => ({ id, text: `Step ${id}`, status });
  const plan = (ordinal: number, ...steps: ReturnType<typeof step>[]): RewindTurnItem => ({ type: "todo_list", runId: `run-${ordinal}`, steps });
  const shown = (id: string, state: string) => ({ id, text: `Step ${id}`, state });

  it("lists the newest plan's steps with their states, whichever order the plans come in", () => {
    const steps = planSteps({
      runs: [run(1), run(2, "running")],
      turnItems: [plan(2, step("read", "completed"), step("write", "running"), step("check", "pending")), plan(1, step("old", "pending"))],
    });
    expect(steps).toEqual([shown("read", "completed"), shown("write", "running"), shown("check", "pending")]);
  });

  it("lists no steps with no plan or an emptied one, and not those of a rewound run", () => {
    expect(planSteps({ runs: [run(1)], turnItems: [said(1)] })).toEqual([]);
    // An emptied plan is still the newest: the one before it does not come back.
    expect(planSteps({ runs: [run(1), run(2)], turnItems: [plan(1, step("old", "completed")), plan(2)] })).toEqual([]);
    expect(planSteps({ runs: [run(1), run(2, "rolled_back")], turnItems: [plan(1, step("kept", "completed")), plan(2, step("undone", "pending"))] })).toEqual([
      shown("kept", "completed"),
    ]);
  });
});
