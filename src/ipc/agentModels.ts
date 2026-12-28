import { invoke } from "@/host";
import type { AgentId } from "@/ipc/pty";

/** A model its CLI offers (`agents::models`): what `-m` takes, how to call it, and the reasoning levels it takes. */
export interface ModelChoice {
  id: string;
  label: string;
  /** The levels it takes, in its order; empty when it takes no choice. */
  efforts: string[];
  /** The level it uses when none is chosen. */
  defaultEffort: string | null;
}

/**
 * The models `agent`'s own CLI offers, read from the CLI (Codex's catalog), or, while the person's model proxy is on and
 * serves it, the ones the proxy lists. Empty for a CLI whose list dummyPlane does not read: Claude's names are built in
 * (`@/mission/router`) unless the proxy is on (`@/modelProxy/models`), and the others take a model typed by name.
 */
export const agentModels = (agent: AgentId, cwd: string): Promise<ModelChoice[]> => invoke("agent_models", { agent, cwd });
