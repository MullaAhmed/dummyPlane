import { agentsStore, isAvailable } from "@/agents/agentsStore";
import { AGENTS } from "@/agents/catalog";
import { messages } from "@/i18n";
import type { AgentInfo } from "@/ipc/pty";
import { FLEET_CAPABLE } from "./capable";
import { fleetMessages } from "./messages";

/** The CLIs a Fleet can run on, as a person reads them: "Claude or Codex". It grows by itself as adapters land. */
export function fleetCliNames(): string {
  const names = FLEET_CAPABLE.map((id) => AGENTS[id].label);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : (names[0] ?? "");
}

/** Whether the agents are known and none of the CLIs that run a Fleet is installed: a Fleet could only be refused. */
export const noFleetCli = (agents: readonly AgentInfo[], loaded: boolean): boolean => loaded && !FLEET_CAPABLE.some((id) => isAvailable(agents, id));

/** "Needs a CLI that runs Fleets: Claude or Codex": what a greyed Fleet entry says. */
export const fleetNeeds = (): string => messages(fleetMessages).agent.needs(fleetCliNames());

/** The reason a Fleet entry is greyed, from the agents known now; null when a Fleet can start. */
export function fleetBlockedReason(): string | null {
  const { agents, loaded } = agentsStore.getState();
  return noFleetCli(agents, loaded) ? fleetNeeds() : null;
}
