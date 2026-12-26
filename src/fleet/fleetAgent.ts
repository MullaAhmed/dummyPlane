import { toastError } from "@/lib/errorToast";
import { createStore, useStore } from "zustand";
import { agentsStore, loadedAgents } from "@/agents/agentsStore";
import { fleetBlocker, isAgentCli } from "@/agents/capabilities";
import { messages } from "@/i18n";
import { getSetting, setSetting } from "@/ipc/db";
import { AGENT_IDS, type AgentId } from "@/ipc/pty";
import { errorText } from "@/lib/format";
import { FLEET_CAPABLE } from "./capable";
import { fleetMessages } from "./messages";

const KEY = "fleet.agent";

export { FLEET_CAPABLE };

/** The AI CLIs the choice lists, in the launch menu's order: every one, so that a limit is read before it is hit. */
export const FLEET_CANDIDATES: readonly AgentId[] = AGENT_IDS.filter(isAgentCli);

/** Why a CLI cannot carry a Fleet: a limit of its own (its reason, from the capability table), or just not yet. */
export type Unsupported = { kind: "limit"; why: string } | { kind: "unverified" } | { kind: "notYet" };

/** Why a CLI cannot carry a Fleet; null when it can. */
export function whyNot(agent: AgentId): Unsupported | null {
  const blocker = fleetBlocker(agent);
  if (!blocker) return null;
  if (blocker.cell.state === "limit" && blocker.cell.why) return { kind: "limit", why: blocker.cell.why };
  // Built from the CLI's documentation and not yet run on it: said as it is, not as "not supported".
  return blocker.cell.unverified ? { kind: "unverified" } : { kind: "notYet" };
}

interface FleetAgentState {
  /** The user's choice; null until one is made. */
  agent: AgentId | null;
}

export const fleetAgentStore = createStore<FleetAgentState>()(() => ({ agent: null }));
export const useFleetAgent = <T,>(selector: (state: FleetAgentState) => T) => useStore(fleetAgentStore, selector);

const isAgentId = (value: unknown): value is AgentId => typeof value === "string" && (AGENT_IDS as readonly string[]).includes(value);

/** At boot. An unreadable or unknown setting is no choice. */
export async function loadFleetAgent() {
  try {
    const saved = await getSetting<unknown>(KEY);
    fleetAgentStore.setState({ agent: isAgentId(saved) ? saved : null });
  } catch (error) {
    console.warn(`fleet agent setting: ${errorText(error)}`);
  }
}

export async function setFleetAgent(agent: AgentId) {
  fleetAgentStore.setState({ agent });
  await setSetting(KEY, agent).catch((error: unknown) => toastError(messages(fleetMessages).agent.notSaved, { error, next: messages(fleetMessages).agent.forNow }));
}

/**
 * What the Fleet, its team and what they start run on: the user's choice; until one is made, or when it
 * cannot carry a Fleet, the first installed CLI that can, Claude when none is known.
 */
export function fleetAgent(): AgentId {
  const { agent } = fleetAgentStore.getState();
  if (agent && FLEET_CAPABLE.includes(agent)) return agent;
  const installed = FLEET_CAPABLE.find((id) => agentsStore.getState().agents.some((info) => info.id === id && info.available));
  return installed ?? "claude";
}

/** Before a Fleet is created: the CLI it runs on (`fleetAgent`), once the installed ones are known. Never asks. */
export async function ensureFleetAgent(): Promise<AgentId> {
  await loadedAgents();
  return fleetAgent();
}
