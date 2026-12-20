/*
 * Parts copied from T3 Code v0.1.16, apps/web/src/components/settings/scheduledTasksSettings.logic.ts, changed.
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
}

export function draftOfTask(_task: ScheduledTask): ScheduleDraft {
  throw new Error("draftOfTask is not written yet");
}

export function scheduleOf(_draft: ScheduleDraft): Schedule | null {
  throw new Error("scheduleOf is not written yet");
}

/** The draft moved to another project: its chat and folder belong to the old one, and come back with it. */
export function changeDraftProject(_draft: ScheduleDraft, _projectId: string, _saved?: ScheduledTask): ScheduleDraft {
  throw new Error("changeDraftProject is not written yet");
}

/** A project's tasks, or all of them. */
export function tasksOf(_answer: unknown, _projectId?: string): ScheduledTask[] {
  throw new Error("tasksOf is not written yet");
}

/** Hears the whole list, now and at each change. Returns what stops it. */
export function watchTasks(_connection: EngineConnection, _onTasks: (tasks: ScheduledTask[]) => void): () => void {
  throw new Error("watchTasks is not written yet");
}

export function saveTask(_connection: EngineConnection | null, _draft: ScheduleDraft): Promise<void> {
  throw new Error("saveTask is not written yet");
}

export function setTaskEnabled(_connection: EngineConnection | null, _id: string, _enabled: boolean): Promise<void> {
  throw new Error("setTaskEnabled is not written yet");
}

export function deleteTask(_connection: EngineConnection | null, _id: string): Promise<void> {
  throw new Error("deleteTask is not written yet");
}

export function runTaskNow(_connection: EngineConnection | null, _id: string): Promise<void> {
  throw new Error("runTaskNow is not written yet");
}
