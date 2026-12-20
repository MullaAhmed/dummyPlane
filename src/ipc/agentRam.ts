import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { call } from "./invoke";

/** Mirrors Rust's `AgentMemory`: the memory one agent's terminal and all it started use (their private working sets, as Task Manager's Memory column counts them). */
export interface AgentRamSample {
  nodeId: string;
  bytes: number;
}

/** Every agent that runs, at once, about every 5 s while the window shows; never where the system cannot tell whose a process is (macOS, Linux). */
export function onAgentRam(handler: (samples: AgentRamSample[]) => void): Promise<UnlistenFn> {
  return listen<AgentRamSample[]>("agent-memory", (event) => handler(event.payload));
}

/** Mirrors Rust's `AgentProcess`: a process of an agent's terminal. Its name is a short one, never its command line. */
export interface AgentProcess {
  pid: number;
  /** When it was created, as text (a number too long for JavaScript): with `pid`, it is this process and no later one. */
  created: string;
  name: string;
  bytes: number;
  /** False for the terminal's shell and the agent's own CLI. */
  stoppable: boolean;
}

/** The processes an agent's memory is made of, the biggest first. */
export const agentProcesses = (nodeId: string) => call<AgentProcess[]>("agent_processes", { nodeId });

/** Ends one of them and what it started; false when it had ended already. */
export const stopAgentProcess = (nodeId: string, { pid, created }: Pick<AgentProcess, "pid" | "created">) =>
  call<boolean>("agent_process_stop", { nodeId, pid, created });
