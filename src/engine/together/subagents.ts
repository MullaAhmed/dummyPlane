/*
 * Its rules follow upstream v0.1.16, packages/client-runtime/src/state/threadSubagents.ts and threadRelationships.ts,
 * written anew for dummyPlane's own shapes.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
/**
 * A chat's sub-agents under it, and where a chat comes from: a fork, a sub-agent's session, a task delegated from
 * elsewhere. Read from what the engine already sends (`records.subagents`, the chat's thread record, the list's rows).
 */
import { activeRun, type ChatState, type Raw } from "../reducer";
import { cardPreview, displayTitle } from "./preview";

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

const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const object = (value: unknown): Raw | null => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Raw) : null);

const STATUSES: ReadonlySet<string> = new Set(["pending", "running", "waiting", "idle", "completed", "failed", "cancelled", "interrupted"]);
/** At work; a status a newer engine adds is not taken as such, so nothing offers to stop what is not known. */
export const isLive = (status: string) => status === "pending" || status === "running" || status === "waiting";

function read(raw: Raw): Subagent {
  const status = (STATUSES.has(raw.status as string) ? raw.status : "idle") as SubagentStatus;
  return {
    id: String(raw.id),
    childThreadId: text(raw.childThreadId),
    runId: text(raw.runId),
    title: displayTitle(text(raw.title), text(raw.prompt) ?? ""),
    model: text(raw.model),
    status,
    delegated: raw.origin === "app_owned",
    doing: cardPreview({ status, result: text(raw.result), progress: text(raw.progress) }),
    startedAt: text(raw.startedAt),
    updatedAt: text(raw.updatedAt) ?? "",
  };
}

const since = (one: Subagent) => one.startedAt ?? one.updatedAt;

export function subagentsOf(chat: Pick<ChatState, "runs" | "records">): Subagents {
  const runs = Object.values(chat.runs);
  const undone = new Set(runs.filter((run) => run.status === "rolled_back").map((run) => run.id));
  const all = Object.values(chat.records.subagents).map(read).filter((one) => one.runId === null || !undone.has(one.runId));
  if (all.length === 0) return { list: [], live: 0, label: null };
  const active = activeRun(chat as ChatState);
  // A queued run has replaced nothing yet, and by number: a reordered queue leaves them out of order.
  const latest = runs.filter((run) => run.begun && !undone.has(run.id)).sort((a, b) => b.ordinal - a.ordinal)[0];
  const changedLast = all.reduce((last, one) => (one.updatedAt > last.updatedAt ? one : last));
  const turn = active?.id ?? (latest && all.some((one) => one.runId === latest.id) ? latest.id : changedLast.runId);
  const list = all.filter((one) => one.runId === turn || isLive(one.status)).sort((a, b) => since(a).localeCompare(since(b)) || a.id.localeCompare(b.id));
  const live = list.filter((one) => isLive(one.status)).length;
  const current = active !== undefined || turn === null || !latest || turn === latest.id;
  return { list, live, label: live > 0 ? `${live}/${list.length}` : current && list.length > 0 ? `${list.length} done` : null };
}

/** What stops one sub-agent without stopping the chat's turn; null when the engine cannot. */
export function stopCommand(chat: Pick<ChatState, "records">, subagentId: string): { type: "subagent.stop"; runId: string; subagentId: string } | null {
  const raw = chat.records.subagents[subagentId];
  const runId = text(raw?.runId);
  if (!raw || !runId || !isLive(raw.status as string)) return null;
  const task = object(raw.nativeTaskRef);
  const stoppable =
    raw.origin === "app_owned" ? text(raw.childThreadId) !== null : raw.driver === "claudeAgent" && task?.strength === "strong" && text(task.nativeId) !== null;
  return stoppable ? { type: "subagent.stop", runId, subagentId } : null;
}

export interface ChatSource {
  threadId: string;
  /** `delegated`: a task handed over by a chat of another computer, whose thread is not here. */
  kind: "fork" | "subagent" | "delegated";
  title: string | null;
}

/** `record`: a chat's row in the list, or its own thread record. Null for a chat that comes from none. */
export function sourceOf(record: Raw | null | undefined): ChatSource | null {
  const delegated = object(record?.delegatedFrom);
  const from = text(delegated?.threadId);
  if (from) return { threadId: from, kind: "delegated", title: text(delegated?.title) };
  const lineage = object(record?.lineage);
  const forked = object(record?.forkedFrom);
  const kind = lineage?.relationshipToParent;
  // A fork names the chat it was taken from; a sub-agent's "forked from" is a place inside its parent.
  const threadId = (forked?.type === "run" ? text(forked.threadId) : null) ?? text(lineage?.parentThreadId);
  return threadId ? { threadId, kind: kind === "subagent" ? "subagent" : "fork", title: null } : null;
}

/** The chats below `threadId` in `records` (the list's rows by thread id): its sub-agents' sessions and theirs, never its forks. */
export function childThreads(records: Readonly<Record<string, Raw>>, threadId: string): string[] {
  const under = new Map<string, string[]>();
  for (const [id, record] of Object.entries(records)) {
    const lineage = object(record.lineage);
    const parent = text(lineage?.parentThreadId);
    if (parent && lineage?.relationshipToParent === "subagent") under.set(parent, [...(under.get(parent) ?? []), id]);
  }
  // The walk grows the list it walks; a thread met before is not taken again, so a ring ends.
  const found = new Set([threadId]);
  for (const id of found) for (const child of under.get(id) ?? []) found.add(child);
  return [...found].slice(1);
}
