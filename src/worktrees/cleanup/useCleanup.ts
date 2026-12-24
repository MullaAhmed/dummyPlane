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

/** The room the project's worktrees take, what the cleanup plans for each, and what it removed lately. */
export function useCleanup(project: string, base: string): CleanupRead {
  const rules = useStore(cleanupRulesStore, (s) => s.rules);
  const runs = useStore(cleanupRunsStore, (s) => s.runs[project] ?? 0);
  const available = useStore(cleanupAvailableStore, (s) => s.available === true);
  const [space, setSpace] = useState<Space | null>(null);
  const [plans, setPlans] = useState<CleanupRead["plans"]>({});
  const [cleaning, setCleaning] = useState(false);
  const turn = useRef(0);

  const look = useCallback(
    (fresh = false) => {
      const mine = ++turn.current;
      void worktreePlans(project, base)
        .then((read) => mine === turn.current && setPlans(Object.fromEntries(read.map((plan) => [key(plan.path), plan]))))
        .catch((error: unknown) => console.warn("cleanup plans", error));
      void worktreeSpace(project, fresh)
        .then((read) => mine === turn.current && setSpace(read))
        .catch((error: unknown) => console.warn("worktree space", error));
    },
    [project, base, rules],
  );

  useEffect(() => {
    look();
    return () => void turn.current++;
  }, [look, runs]);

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
