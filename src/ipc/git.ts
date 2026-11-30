import { call } from "./invoke";

export interface GitStatus {
  branch: string;
  changed: number;
}

/** Null outside a git repository or without git. */
export const gitStatus = (path: string) => call<GitStatus | null>("git_status", { path });

/** The worktree a folder is in: its top folder (forward slashes), its branch (a detached HEAD's short hash), and whether `git worktree add` made it. */
export interface Worktree {
  root: string;
  branch: string;
  linked: boolean;
}

/** Null outside a worktree (no repository, a bare one) or without git. */
export const gitWorktree = (path: string) => call<Worktree | null>("git_worktree", { path });
