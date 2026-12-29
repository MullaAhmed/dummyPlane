import { useCallback, useEffect, useRef, useState } from "react";
import { readAgentsFolder } from "../agentsFolder";
import { worktreeNames, worktreeOffers, worktreeRebuildable, type Named, type Offers, type Rebuildable } from "../ipc";
import { mayGo } from "./view";

export interface WorktreesRead {
  offers: Offers | null;
  /** Those being judged, by name, while there are no offers to show yet. */
  names: readonly Named[] | null;
  /** Being read: for the first time, or again with the last list still shown. */
  reading: boolean;
  error: unknown;
  /** What can be made again in each worktree, by its path, once measured. "failed": it could not be. */
  sizes: Readonly<Record<string, Rebuildable | "failed">>;
  look: () => void;
}

/**
 * The worktrees of `project` as the app offers them, read once and again when asked: nothing follows the disk. The room
 * each would free is measured after, one worktree at a time, those that may go first, as it walks their folders.
 */
export function useWorktrees(project: string, base: string): WorktreesRead {
  const [offers, setOffers] = useState<Offers | null>(null);
  const [names, setNames] = useState<readonly Named[] | null>(null);
  const [reading, setReading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [sizes, setSizes] = useState<WorktreesRead["sizes"]>({});
  // An answer to a question since asked again, or to a page that closed, is dropped.
  const turn = useRef(0);

  const look = useCallback(async () => {
    const mine = ++turn.current;
    setReading(true);
    setError(null);
    // Unread names only leave the page as it was without them: the offers say what failed.
    void worktreeNames(project).then((read) => mine === turn.current && setNames(read), () => {});
    try {
      // The folder too, which the empty list names: it is read whether or not the list can be.
      const [read] = await Promise.all([worktreeOffers(project, base), readAgentsFolder(project).catch(() => null)]);
      if (mine !== turn.current) return;
      setOffers(read);
      setReading(false);
      const order = [...read.worktrees.filter(mayGo), ...read.worktrees.filter((offer) => !mayGo(offer))].filter((offer) => offer.rebuildableCount > 0);
      for (const { path } of order) {
        const size = await worktreeRebuildable(project, path).catch((failed: unknown) => {
          console.warn("a worktree was not measured", failed);
          return "failed" as const;
        });
        if (mine !== turn.current) return;
        setSizes((was) => ({ ...was, [path]: size }));
      }
    } catch (failed) {
      if (mine !== turn.current) return;
      setError(failed);
      setReading(false);
    }
  }, [project, base]);

  useEffect(() => {
    setOffers(null);
    setNames(null);
    setSizes({});
    void look();
    return () => void turn.current++;
  }, [look]);

  return { offers, names, reading, error, sizes, look };
}
