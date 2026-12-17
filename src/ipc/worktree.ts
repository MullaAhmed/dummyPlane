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

/** `folder`: the agent's own, in the project's checkout or in a worktree of it; `nodeId`: whose worktree it is, for the delete guard. */
export const worktreeMake = (folder: string, nodeId: string, name: string, branch?: string, base?: string) =>
  call<MadeWorktree>("worktree_make", { folder, nodeId, name, branch: branch ?? null, base: base ?? null });
