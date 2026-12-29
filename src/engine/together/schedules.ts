/*
 * Parts copied from upstream v0.1.16, apps/web/src/components/settings/scheduledTasksSettings.logic.ts, changed.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
/** The engine's scheduled tasks: what can be read and changed. A webhook task is read and switched, not edited here. */
import type { EngineConnection } from "../connection";

export type Schedule =
  | { type: "interval"; everyMs: number }
  | { type: "fixed_time"; timeOfDay: string; weekdays?: readonly number[] }
  | { type: "once"; runAt: string }
  | { type: "webhook" };

export interface ScheduledTask {
  id: string;
  title: string;
  prompt: string;
  enabled: boolean;
  schedule: Schedule;
  projectId: string;
  threadId: string | null;
  threadMode?: "new_thread" | "continue" | "fresh_session";
  workspaceStrategy: { type: "root" } | { type: "worktree"; baseRef: string; startFromOrigin?: boolean } | { type: "existing_worktree"; worktreePath: string };
  modelSelection: { instanceId: string; model: string };
  runtimeMode: "approval-required" | "auto-accept-edits" | "auto" | "full-access";
  interactionMode: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastRunStatus: "never" | "running" | "succeeded" | "failed";
  lastRunError: string | null;
}

export interface ScheduleDraft {
  id: string | null;
  title: string;
  prompt: string;
  enabled: boolean;
  projectId: string;
  threadId: string;
  threadMode: "new_thread" | "continue" | "fresh_session";
  workspace: "root" | "worktree" | "existing_worktree";
  baseRef: string;
  startFromOrigin: boolean;
  worktreePath: string;
  mode: "interval" | "fixed" | "once";
  everyMinutes: string;
  timeOfDay: string;
  weekdays: number[];
  /** Local date and time, as a `datetime-local` field holds it: `2026-11-02T15:00`. */
  runAt: string;
  /** The stored time, sent back as it was while the field is not edited. */
  savedRunAt: string;
  modelSelection: ScheduledTask["modelSelection"] | null;
  runtimeMode: ScheduledTask["runtimeMode"];
  interactionMode: string;
  /** As saved: a cleared chat is unbound, and what the form does not edit of the folder is kept. */
  savedThreadId: string;
  savedWorkspace?: ScheduledTask["workspaceStrategy"];
}

/** A date and time as a `datetime-local` field holds it, in this computer's zone. */
function localTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function draftOfTask(task: ScheduledTask): ScheduleDraft {
  const { schedule, workspaceStrategy: at } = task;
  if (schedule.type === "webhook") throw new Error("A webhook task is not edited here");
  const runAt = schedule.type === "once" ? schedule.runAt : "";
  return {
    id: task.id,
    title: task.title,
    prompt: task.prompt,
    enabled: task.enabled,
    projectId: task.projectId,
    threadId: task.threadId ?? "",
    savedThreadId: task.threadId ?? "",
    threadMode: task.threadMode ?? (task.threadId ? "continue" : "new_thread"),
    workspace: at.type,
    savedWorkspace: at,
    baseRef: at.type === "worktree" ? at.baseRef : "",
    startFromOrigin: at.type === "worktree" && at.startFromOrigin === true,
    worktreePath: at.type === "existing_worktree" ? at.worktreePath : "",
    mode: schedule.type === "fixed_time" ? "fixed" : schedule.type,
    everyMinutes: schedule.type === "interval" ? String(schedule.everyMs / 60_000) : "",
    timeOfDay: schedule.type === "fixed_time" ? schedule.timeOfDay : "",
    weekdays: schedule.type === "fixed_time" ? [...(schedule.weekdays ?? [])] : [],
    runAt: runAt ? localTime(new Date(runAt)) : "",
    savedRunAt: runAt,
    modelSelection: task.modelSelection,
    runtimeMode: task.runtimeMode,
    interactionMode: task.interactionMode,
  };
}

function onceAt({ runAt, savedRunAt }: ScheduleDraft): string | null {
  const read = new Date(runAt);
  // A time the clocks skip reads as another one.
  if (Number.isNaN(read.getTime()) || localTime(read) !== runAt) return null;
  const saved = savedRunAt ? new Date(savedRunAt) : null;
  if (!saved) return read.toISOString();
  if (localTime(saved) === runAt) return savedRunAt;
  // In an hour the clocks repeat, the field has no offset: the saved time's is kept.
  const sameSide = new Date(Date.parse(`${runAt}Z`) + saved.getTimezoneOffset() * 60_000);
  return (localTime(sameSide) === runAt ? sameSide : read).toISOString();
}

export function scheduleOf(draft: ScheduleDraft): Schedule | null {
  if (draft.mode === "once") {
    const runAt = onceAt(draft);
    return runAt ? { type: "once", runAt } : null;
  }
  if (draft.mode === "fixed") {
    if (!draft.timeOfDay) return null;
    return { type: "fixed_time", timeOfDay: draft.timeOfDay, ...(draft.weekdays.length > 0 ? { weekdays: [...draft.weekdays].sort((a, b) => a - b) } : {}) };
  }
  const minutes = Number(draft.everyMinutes);
  return minutes >= 1 ? { type: "interval", everyMs: Math.round(minutes * 60_000) } : null;
}

/** The draft moved to another project: its chat and folder belong to the old one, and come back with it. */
export function changeDraftProject(draft: ScheduleDraft, projectId: string, saved?: ScheduledTask): ScheduleDraft {
  if (projectId === draft.projectId) return draft;
  if (saved?.projectId === projectId && saved.schedule.type !== "webhook") {
    const { threadId, threadMode, workspace, baseRef, startFromOrigin, worktreePath } = draftOfTask(saved);
    return { ...draft, projectId, threadId, threadMode, workspace, baseRef, startFromOrigin, worktreePath };
  }
  return {
    ...draft,
    projectId,
    threadId: "",
    threadMode: draft.threadMode === "continue" ? "new_thread" : draft.threadMode,
    workspace: draft.workspace === "existing_worktree" ? "root" : draft.workspace,
    worktreePath: "",
  };
}

/** A project's tasks, or all of them. */
export function tasksOf(answer: unknown, projectId?: string): ScheduledTask[] {
  const tasks = (answer as { tasks?: unknown } | null | undefined)?.tasks;
  if (!Array.isArray(tasks)) return [];
  return tasks.filter((task): task is ScheduledTask => typeof task?.id === "string" && (projectId === undefined || task.projectId === projectId));
}

/** Hears the whole list, now and at each change. Returns what stops it. */
export function watchTasks(connection: EngineConnection, onTasks: (tasks: ScheduledTask[]) => void): () => void {
  const stream = connection.stream("scheduledTasks.subscribe", {}, (answer) => onTasks(tasksOf(answer)));
  // Ended with its connection: nothing to tell.
  stream.done.catch(() => {});
  return () => stream.cancel();
}

const reach = (connection: EngineConnection | null): EngineConnection => {
  if (!connection) throw new Error("The engine is out of reach");
  return connection;
};

/** The folder a run starts in, with what was saved of it and the form does not edit. */
function folderOf(draft: ScheduleDraft): ScheduledTask["workspaceStrategy"] {
  const kept = draft.savedWorkspace?.type === draft.workspace ? draft.savedWorkspace : undefined;
  if (draft.workspace === "root") return { ...kept, type: "root" };
  if (draft.workspace === "existing_worktree") {
    if (!draft.worktreePath) throw new Error("No worktree is chosen");
    return { ...kept, type: "existing_worktree", worktreePath: draft.worktreePath };
  }
  if (!draft.baseRef.trim()) throw new Error("No base branch is chosen");
  return { ...kept, type: "worktree", baseRef: draft.baseRef.trim(), startFromOrigin: draft.startFromOrigin };
}

export async function saveTask(connection: EngineConnection | null, draft: ScheduleDraft): Promise<void> {
  const schedule = scheduleOf(draft);
  if (!schedule) throw new Error("The time is not one a task can run at");
  if (!draft.modelSelection) throw new Error("No model is chosen");
  await reach(connection).call("scheduledTasks.upsert", {
    ...(draft.id ? { id: draft.id, requireExisting: true } : {}),
    title: draft.title.trim(),
    prompt: draft.prompt.trim(),
    enabled: draft.enabled,
    schedule,
    projectId: draft.projectId,
    ...(draft.threadId ? { threadId: draft.threadId } : draft.savedThreadId ? { unbindThread: true } : {}),
    threadMode: draft.threadMode,
    workspaceStrategy: folderOf(draft),
    modelSelection: draft.modelSelection,
    runtimeMode: draft.runtimeMode,
    interactionMode: draft.interactionMode,
  });
}

export async function setTaskEnabled(connection: EngineConnection | null, id: string, enabled: boolean): Promise<void> {
  await reach(connection).call("scheduledTasks.setEnabled", { id, enabled });
}

export async function deleteTask(connection: EngineConnection | null, id: string): Promise<void> {
  await reach(connection).call("scheduledTasks.delete", { id });
}

export async function runTaskNow(connection: EngineConnection | null, id: string): Promise<void> {
  await reach(connection).call("scheduledTasks.runNow", { id });
}
