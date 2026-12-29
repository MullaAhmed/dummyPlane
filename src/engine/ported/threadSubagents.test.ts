/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/threadSubagents.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { emptyChat, type Raw } from "../reducer";
import { stopCommand, subagentsOf } from "../together/subagents";

const at = (second: number) => `2026-06-20T00:00:${String(second).padStart(2, "0")}.000Z`;
const agent = (id: string, extra: Raw = {}): Raw => ({ id, threadId: "thread-1", runId: "run-1", origin: "app_owned", driver: "codex", childThreadId: `child-${id}`, nativeTaskRef: null, prompt: "Do the thing", title: id, model: "gpt-5.4", status: "running", result: null, startedAt: at(0), updatedAt: at(1), ...extra });
const chat = (runs: [string, string][], subagents: Raw[]) => ({
  runs: Object.fromEntries(runs.map(([id, status]) => [id, { id, status, ordinal: Number(id.slice(4)), begun: status !== "queued" }])),
  records: { ...emptyChat.records, subagents: Object.fromEntries(subagents.map((one) => [String(one.id), one])) },
});
const ids = (turn: ReturnType<typeof subagentsOf>) => turn.list.map((one) => one.id);

describe("a chat's sub-agents", () => {
  it("are those of the turn that works, oldest first", () => {
    const turn = subagentsOf(chat([["run-0", "completed"], ["run-1", "running"]], [agent("b", { startedAt: at(5) }), agent("old", { runId: "run-0", status: "completed" }), agent("a", { startedAt: at(2) })]));
    expect(ids(turn)).toEqual(["a", "b"]);
    expect(turn.label).toBe("2/2");
  });

  it("include one of an earlier turn that still works, beside the working turn's finished ones", () => {
    const turn = subagentsOf(chat([["run-0", "completed"], ["run-1", "running"]], [agent("background", { runId: "run-0" }), agent("earlier-done", { runId: "run-0", status: "completed" }), agent("working", { startedAt: at(5) }), agent("done", { status: "completed", startedAt: at(6) })]));
    expect(ids(turn)).toEqual(["background", "working", "done"]);
    expect(turn.label).toBe("2/3");
  });

  it("are every one still at work once no turn runs", () => {
    const runs: [string, string][] = [["run-1", "completed"], ["run-2", "completed"], ["run-3", "completed"]];
    const turn = subagentsOf(chat(runs, [agent("settled", { status: "completed", updatedAt: at(4) }), agent("one", { startedAt: at(1), updatedAt: at(5) }), agent("two", { runId: "run-2", startedAt: at(2), updatedAt: at(6) })]));
    expect(ids(turn)).toEqual(["one", "two"]);
    expect(turn.label).toBe("2/2");
  });

  it("stay in view, finished, while their turn is the latest, and leave once a later one ran without any", () => {
    const done = [agent("a", { status: "completed" }), agent("b", { status: "failed" })];
    expect(subagentsOf(chat([["run-1", "completed"]], done)).label).toBe("2 done");
    expect(subagentsOf(chat([["run-1", "completed"], ["run-2", "completed"]], done)).label).toBeNull();
  });

  it("stay the latest turn's when an earlier turn's background one ends later", () => {
    const turn = subagentsOf(chat([["run-1", "completed"], ["run-2", "completed"]], [agent("late", { status: "completed", updatedAt: at(9) }), agent("latest", { runId: "run-2", status: "completed", updatedAt: at(5) })]));
    expect(ids(turn)).toEqual(["latest"]);
    expect(turn.label).toBe("1 done");
  });

  it("leave out those of a turn that was rewound", () => {
    expect(subagentsOf(chat([["run-1", "rolled_back"]], [agent("a")]))).toEqual({ list: [], live: 0, label: null });
  });

  it("say what each is on: its progress while it works, its result once done", () => {
    const [working, done] = subagentsOf(chat([["run-1", "running"]], [agent("w", { progress: "Reading files", result: "x" }), agent("d", { status: "completed", progress: "Reading", result: "Found two\n  problems", startedAt: at(2) })])).list;
    expect([working.doing, done.doing]).toEqual(["Reading files", "Found two problems"]);
  });

  it("can be stopped while at work, without stopping the chat's turn", () => {
    for (const status of ["pending", "running", "waiting"]) {
      expect(stopCommand(chat([], [agent("a", { status })]), "a")).toEqual({ type: "subagent.stop", runId: "run-1", subagentId: "a" });
    }
    expect(stopCommand(chat([], [agent("a", { childThreadId: null })]), "a")).toBeNull();
  });

  it("cannot be stopped once they ended", () => {
    for (const status of ["idle", "completed", "failed", "cancelled", "interrupted"]) expect(stopCommand(chat([], [agent("a", { status })]), "a")).toBeNull();
  });

  it("of the CLI's own can be stopped only when the engine can name the task", () => {
    const native = { origin: "provider_native", driver: "claudeAgent", childThreadId: null, nativeTaskRef: { strength: "strong", nativeId: "task" } };
    expect(stopCommand(chat([], [agent("a", native)]), "a")).not.toBeNull();
    for (const not of [{ nativeTaskRef: null }, { nativeTaskRef: { strength: "weak", nativeId: "task" } }, { nativeTaskRef: { strength: "strong", nativeId: null } }, { runId: null }, { driver: "codex" }]) {
      expect(stopCommand(chat([], [agent("a", { ...native, ...not })]), "a")).toBeNull();
    }
  });
});
