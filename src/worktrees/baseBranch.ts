export interface BranchRef {
  name: string;
  isDefault: boolean;
}

/** What a new worktree starts from: the picked branch, else the project's default one, else `main` or `master`. */
export function baseBranchFor(_picked: string, _refs: readonly BranchRef[]): string {
  throw new Error("baseBranchFor is not written yet");
}
