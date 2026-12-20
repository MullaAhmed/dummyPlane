import { gitWorktree } from "@/ipc/git";
import { sameFolder } from "./engine";

/** Where a chat works, as the engine is told of it: its project's folder, and the worktree of it the chat stands in, if any. */
export interface Workplace {
  project: string;
  worktree: { path: string; branch: string } | null;
}

/** What `git_worktree` gives for a branch when none is checked out: a commit's short hash. */
const DETACHED = /^[0-9a-f]{7}$/;

/**
 * A worktree belongs to the project of its main checkout: a chat in it is one of that project's, not of a project made
 * for the folder. A folder inside a worktree, a worktree on no branch or of a bare repository, and a folder git cannot
 * read each stay a project of their own: the engine takes a worktree by its top folder and its branch.
 */
export async function workplaceOf(cwd: string): Promise<Workplace> {
  const found = await gitWorktree(cwd).catch(() => null);
  if (!found?.linked || !found.main || DETACHED.test(found.branch) || !sameFolder(found.root, cwd)) return { project: cwd, worktree: null };
  return { project: found.main, worktree: { path: cwd, branch: found.branch } };
}
