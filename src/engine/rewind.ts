/**
 * Which of the person's messages can be edited or gone back to, and the steps of the chat's plan. Both follow a rewind:
 * a run that was rewound (`rolled_back`) is as if it had not been.
 */

export interface RewindRun {
  id: string;
  /** Goes on rising after a rewind, so a rewound run keeps its number. */
  ordinal: number;
  status: string;
}

export interface RewindCheckpoint {
  id: string;
  scopeId: string;
  runId: string | null;
  /** The run it closes; null for the baseline of a chat and for a tracked repository's own checkpoints. */
  appRunOrdinal: number | null;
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
  /** Where the chat goes back to: the checkpoint before the message's run, or its start. */
  to: { scopeId: string; checkpointId: string } | "start" | null;
}

export interface PlanStep {
  id: string;
  text: string;
  state: "pending" | "running" | "completed";
}

/** By message id. A message that cannot be edited is not in it. */
export function rewindTargets(_input: {
  runs: readonly RewindRun[];
  checkpoints: readonly RewindCheckpoint[];
  turnItems: readonly RewindTurnItem[];
}): Record<string, RewindTarget> {
  throw new Error("rewindTargets is not written yet");
}

/** The steps of the newest plan, newest by its run and not by arrival; empty when there is none to show. */
export function planSteps(_input: { runs: readonly RewindRun[]; turnItems: readonly RewindTurnItem[] }): PlanStep[] {
  throw new Error("planSteps is not written yet");
}
