import type { Leftovers } from "@/ipc/mission";

/**
 * Counts, not names, for what a clean-up tells the user and what the leftovers' question asks (docs/design-system.md,
 * Words): the Fleet reads the names, the person reads how many and why, and the paths wait behind "Show details".
 */

/** A branch of a past mission starts with this; every other name a cleanup removed is a worktree's. */
const BRANCH = /^dummyplane\//;

/** The worktrees and the branches among the names a cleanup removed. */
export function removedCounts(removed: readonly string[]): { worktrees: number; branches: number } {
  const branches = removed.filter((name) => BRANCH.test(name)).length;
  return { worktrees: removed.length - branches, branches };
}

/** Why an entry stays: the part in parentheses of "name (why)", empty when it has none. */
const reasonOf = (entry: string) => /^.*? \((.*)\)$/.exec(entry)?.[1] ?? "";

/** The reasons of `entries`, each said once, in the order they come. */
export function reasonsOf(entries: readonly string[]): string {
  return [...new Set(entries.map(reasonOf).filter(Boolean))].join(", ");
}

/** What the click on "Clean up leftovers" takes away, and what it leaves with why, counted. */
export interface LeftoversPlan {
  /** What goes. */
  worktrees: number;
  /** Of those, the ones holding uncommitted work, committed on their branch first. */
  wip: number;
  branches: number;
  /** Folders a clean-up left half-deleted. */
  folders: number;
  /** Whether any file moves aside first. */
  aside: boolean;
  /** What stays. */
  keptWorktrees: number;
  worktreeReasons: string;
  keptBranches: number;
  branchReasons: string;
}

/** `leftovers` counted: what goes and what stays. */
export function planOf(leftovers: Pick<Leftovers, "worktrees" | "branches" | "trash">): LeftoversPlan {
  const goes = leftovers.worktrees.filter((w) => !w.kept);
  const keptWorktrees = leftovers.worktrees.filter((w) => w.kept);
  const keptBranches = leftovers.branches.filter((b) => b.kept);
  const uniq = (reasons: readonly string[]) => [...new Set(reasons.filter(Boolean))].join(", ");
  return {
    worktrees: goes.length,
    wip: goes.filter((w) => w.wip).length,
    branches: leftovers.branches.length - keptBranches.length,
    folders: leftovers.trash.length,
    aside: goes.some((w) => w.moveCount > 0),
    keptWorktrees: keptWorktrees.length,
    worktreeReasons: uniq(keptWorktrees.map((w) => w.kept ?? "")),
    keptBranches: keptBranches.length,
    branchReasons: uniq(keptBranches.map((b) => b.kept ?? "")),
  };
}

/**
 * The work a clean-up kept, as the person must find it again: the WIP commits counted, each commit only a worktree's
 * history held said whole (where it is kept and the git command that brings it back), and each folder files were put
 * aside in, by its path.
 */
export function keptLines(saved: readonly string[], moved: readonly { folder: string }[], words: { cleanedSaved: (count: number) => string; cleanedMoved: (folders: readonly string[]) => string }): string[] {
  const kept = saved.filter((line) => line.includes("refs/dummyplane/kept/"));
  const wip = saved.length - kept.length;
  return [wip > 0 ? words.cleanedSaved(wip) : "", ...kept, moved.length > 0 ? words.cleanedMoved(moved.map(({ folder }) => folder.replace(/\\/g, "/"))) : ""].filter(Boolean);
}
