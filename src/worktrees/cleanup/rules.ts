/** The cleanup's rules, for every project: on by default, a worktree after 3 days unused, build output after a day. */
import { createStore } from "zustand";
import type { CleanupRules } from "../ipc";

export const DEFAULT_RULES: CleanupRules = { on: true, worktreeDays: 3, buildHours: 24 };

export const WORKTREE_DAYS = [1, 3, 7, 14] as const;
/** Null: never. */
export const BUILD_HOURS = [6, 24, 72, null] as const;

const KEY = "dp.worktreeCleanup";

/** What was saved, each value checked: anything else is the default. */
export function readRules(text: string | null): CleanupRules {
  try {
    const read = JSON.parse(text ?? "null") as Partial<CleanupRules> | null;
    return {
      on: typeof read?.on === "boolean" ? read.on : DEFAULT_RULES.on,
      worktreeDays: WORKTREE_DAYS.includes(read?.worktreeDays as (typeof WORKTREE_DAYS)[number]) ? read!.worktreeDays! : DEFAULT_RULES.worktreeDays,
      buildHours: BUILD_HOURS.includes(read?.buildHours as (typeof BUILD_HOURS)[number]) ? read!.buildHours! : DEFAULT_RULES.buildHours,
    };
  } catch {
    return DEFAULT_RULES;
  }
}

function load(): CleanupRules {
  try {
    return readRules(localStorage.getItem(KEY));
  } catch {
    return DEFAULT_RULES;
  }
}

export const cleanupRulesStore = createStore<{ rules: CleanupRules }>()(() => ({ rules: load() }));

export function saveCleanupRules(patch: Partial<CleanupRules>): void {
  const rules = { ...cleanupRulesStore.getState().rules, ...patch };
  cleanupRulesStore.setState({ rules });
  try {
    localStorage.setItem(KEY, JSON.stringify(rules));
  } catch {
    // No storage: the rules hold until the app closes.
  }
}
