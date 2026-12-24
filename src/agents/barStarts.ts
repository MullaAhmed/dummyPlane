import { useAgents } from "./agentsStore";
import { defaultAgent } from "./catalog";
import { useDefaultAgent } from "./defaultAgent";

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
