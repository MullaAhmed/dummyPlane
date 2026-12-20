/*
 * Its rules follow T3 Code v0.1.16, packages/client-runtime/src/state/threadSubagents.ts and threadRelationships.ts,
 * written anew for dummyPlane's own shapes.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
/**
 * A chat's sub-agents under it, and where a chat comes from: a fork, a sub-agent's session, a task delegated from
 * elsewhere. Read from what the engine already sends (`records.subagents`, the chat's thread record, the list's rows).
 */
import type { ChatState, Raw } from "../reducer";

export type SubagentStatus = "pending" | "running" | "waiting" | "idle" | "completed" | "failed" | "cancelled" | "interrupted";

export interface Subagent {
  id: string;
  /** Its own session, when the engine gave it one; its words are read there. */
  childThreadId: string | null;
  runId: string | null;
  title: string;
  model: string | null;
  status: SubagentStatus;
  /** Handed through the engine to a session of its own, where it asks. Else it is the CLI's own, and asks in the chat. */
  delegated: boolean;
  /** What it is on while it works, else how it ended, as one line of plain text. */
  doing: string | null;
  startedAt: string | null;
  updatedAt: string;
}

export interface Subagents {
  /** The working turn's, else the latest's, and every one still at work, oldest first. */
  list: Subagent[];
  live: number;
  /** `2/3` while some work, `2 done` while their turn is the latest; null once a later turn ran without any. */
  label: string | null;
}

export function subagentsOf(_chat: Pick<ChatState, "runs" | "records">): Subagents {
  throw new Error("subagentsOf is not written yet");
}

/** What stops one sub-agent without stopping the chat's turn; null when the engine cannot. */
export function stopCommand(_chat: Pick<ChatState, "records">, _subagentId: string): { type: "subagent.stop"; runId: string; subagentId: string } | null {
  throw new Error("stopCommand is not written yet");
}

export interface ChatSource {
  threadId: string;
  /** `delegated`: a task handed over by a chat of another computer, whose thread is not here. */
  kind: "fork" | "subagent" | "delegated";
  title: string | null;
}

/** `record`: a chat's row in the list, or its own thread record. Null for a chat that comes from none. */
export function sourceOf(_record: Raw | null | undefined): ChatSource | null {
  throw new Error("sourceOf is not written yet");
}

/** The chats below `threadId` in `records` (the list's rows by thread id): its sub-agents' sessions and theirs, never its forks. */
export function childThreads(_records: Readonly<Record<string, Raw>>, _threadId: string): string[] {
  throw new Error("childThreads is not written yet");
}
