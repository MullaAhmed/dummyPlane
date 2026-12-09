import { createStore, useStore } from "zustand";
import { getSetting, setSetting } from "@/ipc/db";
import { AGENT_IDS, type AgentId, type AgentInfo } from "@/ipc/pty";
import { errorText } from "@/lib/format";
import { isAgentCli } from "./capabilities";

/**
 * The Default agent: the CLI "New console", the ring's first wedge, the ＋ menu's tick and Compose's slots start. Either
 * "last" (the default value: the CLI the person launched last, else the first installed one) or one CLI fixed in Settings.
 */
export type DefaultChoice = "last" | AgentId;

interface DefaultAgentState {
  choice: DefaultChoice;
  /** The CLI the person launched last; null until they launch one. */
  last: AgentId | null;
}

export const defaultAgentStore = createStore<DefaultAgentState>()(() => ({ choice: "last", last: null }));
export const useDefaultAgent = <T,>(selector: (state: DefaultAgentState) => T) => useStore(defaultAgentStore, selector);

const CHOICE_KEY = "agent.default";
const LAST_KEY = "agent.last";

const isAgentId = (value: unknown): value is AgentId => typeof value === "string" && (AGENT_IDS as readonly string[]).includes(value);

/** The CLIs that start without a model or a command: Ollama needs one, Custom is any command, a Shell is no CLI. */
export const takesDefault = (agent: AgentId): boolean => isAgentCli(agent) && agent !== "ollama";

/** At boot. An unreadable or unknown setting is no choice: "last" and no last launch. */
export async function loadDefaultAgent() {
  try {
    const [choice, last] = await Promise.all([getSetting<unknown>(CHOICE_KEY), getSetting<unknown>(LAST_KEY)]);
    defaultAgentStore.setState({ choice: isAgentId(choice) ? choice : "last", last: isAgentId(last) && takesDefault(last) ? last : null });
  } catch (error) {
    console.warn(`default agent setting: ${errorText(error)}`);
  }
}

/** Settings' row: a CLI fixed, or "last" again. */
export async function setDefaultChoice(choice: DefaultChoice) {
  defaultAgentStore.setState({ choice });
  await setSetting(CHOICE_KEY, choice).catch((error: unknown) => console.warn(`default agent setting: ${errorText(error)}`));
}

/**
 * The person launched `agent`: from the canvas ring, the ＋ menu, the palette, Compose, New console, a preset, a group's
 * "Add an agent" or the header's agent switch. Never `spawn_agent`, a mission's team, a Fleet's session, a restore, a
 * relaunch, a clone or an agent adopted from a Shell: those do not call it.
 */
export function noteLaunched(agent: AgentId) {
  if (!takesDefault(agent) || defaultAgentStore.getState().last === agent) return;
  defaultAgentStore.setState({ last: agent });
  void setSetting(LAST_KEY, agent).catch((error: unknown) => console.warn(`default agent setting: ${errorText(error)}`));
}

const installed = (agents: readonly AgentInfo[], agent: AgentId) => agents.some((info) => info.id === agent && info.available);

/**
 * The Default agent among those found: the fixed choice if it is installed, else the last launched if it still is, else
 * the first installed CLI in the catalog's order, else a Shell. Custom is never it: a command can be anything.
 */
export function resolveDefaultAgent(agents: readonly AgentInfo[]): AgentId {
  const { choice, last } = defaultAgentStore.getState();
  if (choice !== "last" && installed(agents, choice)) return choice;
  if (last && installed(agents, last)) return last;
  return AGENT_IDS.find((id) => takesDefault(id) && installed(agents, id)) ?? "shell";
}
