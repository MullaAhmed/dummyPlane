import type { AgentActivity } from "@/store/agentActivity";

/** What a project's live agents are doing, by the state words (Working, Waiting, Ready). */
export interface LiveTally {
  waiting: number;
  working: number;
  /** At rest, or whose activity is not known yet: a process that runs and asks nothing. */
  ready: number;
}

/**
 * The home card's reading of a project's `count` live agents (`ids`, their node ids, when the backend sent them): the
 * activity the app already has for each, so a card says Working, Waiting or Ready like every other surface, and not a
 * word that says only that a process runs. Without ids the count is all it knows, and it reads Ready (audit 3 F-64).
 */
export function liveTally(count: number, ids: readonly string[] | undefined, activities: Readonly<Record<string, AgentActivity | undefined>>): LiveTally {
  let waiting = 0;
  let working = 0;
  for (const id of ids ?? []) {
    const activity = activities[id]?.activity;
    if (activity === "waiting") waiting += 1;
    else if (activity === "working") working += 1;
  }
  return { waiting, working, ready: Math.max(0, count - waiting - working) };
}
