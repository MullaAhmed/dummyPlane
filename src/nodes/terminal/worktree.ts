import { useEffect, useState } from "react";
import { gitWorktree, type Worktree } from "@/ipc/git";
import type { WorkplaceEvent } from "@/ipc/activity";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf, updateSession } from "@/store/nodes";

/**
 * The worktree an agent works in, for its foot ("⑂ auth-fix (dummyplane/auth)"): where its agent is now, read
 * from git, again every WORKTREE_POLL_MS since an agent may switch branches or enter another worktree.
 */

/**
 * Keeps where an agent works with its node, as Rust reads it from its tool calls (`agents::workplace`): said when it
 * changes, and still known once the agent sleeps or the app starts again.
 */
export function keepWorkplace({ nodeId, folder, sessionId }: WorkplaceEvent) {
  const known = terminalOf(nodesStore.getState().nodes[nodeId])?.worksIn;
  if (known?.folder === folder && (known.sessionId ?? null) === sessionId) return;
  updateSession(nodeId, { worksIn: { folder, ...(sessionId ? { sessionId } : {}) } });
}

/** The checkout its calls said it works in, in the conversation it runs now; none of it is left in a new one. */
export function workplaceOf(payload: TerminalPayload): string | null {
  const { worksIn } = payload;
  if (!worksIn) return null;
  return payload.engine || worksIn.sessionId === payload.sessionId ? worksIn.folder : null;
}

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
 * Where the agent stands when its calls say nothing of it (`workplaceOf`), as another CLI's: where its Claude says it
 * is (`cwd`, from its status line: it follows a `cd` inside the project and a worktree it entered, but Claude Code puts
 * the shell back after a command in a worktree outside it), else the folder its running process started in, else its own.
 */
export function agentFolder(payload: TerminalPayload, cwd: string | null, running: boolean): string {
  return cwd ?? (running ? payload.launched?.cwd : undefined) ?? payload.cwd;
}

async function firstWorktree(folders: readonly string[]): Promise<Worktree | null> {
  for (const folder of folders) {
    const worktree = await readWorktree(folder);
    if (worktree) return worktree;
  }
  return null;
}

const same = (a: Worktree | null, b: Worktree | null) => a === b || (!!a && !!b && a.root === b.root && a.branch === b.branch && a.linked === b.linked);

/**
 * The worktree `path` is in, read again every WORKTREE_POLL_MS; null outside one. Another folder keeps the last one
 * shown until its own read lands: an agent's folder moves with each `cd` it makes, mostly within one worktree, and
 * the fact would blink at each. `works`, where its calls say it works, comes first while it is a worktree: one that was
 * merged and removed since is not.
 */
export function useWorktree(path: string | null, works: string | null = null): Worktree | null {
  const [worktree, setWorktree] = useState<Worktree | null>(null);
  useEffect(() => {
    const folders = [works, path].filter((folder) => folder !== null && folder !== "") as string[];
    if (folders.length === 0) {
      setWorktree(null);
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The next read once this one is done: on a large repository git can take a while.
    const read = () =>
      firstWorktree(folders)
        .then((next) => alive && setWorktree((known) => (same(known, next) ? known : next)))
        .finally(() => {
          if (alive) timer = setTimeout(read, WORKTREE_POLL_MS);
        });
    void read();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [path, works]);
  return worktree;
}

/** A worktree's name: its top folder's. */
export function worktreeName(worktree: Worktree): string {
  const parts = worktree.root.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? worktree.root;
}
