import { useAgents } from "./agentsStore";
import { defaultAgent } from "./catalog";
import { useDefaultAgent } from "./defaultAgent";

/**
 * Whether no coding agent's program is on this PC: what Home calls "No coding agent found" (`home/GettingStarted`).
 * False while the programs are still being looked for.
 */
export function useNoAgentProgram(): boolean {
  return useAgents((s) => s.loaded && !s.agents.some((a) => a.available && a.id !== "shell" && a.id !== "custom"));
}

/**
 * Whether a line written in the command bar can start an agent, on a canvas that has none: where the Default agent is
 * a chat, which takes a first message. Another CLI starts in a terminal that is not ready for a line yet.
 */
export function useBarStarts(): boolean {
  const agents = useAgents((s) => s.agents);
  // Read again when the choice or the last one launched changes.
  useDefaultAgent((s) => `${s.choice}/${s.last}`);
  return defaultAgent(agents) === "claude";
}
