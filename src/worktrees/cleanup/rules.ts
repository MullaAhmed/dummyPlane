/**
 * The cleanup's rules, for every project: on by default, a worktree after 3 days unused, build output after a day.
 * They live in the app's settings (`worktrees.cleanup`), where Rust reads them at each run and bounds them itself: a
 * value it does not offer, or settings it cannot read, and the run only looks.
 */
import { createStore } from "zustand";
import { getSetting, setSetting } from "@/ipc/db";
import type { CleanupRules } from "../ipc";

export const DEFAULT_RULES: CleanupRules = { on: true, worktreeDays: 3, buildHours: 24 };

export const WORKTREE_DAYS = [1, 3, 7, 14] as const;
/** Null: never. */
export const BUILD_HOURS = [6, 24, 72, null] as const;

/** The key of the app's settings: the same as Rust's `RULES_KEY`. */
export const RULES_KEY = "worktrees.cleanup";

/** What was saved, each value checked: anything else is the default, for what the page shows. */
export function readRules(read: Partial<CleanupRules> | null): CleanupRules {
  return {
    on: typeof read?.on === "boolean" ? read.on : DEFAULT_RULES.on,
    worktreeDays: WORKTREE_DAYS.includes(read?.worktreeDays as (typeof WORKTREE_DAYS)[number]) ? read!.worktreeDays! : DEFAULT_RULES.worktreeDays,
    buildHours: BUILD_HOURS.includes(read?.buildHours as (typeof BUILD_HOURS)[number]) ? read!.buildHours! : DEFAULT_RULES.buildHours,
  };
}

export const cleanupRulesStore = createStore<{ rules: CleanupRules }>()(() => ({ rules: DEFAULT_RULES }));

/** Reads the saved rules once, at the start. Unreadable: the defaults are shown, and Rust's run only looks. */
export async function loadCleanupRules(): Promise<void> {
  try {
    cleanupRulesStore.setState({ rules: readRules(await getSetting<Partial<CleanupRules>>(RULES_KEY)) });
  } catch (error) {
    console.warn("cleanup rules", error);
  }
}

export function saveCleanupRules(patch: Partial<CleanupRules>): void {
  const rules = { ...cleanupRulesStore.getState().rules, ...patch };
  cleanupRulesStore.setState({ rules });
  // Once saved, told again: what the page plans is read from what Rust reads, so it reads after the save.
  void setSetting(RULES_KEY, rules)
    .then(() => cleanupRulesStore.getState().rules === rules && cleanupRulesStore.setState({ rules: { ...rules } }))
    .catch((error: unknown) => console.warn("cleanup rules not saved", error));
}
