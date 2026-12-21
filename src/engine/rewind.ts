/**
 * Which of the person's messages can be edited or gone back to, and the steps of the chat's plan. Both follow a rewind:
 * a run that was rewound (`rolled_back`) is as if it had not been.
 */
import { isSettled } from "./reducer";

export interface RewindRun {
  id: string;
  /** Goes on rising after a rewind, so a rewound run keeps its number. */
  ordinal: number;
  status: string;
  /** Null, or absent, for a run the engine never began. */
  startedAt?: string | null;
}

export interface RewindCheckpoint {
  id: string;
  scopeId: string;
  runId: string | null;
  /** The run it closes; null for the baseline of a chat and for a tracked repository's own checkpoints. */
  appRunOrdinal: number | null;
  /** 0 for a scope's baseline, taken before its first run. */
  ordinalWithinScope: number;
  /** `stale`: left by a rewound run. `missing` and `error` still mark a place in the conversation. */
  status: string;
}

export interface RewindTurnItem {
  type: string;
  runId: string | null;
  messageId?: string;
  /** Of a user message: `turn_start` or `queued_turn` started its run; a steer did not. */
  inputIntent?: string;
  /** Of a `todo_list`: the plan's steps. */
  steps?: ReadonlyArray<{ id: string; text: string; status: string }>;
}

export interface RewindTarget {
  runId: string;
  /** Where the chat goes back to: the checkpoint before the message's run. */
  to: { scopeId: string; checkpointId: string };
  /** `to` is the chat's baseline: nothing of the chat is left before it. */
  start: boolean;
  /** The files can be restored too: only in a chat with a worktree of its own, the engine refuses the whole rewind elsewhere. */
  files: boolean;
}

export interface PlanStep {
  id: string;
  text: string;
  state: "pending" | "running" | "completed";
}

/** By message id. A message that cannot be edited is not in it. */
export function rewindTargets({ runs, checkpoints, turnItems, worktreePath }: {
  runs: readonly RewindRun[];
  checkpoints: readonly RewindCheckpoint[];
  turnItems: readonly RewindTurnItem[];
  /** The chat's own worktree; null when it works in the project's folder. */
  worktreePath: string | null;
}): Record<string, RewindTarget> {
  // A tracked repository's checkpoints close no run. The chat's own scope does, or is the one the engine names `root`
  // when no run of it has a checkpoint yet (a first run stopped early).
  const closers = checkpoints.filter((c) => c.appRunOrdinal !== null);
  const own = new Set(closers.map((c) => c.scopeId));
  const closing = new Map(closers.filter((c) => c.status !== "stale").map((c) => [c.appRunOrdinal, c]));
  const baseline = checkpoints.findLast(
    (c) => c.appRunOrdinal === null && c.ordinalWithinScope === 0 && c.status !== "stale" && (own.has(c.scopeId) || c.scopeId.endsWith(":name:root")),
  );

  // Rewound, or never begun and holding only a queued message (withdrawn, or still waiting): not in the conversation.
  const opened = new Set(turnItems.flatMap((item) => (item.type === "user_message" && item.inputIntent === "turn_start" ? [item.runId] : [])));
  const held = (run: RewindRun) => run.status === "queued" || (run.status === "cancelled" && run.startedAt == null);
  const gone = (run: RewindRun) => run.status === "rolled_back" || (held(run) && !opened.has(run.id));

  // The number of the run before each run: 0 for the start of the chat, null where history is not loaded.
  const previous = new Map<string, number | null>();
  let last: number | null = 0;
  let expected = 1;
  for (const run of [...runs].sort((a, b) => a.ordinal - b.ordinal)) {
    if (run.ordinal !== expected) last = null;
    previous.set(run.id, last);
    if (!gone(run)) last = run.ordinal;
    expected = run.ordinal + 1;
  }

  const byId = new Map(runs.map((run) => [run.id, run]));
  const targets: Record<string, RewindTarget> = {};
  for (const { type, runId, messageId, inputIntent } of turnItems) {
    if (type !== "user_message" || !messageId || (inputIntent !== "turn_start" && inputIntent !== "queued_turn")) continue;
    const run = byId.get(runId ?? "");
    if (!run || !isSettled(run.status) || gone(run)) continue;
    const before = previous.get(run.id);
    const checkpoint = before === 0 ? baseline : closing.get(before ?? null);
    if (!checkpoint) continue;
    const to = { scopeId: checkpoint.scopeId, checkpointId: checkpoint.id };
    targets[messageId] = { runId: run.id, to, start: before === 0, files: checkpoint.status === "ready" && worktreePath !== null };
  }
  return targets;
}

/** The engine's command for going back to `target`. It restores files when not told otherwise, so it is always told. */
export function rewindCommand(target: RewindTarget, restoreFiles: boolean) {
  return { type: "checkpoint.rollback" as const, ...target.to, restoreFiles: restoreFiles && target.files };
}

/** The steps of the newest plan, newest by its run and not by arrival; empty when there is none to show. */
export function planSteps({ runs, turnItems }: { runs: readonly RewindRun[]; turnItems: readonly RewindTurnItem[] }): PlanStep[] {
  const ordinals = new Map(runs.filter((run) => run.status !== "rolled_back").map((run) => [run.id, run.ordinal]));
  let newest: RewindTurnItem | undefined;
  let at = -1;
  for (const item of turnItems) {
    const ordinal = item.type === "todo_list" ? ordinals.get(item.runId ?? "") : undefined;
    if (ordinal === undefined || ordinal < at) continue;
    newest = item;
    at = ordinal;
  }
  return (newest?.steps ?? []).map(({ id, text, status }) => ({ id, text, state: status === "running" || status === "completed" ? status : "pending" }));
}
