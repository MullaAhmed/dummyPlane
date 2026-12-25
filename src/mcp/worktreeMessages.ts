import { defineMessages } from "@/i18n";

/** What the agents' `make_worktree` tool says (`./worktreeTool`). Text an agent reads keeps its periods. */
export const worktreeMessages = defineMessages({
  description:
    "Makes a git worktree of your project, on a branch of its own, in the project's one folder for its agents' work (.dummyplane/worktrees in the project, or the folder the user chose in Settings), and answers its absolute path and its branch. " +
    "Make every worktree of the project with it, never elsewhere and never with git worktree add. Your session stays in its folder: work in the worktree by its absolute path, and take it away with git worktree remove once its work is merged.",
  name: "What it is for, in a word or two (login-redirect): the folder's name, and the branch's unless you give one. Refused when a worktree or a branch has it already.",
  branch: "Optional: the new branch's name (feat/login-redirect), or a branch that exists, taken as it stands.",
  base: "Optional: what a new branch starts from, a branch, a tag or a commit. By default, the commit checked out in your folder.",
  rust: "Optional: true when this work builds or tests Rust. The main checkout's compiled dependencies are then copied into it in the background (several GB). By default, nothing is copied: call warm_worktree later, or cargo compiles them itself.",
  notBoolean: "rust is true or false.",
  notText: (arg: string) => `${arg} is text: give it as a string.`,
  nameMissing: "Give name: what the worktree is for, in a word or two.",
  made: ({ path, branch, commit }: { path: string; branch: string; commit: string }) => `Worktree made: ${path}\nBranch: ${branch}, at ${commit}.`,
  /** Asked for with rust: true: what is being copied (`src-tauri/src/mission/warm.rs`). */
  copying: (bytes: number) =>
    `Rust: the main checkout's compiled dependencies (${(bytes / 1e9).toFixed(1)} GB) are being copied into it in the background, never its own crates. Call warm_worktree before your first cargo command there: it answers once they are in place. A cargo command run sooner compiles them all itself: slower, never wrong.`,
  /** A project with Rust, no copy asked. */
  rustCold:
    "Rust: nothing is copied into it. Before your first cargo command there, call warm_worktree to copy the main checkout's compiled dependencies. Without it, cargo compiles them all itself: slower, never wrong.",
  warm: {
    description:
      "Copies the main checkout's compiled Rust dependencies (never the project's own crates) into a worktree of your project that dummyPlane made, before its first cargo command, so that cargo compiles the project alone. It waits 45 s at most, then says how long the copy still takes. Do not call it when you set CARGO_TARGET_DIR or a target-dir yourself: cargo then builds elsewhere and reads no copy. " +
      "Nothing is done when a target is there already (cargo runs or ran there), when cargo builds elsewhere (a target-dir is set) or when the disk would be left with under 20 GB. Without it, cargo compiles them all itself: slower, never wrong, so never wait for a copy it did not promise.",
    worktree: "Optional: the worktree, by its absolute path or its name. By default, the one your folder is in.",
    notText: "worktree is text: give it as a string.",
    noRust: "This worktree has no cargo workspace: nothing to copy.",
    elsewhere: "cargo builds elsewhere here (a target-dir is set): nothing to copy.",
    present: "A target is there already: cargo runs or ran there. Nothing was done.",
    ready: "Not copied yet.",
    copying: (bytes: number, left: number) => `Still copying (${(bytes / 1e9).toFixed(1)} GB): go on in about ${left} s, or call warm_worktree again then.`,
    copied: (bytes: number) => `Copied (${(bytes / 1e9).toFixed(1)} GB): cargo now compiles the project alone.`,
    notCopied: (why: string) => `Not copied: ${why}. cargo compiles them all itself: slower, never wrong.`,
  },
});
