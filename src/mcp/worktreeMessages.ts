import { defineMessages } from "@/i18n";

/** What the agents' `make_worktree` tool says (`./worktreeTool`). Text an agent reads keeps its periods. */
export const worktreeMessages = defineMessages({
  description:
    "Makes a git worktree of your project, on a branch of its own, in the project's one folder for worktrees (<project>.worktrees, beside the checkout), and answers its absolute path and its branch. " +
    "Make every worktree of the project with it, never elsewhere and never with git worktree add. Your session stays in its folder: work in the worktree by its absolute path, and take it away with git worktree remove once its work is merged.",
  name: "What it is for, in a word or two (login-redirect): the folder's name, and the branch's unless you give one. Refused when a worktree or a branch has it already.",
  branch: "Optional: the new branch's name (feat/login-redirect), or a branch that exists, taken as it stands.",
  base: "Optional: what a new branch starts from, a branch, a tag or a commit. By default, the commit checked out in your folder.",
  notText: (arg: string) => `${arg} is text: give it as a string.`,
  nameMissing: "Give name: what the worktree is for, in a word or two.",
  made: ({ path, branch, commit }: { path: string; branch: string; commit: string }) => `Worktree made: ${path}\nBranch: ${branch}, at ${commit}.`,
  /** One per cargo workspace: `folder` appears at once, whole (`src-tauri/src/mission/warm.rs`). */
  filling: (folder: string, bytes: number) =>
    `Rust: ${folder} is being filled in the background with the main checkout's compiled dependencies (${(bytes / 1e9).toFixed(1)} GB), never its own crates. It appears whole, in a minute or two: wait for it before your first cargo command there, five minutes at most. A cargo command run sooner compiles them all itself.`,
});
