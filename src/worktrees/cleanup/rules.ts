/**
 * The cleanup's rules, for every project: on by default, a worktree after 3 days unused, build output after a day.
 * They live in the app's settings (`worktrees.cleanup`), and only Rust reads and writes them: the page shows what Rust
 * read, and asks for one field at a time to change (`worktrees_cleanup_change`), made on the rules as they stand on
 * disk. When Rust cannot read them, the page knows no rules: it shows no switch and changes nothing.
 */
import { createStore } from "zustand";
import { worktreesCleanupChange, worktreesCleanupRules, type CleanupRules, type RuleChange } from "../ipc";

export const DEFAULT_RULES: CleanupRules = { on: true, worktreeDays: 3, buildHours: 24 };

export const WORKTREE_DAYS = [1, 3, 7, 14] as const;
/** Null: never. */
export const BUILD_HOURS = [6, 24, 72, null] as const;

/** `rules`: null while they are not read, or when Rust could not read them (`unread` says why). */
export const cleanupRulesStore = createStore<{ rules: CleanupRules | null; unread: string | null }>()(() => ({ rules: null, unread: null }));

/** Reads the rules from Rust: at the start, and when the page asks again. */
export async function loadCleanupRules(): Promise<void> {
  try {
    cleanupRulesStore.setState({ rules: await worktreesCleanupRules(), unread: null });
  } catch (error) {
    cleanupRulesStore.setState({ rules: null, unread: String(error) });
  }
}

/** Changes one field. Refused (and the rules read again) when Rust cannot read what is saved. */
export async function changeCleanupRule(change: RuleChange): Promise<void> {
  if (!cleanupRulesStore.getState().rules) return;
  try {
    cleanupRulesStore.setState({ rules: await worktreesCleanupChange(change), unread: null });
  } catch (error) {
    console.warn("cleanup rules not changed", error);
    await loadCleanupRules();
  }
}
