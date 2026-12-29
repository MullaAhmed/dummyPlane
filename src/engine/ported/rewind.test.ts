/*
 * Cases ported from upstream v0.1.16, apps/web/src/session-logic.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { planSteps, rewindCommand, rewindTargets, type RewindCheckpoint, type RewindRun, type RewindTurnItem } from "../rewind";

const run = (ordinal: number, status = "completed"): RewindRun => ({ id: `run-${ordinal}`, ordinal, status });
const root = "checkpoint-scope:thread:thread-1:name:root";
const checkpoint = (ordinal: number, status = "ready"): RewindCheckpoint => ({ id: `cp-${ordinal}`, scopeId: root, runId: `run-${ordinal}`, appRunOrdinal: ordinal, ordinalWithinScope: ordinal, status });
const baseline = (status = "ready"): RewindCheckpoint => ({ id: "cp-0", scopeId: root, runId: null, appRunOrdinal: null, ordinalWithinScope: 0, status });
const said = (ordinal: number, messageId = `m-${ordinal}`, inputIntent = "turn_start"): RewindTurnItem => ({ type: "user_message", runId: `run-${ordinal}`, messageId, inputIntent });
const replied = (ordinal: number): RewindTurnItem => ({ type: "assistant_message", runId: `run-${ordinal}`, messageId: `a-${ordinal}` });
const fromStart = (ordinal: number, files = true) => ({ runId: `run-${ordinal}`, to: { scopeId: root, checkpointId: "cp-0" }, start: true, files });
const after = (ordinal: number, previous: number, files = true) => ({ runId: `run-${ordinal}`, to: { scopeId: root, checkpointId: `cp-${previous}` }, start: false, files });
/** A chat where the person wrote once in each of these runs. */
const chat = (runs: RewindRun[], checkpoints: RewindCheckpoint[], worktreePath: string | null = "C:/w") =>
  rewindTargets({ runs, checkpoints: [baseline(), ...checkpoints], turnItems: runs.flatMap((r) => [said(r.ordinal), replied(r.ordinal)]), worktreePath });

describe("the messages a person can edit or go back to", () => {
  it("offers the message that started a run, never one that steered it later", () => {
    const targets = rewindTargets({
      runs: [run(1), run(2)],
      checkpoints: [baseline(), checkpoint(1), checkpoint(2)],
      turnItems: [said(1, "m-start"), said(1, "m-steer", "steer"), said(1, "m-promoted", "promoted_queued_to_steer"), replied(1), said(2, "m-queued", "queued_turn"), replied(2)],
      worktreePath: "C:/w",
    });
    expect(targets).toEqual({ "m-start": fromStart(1), "m-queued": after(2, 1) });
  });

  it("keeps messages editable around runs that were stopped or rewound", () => {
    const runs = [run(1, "rolled_back"), run(2), run(3, "rolled_back"), run(4), run(5, "interrupted")];
    expect(chat(runs, [checkpoint(2), checkpoint(3, "stale"), checkpoint(4)])).toEqual({ "m-2": fromStart(2), "m-4": after(4, 2), "m-5": after(5, 4) });
    // With no snapshot of the files, or a failed one, the place in the conversation still holds.
    expect(chat([run(1), run(2), run(3)], [checkpoint(1, "missing"), checkpoint(2, "error")])).toEqual({ "m-1": fromStart(1), "m-2": after(2, 1, false), "m-3": after(3, 2, false) });
  });

  it("goes back to a run the agent woke for by itself, though nobody wrote in it", () => {
    const targets = rewindTargets({
      runs: [run(1), run(2), run(3)],
      checkpoints: [baseline(), checkpoint(1), checkpoint(2), checkpoint(3)],
      turnItems: [said(1), { type: "notification", runId: "run-2" }, said(3)],
      worktreePath: "C:/w",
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

  it("does not let a message cancelled while still queued block editing the next one", () => {
    const targets = (startedAt: string | null) =>
      rewindTargets({
        runs: [run(1), { ...run(2, "cancelled"), startedAt }, run(3)],
        checkpoints: [baseline(), checkpoint(1), checkpoint(3)],
        turnItems: [said(1), replied(1), said(2, "m-2", "queued_turn"), said(3, "m-3", "queued_turn"), replied(3)],
        worktreePath: "C:/w",
      });
    expect(targets(null)).toEqual({ "m-1": fromStart(1), "m-3": after(3, 1) });
    // One that had begun is a cancelled run like any other: its message stays, and what follows has no place to go back to.
    expect(targets("2026-06-20T00:00:00.000Z")).toEqual({ "m-1": fromStart(1), "m-2": after(2, 1) });
  });

  it("never goes back to the checkpoint of a tracked repository", () => {
    const repository = (id: string): RewindCheckpoint => ({ id, scopeId: "example-project", runId: "run-1", appRunOrdinal: null, ordinalWithinScope: 0, status: "ready" });
    expect(chat([run(1), run(2)], [repository("cp-repo-before"), checkpoint(1), repository("cp-repo-after")])).toEqual({ "m-1": fromStart(1), "m-2": after(2, 1) });
    expect(chat([run(1), run(2)], [repository("cp-repo-before")])).toEqual({ "m-1": fromStart(1) });
  });

  it("sends the first message back to the start of the chat, and leaves inherited messages alone", () => {
    // A forked chat shows its source's messages; their runs are not this chat's.
    const inherited: RewindTurnItem = { type: "user_message", runId: "parent-run-7", messageId: "m-inherited", inputIntent: "turn_start" };
    const targets = (...checkpoints: RewindCheckpoint[]) => rewindTargets({ runs: [run(1)], checkpoints, turnItems: [inherited, said(1), replied(1)], worktreePath: "C:/w" });
    expect(targets(baseline(), checkpoint(1))).toEqual({ "m-1": fromStart(1) });
    expect(targets(baseline("missing"), checkpoint(1))).toEqual({ "m-1": fromStart(1, false) });
    // With no baseline known there is nothing to go back to.
    expect(targets(checkpoint(1))).toEqual({});
  });

  // Ours: the engine refuses the whole rewind when files are asked for in the project's own folder (seen on the real one).
  it("offers the files only in a chat with a worktree of its own", () => {
    expect(chat([run(1), run(2)], [checkpoint(1)], null)).toEqual({ "m-1": fromStart(1, false), "m-2": after(2, 1, false) });
  });

  it("asks for the files to be restored only when they can be", () => {
    const target = after(2, 1);
    const command = { type: "checkpoint.rollback", scopeId: root, checkpointId: "cp-1" };
    expect(rewindCommand(target, true)).toEqual({ ...command, restoreFiles: true });
    expect(rewindCommand(target, false)).toEqual({ ...command, restoreFiles: false });
    expect(rewindCommand(after(2, 1, false), true)).toEqual({ ...command, restoreFiles: false });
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
