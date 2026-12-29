import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import { worktreePlans, worktreeSpace, type CleanupPlan, type Space } from "../ipc";
import { cleanupRulesStore } from "./rules";
import { cleanupAvailableStore, cleanupRunsStore, runCleanup } from "./runner";

export interface CleanupRead {
  space: Space | null;
  /** By the worktree's path. */
  plans: Readonly<Record<string, CleanupPlan>>;
  cleaning: boolean;
  /** False while this build ships the cleanup off: the page shows the sizes and the warning alone. */
  available: boolean;
  /** "Clean up now", "Free … safely": a run the person asked for. */
  cleanNow: () => Promise<void>;
  /** `fresh`: walk the sizes again. */
  look: (fresh?: boolean) => void;
}

const key = (path: string) => path.replace(/\\/g, "/").toLowerCase();

export const planOf = (plans: CleanupRead["plans"], path: string): CleanupPlan | undefined => plans[key(path)];

/**
 * The room the project's worktrees take, what the cleanup plans for each, and what it removed lately. `waits`: the list is
 * being read, and none of this is asked before it is there. The plans read the same worktrees again and the sizes walk
 * every file of them: asked with the list, they held it up.
 */
export function useCleanup(project: string, base: string, waits: boolean): CleanupRead {
  const rules = useStore(cleanupRulesStore, (s) => s.rules);
  const runs = useStore(cleanupRunsStore, (s) => s.runs[project] ?? 0);
  const available = useStore(cleanupAvailableStore, (s) => s.available === true);
  const [space, setSpace] = useState<Space | null>(null);
  const [plans, setPlans] = useState<CleanupRead["plans"]>({});
  const [cleaning, setCleaning] = useState(false);
  const [asks, setAsks] = useState(0);
  /** The sizes are to be walked again, at the next read. */
  const walk = useRef(false);
  const turn = useRef(0);

  const look = useCallback((fresh = false) => {
    walk.current ||= fresh;
    setAsks((n) => n + 1);
  }, []);

  useEffect(() => {
    if (waits) return;
    const mine = ++turn.current;
    const fresh = walk.current;
    walk.current = false;
    void worktreePlans(project, base)
      .then((read) => mine === turn.current && setPlans(Object.fromEntries(read.map((plan) => [key(plan.path), plan]))))
      .catch((error: unknown) => console.warn("cleanup plans", error));
    void worktreeSpace(project, fresh)
      .then((read) => mine === turn.current && setSpace(read))
      .catch((error: unknown) => console.warn("worktree space", error));
  }, [project, base, rules, runs, asks, waits]);

  useEffect(() => () => void turn.current++, []);

  const cleanNow = useCallback(async () => {
    if (!available) return;
    setCleaning(true);
    try {
      await runCleanup(project, "button");
    } finally {
      setCleaning(false);
      look(true);
    }
  }, [project, look, available]);

  return { space, plans, cleaning, available, cleanNow, look };
}
