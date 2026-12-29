/*
 * Cases ported from upstream v0.1.16, apps/web/src/components/settings/scheduledTasksSettings.logic.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeDraftProject, draftOfTask, scheduleOf, tasksOf, type ScheduledTask } from "../together/schedules";

const task: ScheduledTask = { id: "task", title: "Review issues", prompt: "Review open issues", enabled: true, schedule: { type: "interval", everyMs: 60_000 }, projectId: "project", threadId: null, workspaceStrategy: { type: "worktree", baseRef: "release" }, modelSelection: { instanceId: "claudeAgent", model: "claude-haiku-4-5" }, runtimeMode: "approval-required", interactionMode: "default", nextRunAt: null, lastRunAt: null, lastRunStatus: "never", lastRunError: null };

describe("scheduled tasks", () => {
  it("are listed for their project alone, or all of them", () => {
    const answer = { tasks: [task, { ...task, id: "other", projectId: "second" }, null] };
    expect(tasksOf(answer, "project").map((one) => one.id)).toEqual(["task"]);
    expect(tasksOf(answer).map((one) => one.id)).toEqual(["task", "other"]);
    expect(tasksOf(undefined)).toEqual([]);
  });

  it("restore the saved chat and folder when the project changes back", () => {
    const bound: ScheduledTask = { ...task, threadId: "thread:bound", threadMode: "continue", workspaceStrategy: { type: "existing_worktree", worktreePath: "/repos/checkout" } };
    const moved = changeDraftProject(draftOfTask(bound), "other", bound);
    expect(moved.threadId).toBe("");
    expect(changeDraftProject(moved, bound.projectId, bound)).toMatchObject({ threadId: "thread:bound", worktreePath: "/repos/checkout" });
  });

  it("keep a fixed run time and reject a cleared one", () => {
    const draft = draftOfTask({ ...task, schedule: { type: "fixed_time", timeOfDay: "14:30" } });
    expect(scheduleOf(draft)).toEqual({ type: "fixed_time", timeOfDay: "14:30" });
    expect(scheduleOf({ ...draft, timeOfDay: "" })).toBeNull();
  });
});

describe("a task that runs once", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("goes through the local date and time field and back", () => {
    const runAt = "2026-11-03T17:00:42.000Z";
    const draft = draftOfTask({ ...task, schedule: { type: "once", runAt } });
    expect(scheduleOf(draft)).toEqual({ type: "once", runAt });
    expect(scheduleOf({ ...draft, runAt: "2026-11-04T09:30" })).toEqual({ type: "once", runAt: new Date("2026-11-04T09:30").toISOString() });
    expect(scheduleOf({ ...draft, runAt: "" })).toBeNull();
  });

  it("rejects a time the clocks skip", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const draft = draftOfTask({ ...task, schedule: { type: "once", runAt: "2027-03-14T18:00:00.000Z" } });
    expect(scheduleOf({ ...draft, runAt: "2027-03-14T02:30" })).toBeNull();
  });

  it("keeps to its side of an hour the clocks repeat when edited within it", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const draft = draftOfTask({ ...task, schedule: { type: "once", runAt: "2026-11-01T09:30:00.000Z" } });
    expect(scheduleOf({ ...draft, runAt: "2026-11-01T01:35" })).toEqual({ type: "once", runAt: "2026-11-01T09:35:00.000Z" });
  });
});
