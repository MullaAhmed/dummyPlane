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

export function restoreList(_input: {
  /** The chat's changes up to that point; null for the chat's start. */
  before: Changes | null;
  /** The changes from that point to the latest turn; null when no turn came after. */
  since: Changes | null;
  /** What `review.getDiffPreview` answered for the worktree's uncommitted files. */
  uncommitted: unknown;
}): RestoreList {
  throw new Error("restoreList is not written yet");
}
