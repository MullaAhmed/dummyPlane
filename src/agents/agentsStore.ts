import { createStore, useStore } from "zustand";
import { listAgents, listShells, refreshPath, type AgentId, type AgentInfo, type ShellKind } from "@/ipc/pty";

interface AgentsState {
  agents: AgentInfo[];
  shells: ShellKind[];
  /** The agents were looked for at least once. */
  loaded: boolean;
  /** Looks for the agents on the PATH again (an install shows up without restart). */
  load: () => Promise<void>;
  /** "Check again": Windows' PATH is read again first. */
  recheck: () => Promise<void>;
}

export const agentsStore = createStore<AgentsState>()((set, get) => ({
  agents: [],
  shells: [],
  loaded: false,
  load: async () => {
    const [agents, shells] = await Promise.all([listAgents(), listShells()]);
    // An answer that is no list (a backend that answers nothing) is no agent found, never a list every reader must guard.
    set({ agents: Array.isArray(agents) ? agents : [], shells: Array.isArray(shells) ? shells : [], loaded: true });
  },
  recheck: async () => {
    await refreshPath();
    await get().load();
  },
}));

export function useAgents<T>(selector: (state: AgentsState) => T): T {
  return useStore(agentsStore, selector);
}

/** Whether this agent's program was found on the PATH (a Shell and a Custom command always are): the one answer of every list of agents. */
export const isAvailable = (agents: readonly AgentInfo[], id: AgentId): boolean => agents.some((a) => a.id === id && a.available);

/** The agents, looked for first if they never were: a launch before the list loads must not fall back to a Shell. */
export async function loadedAgents(): Promise<AgentInfo[]> {
  if (!agentsStore.getState().loaded) await agentsStore.getState().load().catch(() => undefined);
  return agentsStore.getState().agents ?? [];
}

/** Whether this CLI is installed, the agents looked for first if they never were. */
export async function agentInstalled(id: AgentId): Promise<boolean> {
  if (!agentsStore.getState().loaded) await agentsStore.getState().load();
  return agentsStore.getState().agents.some((a) => a.id === id && a.available);
}

/** Whether Claude Code is installed. */
export const claudeInstalled = () => agentInstalled("claude");
