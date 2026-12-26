import { useCallback, useEffect, useRef, useState } from "react";
import { gitStatus, gitWorktree, type GitStatus } from "@/ipc/git";
import { repeatWhileSeen } from "@/lib/windowSeen";

/** As the canvas's branch chip reads it (shell/GitChip.tsx). */
const POLL_MS = 5000;

/**
 * The branch of the project's folder and how many files changed, kept fresh: the light read, whatever the page shows.
 * `status` is null outside a repository. `root` is the repository's own folder, which its changed files are named from.
 */
export function useBranch(folder: string) {
  const [status, setStatus] = useState<GitStatus | null>(null);
  const [root, setRoot] = useState<string | null>(null);
  // The folder shown: an answer for the one before it is dropped.
  const shown = useRef<string | null>(null);
  const look = useCallback(
    () =>
      gitStatus(folder).then(
        (next) => {
          if (shown.current === folder) setStatus(next);
        },
        () => {
          if (shown.current === folder) setStatus(null);
        },
      ),
    [folder],
  );
  useEffect(() => {
    if (!folder) return;
    shown.current = folder;
    setStatus(null);
    setRoot(null);
    gitWorktree(folder).then(
      (tree) => shown.current === folder && setRoot(tree?.root ?? null),
      () => {},
    );
    const stop = repeatWhileSeen(look, POLL_MS);
    return () => {
      shown.current = null;
      stop();
    };
  }, [folder, look]);
  return { status, root, look };
}

const slashed = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "");

/**
 * A changed file's path (from the repository's root) as the project names it (from its own folder), or null for one
 * outside the project: a project may be a folder of a larger repository. Windows' paths, whose case says nothing.
 */
export function inProject(root: string | null, folder: string, file: string): string | null {
  if (root === null) return null;
  const [top, own] = [slashed(root), slashed(folder)];
  if (own.toLowerCase() === top.toLowerCase()) return file;
  if (!own.toLowerCase().startsWith(`${top.toLowerCase()}/`)) return null;
  const inner = `${own.slice(top.length + 1)}/`;
  return file.toLowerCase().startsWith(inner.toLowerCase()) ? file.slice(inner.length) : null;
}
