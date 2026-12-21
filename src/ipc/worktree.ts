import { call } from "./invoke";

/** A worktree Rust made for an agent (`mission::make`), in the one folder of its project's. */
export interface MadeWorktree {
  path: string;
  branch: string;
  /** The commit it starts from, short. */
  commit: string;
  /** The `target` folders its Rust dependencies are being copied into from the main checkout, compiled already: none without Rust. */
  filling: { folder: string; bytes: number }[];
}

/** The maker of a worktree the person asks for, from a page or a menu: no agent's, so the delete guard asks of all but the one that works in it. */
export const NO_AGENT = "";

/**
 * `folder`: the agent's own, in the project's checkout or in a worktree of it; `nodeId`: whose worktree it is, for the
 * delete guard: the agent that made it, to work in it from outside. A chat or an agent opened in it needs no such leave.
 */
export const worktreeMake = (folder: string, nodeId: string, name: string, branch?: string, base?: string) =>
  call<MadeWorktree>("worktree_make", { folder, nodeId, name, branch: branch ?? null, base: base ?? null });
