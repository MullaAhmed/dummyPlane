import { useCallback, useEffect, useRef, useState } from "react";
import { approvedCount, setupWaitingFolders } from "../ipc";
import type { FolderWaits } from "../types";
import { STARTS_HOLD_BACK } from "./holds";

/**
 * The folders of the project in which something waits, and how many approvals could be taken back. Read when the Library
 * opens, when the window is back and after each decision (`again`): nothing tells of a change. It runs git once per
 * folder, so it can take seconds: the page shows what it has meanwhile, and a read asked for during one follows it.
 */
export function useFolders(projectId: string): { folders: readonly FolderWaits[]; approved: number; again: () => void } {
  const [folders, setFolders] = useState<readonly FolderWaits[]>([]);
  const [approved, setApproved] = useState(0);
  const run = useRef({ busy: false, once: false, over: false });
  const again = useCallback(() => {
    if (!STARTS_HOLD_BACK) return;
    const at = run.current;
    if (at.busy) {
      at.once = true;
      return;
    }
    at.busy = true;
    // What cannot be read is left as it was: the project's own folder, read apart, says when reading fails.
    const missed = (error: unknown) => console.warn("the folders in which something waits were not read", error);
    const count = approvedCount(projectId).then((now) => !at.over && setApproved(now ?? 0), missed);
    const list = setupWaitingFolders(projectId).then((now) => !at.over && setFolders(now ?? []), missed);
    void Promise.all([count, list]).then(() => {
      at.busy = false;
      if (!at.once || at.over) return;
      at.once = false;
      again();
    });
  }, [projectId]);
  useEffect(() => {
    const at = run.current;
    at.over = false;
    again();
    window.addEventListener("focus", again);
    return () => {
      at.over = true;
      window.removeEventListener("focus", again);
    };
  }, [again]);
  return { folders, approved, again };
}
