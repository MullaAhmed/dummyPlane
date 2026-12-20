/**
 * The engine's patch of several files (`orchestration.getTurnDiff`), split into one patch per file, each as
 * `parseDiff` of `@/review/review` reads it.
 */

export interface FileChange {
  path: string;
  /** Where it was before, for a renamed file. */
  previousPath: string | null;
  kind: "added" | "deleted" | "modified" | "renamed";
  binary: boolean;
  additions: number;
  deletions: number;
  /** This file's part of the patch. */
  patch: string;
  /** The engine's size limit cut this file's patch short. */
  cut: boolean;
}

export interface Patch {
  files: FileChange[];
  /** The engine cut the patch: files may be missing, and the last one here is not whole. */
  truncated: boolean;
}

export function splitPatch(_patch: string): Patch {
  throw new Error("splitPatch is not written yet");
}
