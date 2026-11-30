import { useEffect, useState } from "react";
import { gitWorktree, type Worktree } from "@/ipc/git";
import type { TerminalPayload } from "@/nodes/types";

/**
 * The worktree an agent works in, for its foot ("⑂ auth-fix (dummyplane/auth)"): where its agent is now, read
 * from git, again every WORKTREE_POLL_MS since an agent may switch branches or enter another worktree.
 */

/** How long a read stands; every agent working in one folder shares it. */
export const WORKTREE_POLL_MS = 15_000;

const reads = new Map<string, { at: number; read: Promise<Worktree | null> }>();

/** The worktree `path` is in, null outside one; git runs at most once per WORKTREE_POLL_MS for a folder. */
export function readWorktree(path: string, now = Date.now()): Promise<Worktree | null> {
  const known = reads.get(path);
  if (known && now - known.at < WORKTREE_POLL_MS) return known.read;
  const read = gitWorktree(path).then(
    (worktree) => worktree ?? null,
    () => null,
  );
  reads.set(path, { at: now, read });
  return read;
}

/** Tests start from no read. */
export function forgetWorktrees() {
  reads.clear();
}

/**
 * Where the agent works now: where its Claude says it is (`cwd`, from its status line: it follows a `cd` and a
 * worktree it entered), else the folder its running process started in, else its own folder.
 */
export function agentFolder(payload: TerminalPayload, cwd: string | null, running: boolean): string {
  return cwd ?? (running ? payload.launched?.cwd : undefined) ?? payload.cwd;
}

const same = (a: Worktree | null, b: Worktree | null) => a === b || (!!a && !!b && a.root === b.root && a.branch === b.branch && a.linked === b.linked);

/**
 * The worktree `path` is in, read again every WORKTREE_POLL_MS; null outside one. Another folder keeps the last one
 * shown until its own read lands: an agent's folder moves with each `cd` it makes, mostly within one worktree, and
 * the fact would blink at each.
 */
export function useWorktree(path: string | null): Worktree | null {
  const [worktree, setWorktree] = useState<Worktree | null>(null);
  useEffect(() => {
    if (!path) {
      setWorktree(null);
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The next read once this one is done: on a large repository git can take a while.
    const read = () =>
      readWorktree(path)
        .then((next) => alive && setWorktree((known) => (same(known, next) ? known : next)))
        .finally(() => {
          if (alive) timer = setTimeout(read, WORKTREE_POLL_MS);
        });
    void read();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [path]);
  return worktree;
}

/** A worktree's name: its top folder's. */
export function worktreeName(worktree: Worktree): string {
  const parts = worktree.root.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? worktree.root;
}
