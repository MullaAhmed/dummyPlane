import { createStore, useStore } from "zustand";
import { onCodexUsage, type CodexUsageEvent, type CodexWindow } from "@/ipc/usage";
import type { Limit } from "./usage";

/** The plan's windows as Codex last sent them, whichever thread sent them: they are the account's. */
interface CodexPlan {
  planType: string | null;
  /** In the order Codex gives them: the short one first. */
  windows: CodexWindow[];
  at: number;
}

interface CodexUsageState {
  plan: CodexPlan | null;
  /** What each thread of this run has used (its total so far), by its id. */
  threads: Record<string, { nodeId: string; total: number; at: number }>;
  apply: (event: CodexUsageEvent, now: number) => void;
}

/** What Codex's rollouts report, kept in memory; nothing here is read from the screen. */
export const codexUsageStore = createStore<CodexUsageState>()((set) => ({
  plan: null,
  threads: {},
  apply: (event, now) => {
    const windows = [event.primary, event.secondary].filter((window): window is CodexWindow => window !== null);
    set((state) => ({
      // A turn that carried no window (a count with tokens alone) leaves the plan as it was.
      plan: windows.length ? { planType: event.planType, windows, at: now } : state.plan,
      threads: event.tokens ? { ...state.threads, [event.sessionId]: { nodeId: event.nodeId, total: event.tokens.total, at: now } } : state.threads,
    }));
  },
}));

export const useCodexUsage = <T,>(selector: (state: CodexUsageState) => T): T => useStore(codexUsageStore, selector);

/** For the app's whole life: every turn's figures update the usage. */
export async function installCodexUsage() {
  await onCodexUsage((event) => codexUsageStore.getState().apply(event, Date.now()));
}

/** A window as the meter's bar takes it. */
export const asLimit = (window: CodexWindow): Limit => ({ usedPercent: window.usedPercent, resetsAt: window.resetsAt });

/** What this run's threads have used, in tokens. */
export const threadsTotal = (threads: CodexUsageState["threads"]): number => Object.values(threads).reduce((sum, thread) => sum + thread.total, 0);
