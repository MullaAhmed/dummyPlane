import type { TerminalReportStatus } from "@/nodes/types";
import type { SubagentRows } from "./subagentRows";
import type { AgentActivity } from "@/store/agentActivity";
import { sessionOf, type NodeRecord } from "@/store/nodes";
import type { TerminalStatus } from "@/store/terminalStatus";

/**
 * Where an agent stands: the one reading that every count shares (the rail's pip, the title bar's Working count,
 * the agents panel's filters, the group labels, the tab badges, Go to). The status pill reads it the same way
 * (`pillOf`), so a count never says an agent works while its pill says otherwise.
 * - `starting`: its process is on its way;
 * - `active`: its process runs, its activity is not known yet;
 * - `working`, `waiting`: at work, or waiting for the user's answer;
 * - `ready`: resting, its turn over; `done`: resting on its last report (done, blocked or failed). What the person
 *   reads of a team member's blocked report is `waiting` (`withDecision`): the raw reading here stays `done`, which
 *   the mission's clock and stalls read;
 * - `left`: its agent exited and the terminal is back at its shell: no agent is there ("Agent exited");
 * - `stopped`: no process (stopped, exited, or failed to start).
 */
export type AgentState = "starting" | "active" | "working" | "waiting" | "ready" | "done" | "left" | "stopped";

/** An agent's state from its process, its activity and its last report, in the pill's order. */
export function agentStateOf(status: TerminalStatus | undefined, activity?: AgentActivity, report?: TerminalReportStatus): AgentState {
  if (status?.state === "starting") return "starting";
  // An activity can outlive a process that stopped: only a running one has any.
  if (status?.state !== "running") return "stopped";
  if (activity?.left) return "left";
  // Its CLI's prompt is not up yet (`@/nodes/terminal/boot`): its output's activity says nothing of it, as the pill reads.
  if (status.booting) return "active";
  if (activity?.activity === "working") return "working";
  if (activity?.activity === "waiting") return "waiting";
  if (report) return "done";
  return activity ? "ready" : "active";
}

/** Whether a Fleet's mission is at work: its team forming (`lancement`) or on its task (`en_cours`). */
export function missionWorks(record: NodeRecord | undefined): boolean {
  if (record?.kind !== "fleet") return false;
  const state = record.payload.mission?.state;
  return state === "lancement" || state === "en_cours";
}

/**
 * What the counts read of a Fleet at rest whose mission works: working, the mission is its work, though its own turn is
 * over, as its pill says (`FleetStatusPill`). What it waits on the person for (a decision, its own question) and its own
 * turn keep their say, and a Fleet whose process does not run, or whose agent exited, is not at work. A Fleet with no
 * mission under way, and a Manager at rest, count nothing: only what works or waits counts. For the counts alone
 * (`tallyAgents`): `agentStateIn` stays what the agent itself does, which the mission's own clock and stalls read.
 */
export function withMission(record: NodeRecord | undefined, state: AgentState): AgentState {
  return (state === "ready" || state === "active" || state === "done") && missionWorks(record) ? "working" : state;
}

/**
 * The states of an agent whose process runs with the agent in it and that is not resting on a report: what
 * "active" counts. An agent that reported (done, blocked or failed) is `done` and counted there, never also active;
 * a team member's blocked report is a wait the person reads (`withDecision`), counted once, as `waiting`.
 */
const LIVE: ReadonlySet<AgentState> = new Set<AgentState>(["active", "working", "waiting", "ready"]);

export const isLive = (state: AgentState): boolean => LIVE.has(state);

/**
 * Whether a node counts as an agent: a Fleet, or any node with an agent's session, whatever its role (a
 * terminal today; `sessionOf` names the others). A plain shell console runs no agent: it is never counted, nor is a
 * one-shot command (an install, a plugin's, an Ollama pull): it is a task, finished when it prints no more.
 */
export function isAgentNode(record: NodeRecord | undefined): boolean {
  if (record?.kind === "fleet") return true;
  const session = sessionOf(record);
  return session !== undefined && session.agent !== "shell" && session.oneShot !== true;
}

/** The state of node `id` if it is an agent, else null: what every count reads. */
export function agentStateIn(
  id: string,
  nodes: Readonly<Record<string, NodeRecord>>,
  statuses: Readonly<Record<string, TerminalStatus | undefined>>,
  activities: Readonly<Record<string, AgentActivity | undefined>>,
): AgentState | null {
  const record = nodes[id];
  if (!isAgentNode(record)) return null;
  return agentStateOf(statuses[id], activities[id], sessionOf(record)?.lastReport?.status);
}

/** Agents at work, waiting, and live (`active`): working and waiting are always part of active. */
export interface AgentTally {
  working: number;
  waiting: number;
  active: number;
}

/** The agents among `ids`, counted by state; a live one's running sub-agents (`./subagentRows`) are at work too. */
export function tallyAgents(
  ids: Iterable<string>,
  nodes: Readonly<Record<string, NodeRecord>>,
  statuses: Readonly<Record<string, TerminalStatus | undefined>>,
  activities: Readonly<Record<string, AgentActivity | undefined>>,
  subagents: SubagentRows = {},
): AgentTally {
  const tally: AgentTally = { working: 0, waiting: 0, active: 0 };
  for (const id of ids) {
    const own = agentStateIn(id, nodes, statuses, activities);
    const state = own === null ? null : withMission(nodes[id], own);
    if (state === null || !isLive(state)) continue;
    tally.active += 1;
    if (state === "working") tally.working += 1;
    if (state === "waiting") tally.waiting += 1;
    const running = subagents[id]?.filter((s) => s.state === "working").length ?? 0;
    tally.active += running;
    tally.working += running;
  }
  return tally;
}

/** The ids of the nodes of `workspaceId`, on screen or not (a tab's badge, Go to). */
export function workspaceNodeIds(nodes: Readonly<Record<string, NodeRecord>>, workspaceId: string): string[] {
  return Object.keys(nodes).filter((id) => nodes[id].workspaceId === workspaceId);
}
