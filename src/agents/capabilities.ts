import type { AgentId } from "@/ipc/pty";
import table from "./capabilities.json";

/**
 * What each CLI can do with dummyPlane, read from one table (`capabilities.json`), never from a list of names kept by hand.
 * A leaf module (the stored nodes are read with it): it imports the JSON and the `AgentId` type, nothing else.
 *
 * A cell is `built` when dummyPlane does it today; `buildable`, `probe` and `limit` count as "no" in the interface until a
 * card builds them, so a control is never offered and then refused. Rust reads the same file.
 */

export type CellState = "built" | "buildable" | "probe" | "limit" | "na";

export type Capability = keyof typeof table.capabilities;

export interface Cell {
  state: CellState;
  /** How it is (or would be) done. */
  how?: string;
  /** Why the CLI cannot: shown to people as is. */
  why?: string;
  /** A key of `sources`, or the file that does it today. */
  source?: string;
  /** Where it can be checked: unit tests, the CLI's own commands, or only the real app. */
  check?: string;
  /** The CLI does it by itself; dummyPlane adds nothing, so no adapter has to produce it. */
  native?: boolean;
  /** Built from the CLI's documentation, not yet run on it. A read-only rail in this state carries no Fleet (`fleetBlocker`). */
  unverified?: boolean;
}

/** An agent is a CLI that takes a prompt; Shell and Custom are bare terminals. */
export type AgentKind = "agent" | "bare";

/**
 * Values still kept by hand, because the formula that will replace them (named on each) gives a different answer today.
 * They live in the table so that nothing else decides on an agent's name.
 */
export interface Traits {
  /** Listed as "Launch <agent>" in the command palette. */
  paletteLaunch: boolean;
  /** Takes an agent preset. AN-41: `instructions` is built. */
  presets: boolean;
  /** The ＋ menu says outright that nothing stops its deletes. AN-52: `deleteGuard` is not built. */
  deleteWarning: boolean;
  /**
   * The CLI is started on a conversation id that dummyPlane gives it (Claude `--session-id`, Gemini `--session-id`,
   * Grok Build `-s`): a terminal holds one from its creation, and a new conversation is a new id. Without it the CLI
   * names its own, once it has saved it, and the terminal learns it (Codex's notify).
   */
  ownSessionId: boolean;
}

interface AgentEntry {
  kind: AgentKind;
  traits: Traits;
  cells: Record<Capability, Cell>;
}

const AGENTS = table.agents as unknown as Record<AgentId, AgentEntry>;

/** The ids of the table, in its order (the launch menu's: `AGENT_IDS`). */
const IDS = Object.keys(AGENTS) as AgentId[];

export const capabilityNames = Object.keys(table.capabilities) as Capability[];

/** The table's sources: a key to the vendor page the cell was read from. */
export const SOURCES: Readonly<Record<string, string>> = table.sources;

export const cellOf = (agent: AgentId, capability: Capability): Cell => AGENTS[agent].cells[capability];

/** Whether dummyPlane does it for this CLI today. */
export const can = (agent: AgentId, capability: Capability): boolean => AGENTS[agent].cells[capability].state === "built";

/** The CLI's own limit, as it is shown to people, or null when the cell is anything but a limit. */
export const limitOf = (agent: AgentId, capability: Capability): string | null => {
  const cell = AGENTS[agent].cells[capability];
  return cell.state === "limit" ? (cell.why ?? null) : null;
};

/** The agents that have the capability built, in the launch menu's order. */
export const agentsWith = (capability: Capability): AgentId[] => IDS.filter((agent) => can(agent, capability));

const canAll = (agent: AgentId, capabilities: readonly Capability[]) => capabilities.every((capability) => can(agent, capability));

/** A Fleet or a Manager needs the tools, the role, an enforced read-only rail, a permission and a prompt it can tell is up. */
const FLEET_NEEDS: readonly Capability[] = ["tools", "role", "readOnly", "permission", "ready"];
/** A team agent or a sub-agent needs the same, less the read-only rail. */
const TEAM_NEEDS: readonly Capability[] = ["tools", "role", "permission", "ready"];

/** A Fleet's rail is a promise that nothing is written: a need that is built but not yet run on the CLI does not keep it. */
const met = (agent: AgentId, need: Capability): boolean => can(agent, need) && !(need === "readOnly" && cellOf(agent, need).unverified);

export const runsFleet = (agent: AgentId): boolean => FLEET_NEEDS.every((need) => met(agent, need));
/** What keeps a CLI from running a Fleet: the first need it lacks (or whose rail is unverified), with its cell. Null when it can. */
export function fleetBlocker(agent: AgentId): { capability: Capability; cell: Cell } | null {
  const capability = FLEET_NEEDS.find((need) => !met(agent, need));
  return capability ? { capability, cell: cellOf(agent, capability) } : null;
}
export const isTeamAgent = (agent: AgentId): boolean => canAll(agent, TEAM_NEEDS);
/** The step strip, outputs, boards, drawings and notes all arrive through dummyPlane's tools. */
export const showsSteps = (agent: AgentId): boolean => can(agent, "tools");
/** Its questions are read off the screen and answered (`agents/dialogScreen.ts`). */
export const answersDialogs = (agent: AgentId): boolean => can(agent, "dialogs");
/** A pasted image path is attached as is: the others get it written in the message. */
export const attachesPastedImages = (agent: AgentId): boolean => can(agent, "images");
/** `run_command` types its slash commands, where it can tell the prompt is up first (`ready`). */
export const canRunCommand = (agent: AgentId): boolean => can(agent, "commands") && can(agent, "ready");
/** Whether a terminal of this CLI is started on an id dummyPlane gives it: it has its conversation before it runs. */
export const startsWithOwnId = (agent: AgentId): boolean => AGENTS[agent].traits.ownSessionId && can(agent, "sessionId");

export const hasPresets = (agent: AgentId): boolean => AGENTS[agent].traits.presets;

/** A CLI with an agent in it; a Shell or a Custom command would run `/effort` as a program. */
export const isAgentCli = (agent: AgentId): boolean => AGENTS[agent].kind === "agent";

/** The CLIs a Fleet can run on. */
export const fleetAgents = (): AgentId[] => IDS.filter(runsFleet);
export const presetAgents = (): AgentId[] => IDS.filter(hasPresets);
/** The CLIs a model router can route: they take a model and can be a team agent. */
export const routedAgents = (): AgentId[] => IDS.filter((agent) => can(agent, "model") && isTeamAgent(agent));
/** The routed CLIs whose levels the user maps in Settings: Claude's are built in (`LEVELS`). */
export const mappedAgents = (): AgentId[] => routedAgents().filter((agent) => agent !== "claude");
export const imageAgents = (): AgentId[] => IDS.filter(attachesPastedImages);
/** The agents the ＋ menu says outright that nothing stops their deletes. */
export const deleteWarned = (): AgentId[] => IDS.filter((agent) => AGENTS[agent].traits.deleteWarning && !can(agent, "deleteGuard"));
/** The agents of "Launch …" in the palette. */
export const paletteAgents = (): AgentId[] => IDS.filter((agent) => AGENTS[agent].traits.paletteLaunch);
