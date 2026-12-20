/**
 * What a person is shown before a rewind also restores files. The engine then makes the chat's worktree match its
 * snapshot of that point (`git restore`, then `git clean -fd`): it has no read that lists the result beforehand, so the
 * list is put together from the turns' diffs and the worktree's uncommitted files.
 */
import type { Changes } from "./changes";

/** `sure`: a turn since that point did it. Otherwise it follows from the file being uncommitted now. */
export interface RestoreFile {
  path: string;
  sure: boolean;
}

export interface RestoreList {
  /** Put back to how they were then, or brought back. */
  changed: RestoreFile[];
  /** Deleted: they were not there then. Not sure: untracked, and no turn made it, so it may have been there all along. */
  deleted: RestoreFile[];
  /** False when the engine sent only part of a list: more may be touched than is shown. */
  complete: boolean;
}

export function restoreList({
  before,
  since,
  uncommitted,
}: {
  /** The chat's changes up to that point; null for the chat's start. */
  before: Changes | null;
  /** The changes from that point to the latest turn; null when no turn came after. */
  since: Changes | null;
  /** What `review.getDiffPreview` answered for the worktree's uncommitted files. */
  uncommitted: unknown;
}): RestoreList {
  const changed = new Map<string, boolean>();
  const deleted = new Map<string, boolean>();
  const listed = (path: string) => changed.has(path) || deleted.has(path);
  let complete = true;

  // What the turns since did, undone. A repository of its own lists its files from its own folder.
  for (const set of since ? [{ ...since, relativePath: "" }, ...since.repositories] : []) {
    if (set.truncated) complete = false;
    const at = (path: string) => (set.relativePath ? `${set.relativePath}/${path}` : path);
    for (const file of set.files) {
      if (file.kind === "added") deleted.set(at(file.path), true);
      else if (file.kind === "renamed") {
        if (file.previousPath !== null) changed.set(at(file.previousPath), true);
        deleted.set(at(file.path), true);
      } else changed.set(at(file.path), true);
    }
  }
  // Their uncommitted files are not read.
  if (since && since.repositories.length > 0) complete = false;

  const there = new Set(before?.files.filter((file) => file.kind !== "deleted").map((file) => file.path));
  const sources = rec(uncommitted)?.sources;
  const worktree = Array.isArray(sources) ? sources.map(rec).find((source) => source?.kind === "working-tree") : undefined;
  if (!worktree || worktree.truncated === true || !Array.isArray(worktree.files)) complete = false;
  for (const file of worktree && Array.isArray(worktree.files) ? worktree.files.map(rec) : []) {
    const path = file?.path;
    if (typeof path !== "string") continue;
    const from = file?.previousPath;
    const renamed = typeof from === "string" && from !== path;
    if (renamed && !listed(from)) changed.set(from, false);
    if (listed(path)) continue;
    // New against the last commit, and no turn since made it: it survives only if it was there at that point.
    if ((file?.changeType === "new" || renamed) && !there.has(path)) deleted.set(path, false);
    else changed.set(path, false);
  }

  const inOrder = (files: Map<string, boolean>) => [...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, sure]) => ({ path, sure }));
  return { changed: inOrder(changed), deleted: inOrder(deleted), complete };
}

function rec(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}
