import { messages } from "@/i18n";
import type { SceneFrame } from "@/canvas/groups";
import type { AgentId } from "@/ipc/pty";
import type { TerminalReportStatus } from "@/nodes/types";
import type { AgentActivity } from "@/store/agentActivity";
import type { TerminalStatus } from "@/store/terminalStatus";
import { agentStateOf } from "./agentState";
import { agentsMessages } from "./messages";
import type { SubagentRow } from "./subagentRows";
import { ROLES } from "./roles";

/**
 * What the agents panel tells about an agent.
 * `active`: the process starts, or runs and its activity is not known (the pill says Starting).
 */
export type PanelState = "working" | "waiting" | "active" | "idle" | "stopped";

/**
 * What the panel's filters show, in their order: All, Waiting, Working, Done. `waiting`: what needs the person, an
 * agent that reads Failed or Blocked included (the user, 2026-12-20). `done`: not working and not waiting: reported done, finished its
 * turn (idle) or its process ended; each row's word still says which. A starting agent, one whose activity is not known
 * yet or a busy console (state `active`) shows under `all` alone.
 */
export type PanelFilter = "all" | "waiting" | "working" | "done";

export const PANEL_FILTERS: readonly { id: PanelFilter; label: string }[] = (["all", "waiting", "working", "done"] as const).map(
  (id) => ({
    id,
    get label() {
      return messages(agentsMessages).filters[id];
    },
  }),
);

/** Whether an agent shows under `filter` (the Fleets' section filters with the agents). */
export const inFilter = (agent: Pick<PanelAgent, "state" | "needsYou">, filter: PanelFilter): boolean => {
  if (filter === "all") return true;
  if (agent.needsYou) return filter === "waiting";
  if (filter === "done") return agent.state === "idle" || agent.state === "stopped";
  return agent.state === filter;
};

export interface PanelAgent {
  id: string;
  name: string;
  agent: AgentId;
  state: PanelState;
  /** Its row reads Failed, Blocked, or why it did not start: it counts under Waiting whatever its state. */
  needsYou?: true;
  /** Since when the agent is in its state (running agents only). */
  since?: number;
  /** The sub-agents its session runs itself, listed under it. */
  subagents?: SubagentRow[];
}

/** The agent as `filter` and the search list it, with those of its sub-agents that pass; null when neither it nor one of them does. */
export function narrowed<T extends PanelAgent>(agent: T, filter: PanelFilter, match: (agent: PanelAgent) => boolean): T | null {
  const own = match(agent);
  const subagents = agent.subagents?.filter((s) => inFilter(s, filter) && (own || match({ ...agent, name: s.name })));
  if (!(own && inFilter(agent, filter)) && !subagents?.length) return null;
  return subagents ? { ...agent, subagents } : agent;
}

export interface PanelSection {
  /** The group's frame, or null for the agents outside groups. */
  id: string | null;
  name: string;
  color: string | null;
  agents: PanelAgent[];
  /** The section's agents and those in each state whatever the filter: its header says what the group's canvas label says. */
  members: number;
  working: number;
  waiting: number;
  /** At rest: its turn over or its report in (`idle`). */
  ready: number;
  /** Its members run more than one CLI (a Shell counts as one): only then do the rows name theirs. */
  mixed: boolean;
}

/**
 * The panel's word for an agent's state (`agentStateOf`, the reading every count shares): a running agent
 * takes its activity, rests once its turn is over or its last report stands, and is active while its activity
 * is unknown or its process starts. An agent that exited ("Agent exited") is stopped, like an ended process.
 * A plain shell console (`agent` false) is never at work nor waiting: it is active while it runs.
 */
export function panelStateOf(status: TerminalStatus, activity?: AgentActivity, report?: TerminalReportStatus, agent = true): PanelState {
  const state = agentStateOf(status, activity, report);
  switch (state) {
    case "working":
    case "waiting":
      return agent ? state : "active";
    case "ready":
    case "done":
      return "idle";
    case "left":
    case "stopped":
      return "stopped";
    case "starting":
    case "active":
      return "active";
  }
}

/**
 * Each group in scene order, then "Outside a group"; only the agents of `filter` that `match` (the sidebar's search),
 * no empty section. A section's figures count its members whatever the filter and the search.
 */
export function panelSections(
  agents: readonly PanelAgent[],
  frames: readonly SceneFrame[],
  filter: PanelFilter,
  match: (agent: PanelAgent) => boolean = () => true,
): PanelSection[] {
  const shown = (all: readonly PanelAgent[]) => all.flatMap((a) => narrowed(a, filter, match) ?? []);
  const totals = (all: readonly PanelAgent[]) => ({
    members: all.length,
    working: all.filter((a) => a.state === "working").length,
    // As the filter counts them: the header must not call a group ready whose agent failed or is blocked.
    waiting: all.filter((a) => inFilter(a, "waiting")).length,
    // A plain shell console is no agent: the group label does not count it at rest either.
    ready: all.filter((a) => a.state === "idle" && !a.needsYou && a.agent !== "shell").length,
    mixed: new Set(all.map((a) => a.agent)).size > 1,
  });
  const inGroups = new Set<string>();
  const sections: PanelSection[] = [];
  for (const frame of frames) {
    if (!frame.group) continue;
    frame.memberIds.forEach((id) => inGroups.add(id));
    const members = agents.filter((a) => frame.memberIds.includes(a.id));
    const listed = shown(members);
    if (listed.length > 0) {
      sections.push({ id: frame.id, name: frame.name, color: ROLES[frame.group.role].color, agents: listed, ...totals(members) });
    }
  }
  const outside = agents.filter((a) => !inGroups.has(a.id));
  const listed = shown(outside);
  if (listed.length > 0) {
    sections.push({ id: null, name: messages(agentsMessages).outsideGroup, color: null, agents: listed, ...totals(outside) });
  }
  return sections;
}

export function filterCounts(agents: readonly Pick<PanelAgent, "state" | "needsYou">[]): Record<PanelFilter, number> {
  const counts: Record<PanelFilter, number> = { all: agents.length, waiting: 0, working: 0, done: 0 };
  for (const a of agents) {
    for (const filter of ["waiting", "working", "done"] as const) if (inFilter(a, filter)) counts[filter]++;
  }
  return counts;
}
