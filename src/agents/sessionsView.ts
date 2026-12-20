import type { SceneFrame } from "@/canvas/groups";
import { readFleetPayload } from "@/nodes/types";
import type { AgentActivity } from "@/store/agentActivity";
import { terminalOf, type NodeRecord } from "@/store/nodes";
import type { TerminalStatus } from "@/store/terminalStatus";
import type { Workspace } from "@/store/workspaces";
import { isAgentNode, missionWorks, tallyAgents } from "./agentState";
import { filterCounts, inFilter, panelSections, panelStateOf, type PanelAgent, type PanelFilter, type PanelSection } from "./agentsView";
import { AGENTS } from "./catalog";

/*
 * The Agents dropdown (AgentsPanel.tsx): the open project's agents, as a tree. It lists every agent of its canvases: the
 * canvas on screen by group (its frames are the only ones the app has), then its Fleets, then the agents of its other
 * canvases, each with its canvas. Another project's agents are not listed: the title bar's chip says which of them wait
 * (waitingElsewhere.ts).
 */

/** An agent of the tree outside the canvas on screen: a row that goes to its canvas. */
export interface SessionRow extends PanelAgent {
  workspaceId: string;
  workspaceName: string;
  fleet: boolean;
}

/** A Fleet of the canvas on screen. */
export interface SceneFleet {
  id: string;
  name: string;
  state: PanelAgent["state"];
}

export interface SessionsTree {
  /** The canvas on screen by group. */
  sections: PanelSection[];
  /** The Fleets of the canvas on screen shown, and how many it has whatever the filter. */
  fleets: SceneFleet[];
  allFleets: number;
  /** The agents of the project's other canvases, in their tabs' order. */
  others: SessionRow[];
  /** How many rows the tree lists under the filter and the search. */
  shown: number;
  /** The filters' figures: every agent of the project, whatever the filter and the search. */
  counts: Record<PanelFilter, number>;
  /** "Active N": the project's agents that run with the agent in them, as every count reads it (`tallyAgents`). */
  active: number;
  /** Every agent of the project, whatever the filter and the search: none says "No agent", else "No agent in this filter". */
  total: number;
}

export interface SessionsInput {
  /** The open project's tabs. */
  workspaces: readonly Pick<Workspace, "id" | "name" | "kind">[];
  /** The canvas whose scene is on screen (or was last: a Code or Notes tab keeps it), and its nodes and frames. */
  sceneWorkspaceId: string | null;
  sceneNodeIds: readonly string[];
  frames: readonly SceneFrame[];
  nodes: Readonly<Record<string, NodeRecord>>;
  /** A node taken off its canvas, kept in memory for an undo only (`nodesStore.isClosed`). */
  isClosed: (id: string) => boolean;
  statuses: Readonly<Record<string, TerminalStatus | undefined>>;
  activities: Readonly<Record<string, AgentActivity | undefined>>;
  filter: PanelFilter;
  /** The search: an agent's name, its CLI or its canvas's name; empty shows all. */
  query: string;
}

/** A node the dropdown lists: an agent's or a console's terminal (never a one-shot install), or a Fleet. */
function listed(record: NodeRecord | undefined): boolean {
  if (record?.kind === "fleet") return true;
  const payload = terminalOf(record);
  return payload !== undefined && payload.oneShot !== true;
}

/** An agent as the panel reads it (`panelStateOf`); a Fleet at rest whose mission works is at work. */
function readAgent(id: string, record: NodeRecord, input: Pick<SessionsInput, "statuses" | "activities">): PanelAgent {
  const status = input.statuses[id] ?? { state: "stopped" as const };
  const activity = input.activities[id];
  if (record.kind === "fleet") {
    const own = panelStateOf(status, activity, record.payload.session?.lastReport?.status);
    const state = (own === "idle" || own === "active") && status.state === "running" && missionWorks(record) ? "working" : own;
    return { id, name: readFleetPayload(record.payload).name, agent: "claude", state };
  }
  const payload = terminalOf(record)!;
  // A plain shell is never at work nor waiting (`isAgentNode`).
  const state = panelStateOf(status, activity, payload.lastReport?.status, isAgentNode(record));
  return {
    id,
    name: payload.name || AGENTS[payload.agent].label,
    agent: payload.agent,
    state,
    since: status.state === "running" ? activity?.since : undefined,
  };
}

const folded = (text: string) => text.toLocaleLowerCase();

/** A tab that holds terminals and Fleets: not the project's code, notes or settings, nor an output's (`isCanvas`). */
const holdsAgents = (kind: Workspace["kind"]) => kind !== "code" && kind !== "notes" && kind !== "settings" && kind !== "output";

export function sessionsTree(input: SessionsInput): SessionsTree {
  const { nodes, isClosed, filter } = input;
  const query = folded(input.query.trim());
  const has = (text: string | undefined) => query === "" || (text !== undefined && folded(text).includes(query));
  const match = (a: PanelAgent, workspaceName: string | undefined) => has(a.name) || has(AGENTS[a.agent]?.label) || has(workspaceName);
  const canvases = input.workspaces.filter((w) => holdsAgents(w.kind));

  // The canvas on screen: its agents in scene order, its Fleets apart.
  const sceneIds = new Set(input.sceneNodeIds);
  const sceneAgents: PanelAgent[] = [];
  const sceneFleets: SceneFleet[] = [];
  for (const id of input.sceneNodeIds) {
    const record = nodes[id];
    if (!listed(record)) continue;
    const agent = readAgent(id, record, input);
    if (record.kind === "fleet") sceneFleets.push({ id, name: agent.name, state: agent.state });
    else sceneAgents.push(agent);
  }

  // The project's other canvases, from what is in memory.
  const others: SessionRow[] = [];
  for (const [id, record] of Object.entries(nodes)) {
    if (sceneIds.has(id) || !listed(record) || isClosed(id)) continue;
    // None: another project's node, one of a tab that is no canvas, or one of the canvas on screen its scene does not hold yet.
    const canvas = canvases.find((w) => w.id === record.workspaceId && w.id !== input.sceneWorkspaceId);
    if (!canvas) continue;
    others.push({ ...readAgent(id, record, input), workspaceId: canvas.id, workspaceName: canvas.name, fleet: record.kind === "fleet" });
  }
  const tabOrder = (row: SessionRow) => canvases.findIndex((w) => w.id === row.workspaceId);
  others.sort((a, b) => tabOrder(a) - tabOrder(b));

  const sceneName = canvases.find((w) => w.id === input.sceneWorkspaceId)?.name;
  const fleetAgent = (f: SceneFleet): PanelAgent => ({ ...f, agent: "claude" });
  const sections = panelSections(sceneAgents, input.frames, filter, (a) => match(a, sceneName));
  const fleets = sceneFleets.filter((f) => inFilter(f, filter) && match(fleetAgent(f), sceneName));
  const shownOthers = others.filter((r) => inFilter(r, filter) && match(r, r.workspaceName));

  const everyone = [...sceneAgents, ...sceneFleets.map(fleetAgent), ...others];
  return {
    sections,
    fleets,
    allFleets: sceneFleets.length,
    others: shownOthers,
    shown: sections.reduce((n, s) => n + s.agents.length, 0) + fleets.length + shownOthers.length,
    counts: filterCounts(everyone),
    active: tallyAgents(everyone.map((a) => a.id), nodes, input.statuses, input.activities).active,
    total: everyone.length,
  };
}
