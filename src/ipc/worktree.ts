import { call } from "./invoke";

/** A worktree Rust made for an agent (`mission::make`), in the one folder of its project's. */
export interface MadeWorktree {
  path: string;
  branch: string;
  /** The commit it starts from, short. */
  commit: string;
  /** The `target` folders its Rust dependencies are being copied into from the main checkout, compiled already: only when asked (`rust`). */
  filling: { folder: string; bytes: number }[];
  /** It has a cargo workspace. */
  rust: boolean;
}

/** How the copy of a worktree's compiled Rust dependencies stands (`mission::warm::Warm`). */
export type Warm =
  | { state: "noRust" | "elsewhere" | "present" | "ready" }
  | { state: "copying"; bytes: number; left: number }
  | { state: "copied"; bytes: number }
  | { state: "notCopied"; why: string };

/** At the app's start: what copies cut short by its closing left in each project's `.warm` (`warm::clear_left_parts`). */
export const worktreeClearLeftParts = (projects: readonly string[]) => call<void>("worktree_clear_left_parts", { projects });

/** `warm_worktree` and the page's "Copy build files": waits 45 s at most. `worktree`: a path or a name; by default the one `folder` is in. */
export const worktreeWarm = (folder: string, worktree?: string) => call<Warm>("worktree_warm", { folder, worktree: worktree ?? null });

/** How the copy of each worktree stands, none started: for the page's buttons. */
export const worktreeWarmStates = (project: string, worktrees: readonly string[]) => call<Warm[]>("worktree_warm_states", { project, worktrees });

/** Whether `folder` holds a cargo workspace (its root, or a folder directly in it). */
export const worktreeHasRust = (folder: string) => call<boolean>("worktree_has_rust", { folder });

/** The maker of a worktree the person asks for, from a page or a menu: no agent's, so the delete guard asks of all but the one that works in it. */
export const NO_AGENT = "";

/**
 * `folder`: the agent's own, in the project's checkout or in a worktree of it; `nodeId`: whose worktree it is, for the
 * delete guard: the agent that made it, to work in it from outside. A chat or an agent opened in it needs no such leave.
 */
export const worktreeMake = (folder: string, nodeId: string, name: string, branch?: string, base?: string, rust = false) =>
  call<MadeWorktree>("worktree_make", { folder, nodeId, name, branch: branch ?? null, base: base ?? null, rust });
