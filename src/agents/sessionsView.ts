import type { SceneFrame } from "@/canvas/groups";
import type { Project } from "@/ipc/db";
import { pillActivity, pillOf } from "@/nodes/terminal/pill";
import { isAsleep, readFleetPayload, type TerminalReportStatus } from "@/nodes/types";
import type { AgentActivity } from "@/store/agentActivity";
import { terminalOf, type NodeRecord } from "@/store/nodes";
import type { TerminalStatus } from "@/store/terminalStatus";
import type { Workspace } from "@/store/workspaces";
import { isAgentNode, missionWorks, tallyAgents } from "./agentState";
import { filterCounts, narrowed, panelSections, panelStateOf, type PanelAgent, type PanelFilter, type PanelSection } from "./agentsView";
import { AGENTS } from "./catalog";
import type { SubagentRows } from "./subagentRows";

/*
 * The Agents dropdown (AgentsPanel.tsx): the open project's agents, as a tree. It lists every agent of its canvases: the
 * canvas on screen by group (its frames are the only ones the app has), then its Fleets, then the agents of its other
 * canvases, each with its canvas. Its second tab lists the other projects with an active agent, under the same filters
 * (`elsewhereProjects`).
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
  needsYou?: PanelAgent["needsYou"];
  subagents?: PanelAgent["subagents"];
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
  /** The sub-agents each agent's session runs itself. */
  subagents?: SubagentRows;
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
function readAgent(id: string, record: NodeRecord, input: Pick<SessionsInput, "statuses" | "activities" | "subagents">): PanelAgent {
  const own = input.subagents?.[id];
  return { ...readNode(id, record, input), ...(own ? { subagents: own } : {}) };
}

/** Whether the agent's row asks for the person (`pillOf`): it waits, it reported blocked or failed, or its process did not start or broke off. */
function asking(status: TerminalStatus, activity: AgentActivity | undefined, report?: TerminalReportStatus, asleep = false): { needsYou?: true } {
  const { tone } = pillOf(status, pillActivity(status, activity), false, report, asleep);
  return tone === "failed" || tone === "waiting" ? { needsYou: true } : {};
}

function readNode(id: string, record: NodeRecord, input: Pick<SessionsInput, "statuses" | "activities">): PanelAgent {
  const status = input.statuses[id] ?? { state: "stopped" as const };
  const activity = input.activities[id];
  if (record.kind === "fleet") {
    const own = panelStateOf(status, activity, record.payload.session?.lastReport?.status);
    const state = (own === "idle" || own === "active") && status.state === "running" && missionWorks(record) ? "working" : own;
    // A mission at work is the Fleet's word, whatever its own session last reported.
    const needs = state === "working" ? {} : asking(status, activity, record.payload.session?.lastReport?.status);
    return { id, name: readFleetPayload(record.payload).name, agent: "claude", state, ...needs };
  }
  const payload = terminalOf(record)!;
  // A plain shell is never at work nor waiting (`isAgentNode`).
  const state = panelStateOf(status, activity, payload.lastReport?.status, isAgentNode(record));
  return {
    id,
    name: payload.name || AGENTS[payload.agent].label,
    agent: payload.agent,
    state,
    ...(isAgentNode(record) ? asking(status, activity, payload.lastReport?.status, isAsleep(payload)) : {}),
    since: status.state === "running" ? activity?.since : undefined,
  };
}

/** Whether the agent `id` asks for the person, as its row says: what the Agents panel counts under Waiting, for any other count of the same agents. */
export const asksForPerson = (id: string, nodes: Readonly<Record<string, NodeRecord>>, input: Pick<SessionsInput, "statuses" | "activities">): boolean =>
  isAgentNode(nodes[id]) && readNode(id, nodes[id], input).needsYou === true;

const folded = (text: string) => text.toLocaleLowerCase();

/** Each row and those under it: what the filters' figures count. */
const withSubagents = (agents: readonly PanelAgent[]): Pick<PanelAgent, "state" | "needsYou">[] => agents.flatMap((a) => [a, ...(a.subagents ?? [])]);

/** A tab that holds terminals and Fleets: not the project's code, notes or settings, nor Usage's nor an output's (`isCanvas`). */
const holdsAgents = (kind: Workspace["kind"]) => kind !== "code" && kind !== "notes" && kind !== "settings" && kind !== "output" && kind !== "usage";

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
    if (record.kind === "fleet") sceneFleets.push({ id, name: agent.name, state: agent.state, ...(agent.needsYou ? { needsYou: agent.needsYou } : {}), ...(agent.subagents ? { subagents: agent.subagents } : {}) });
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
  const fleets = sceneFleets.flatMap((f) => narrowed(fleetAgent(f), filter, (a) => match(a, sceneName)) ?? []);
  const shownOthers = others.flatMap((r) => narrowed(r, filter, (a) => match(a, r.workspaceName)) ?? []);

  const everyone = [...sceneAgents, ...sceneFleets.map(fleetAgent), ...others];
  return {
    sections,
    fleets,
    allFleets: sceneFleets.length,
    others: shownOthers,
    shown: sections.reduce((n, s) => n + s.agents.length, 0) + fleets.length + shownOthers.length,
    counts: filterCounts(withSubagents(everyone)),
    active: tallyAgents(everyone.map((a) => a.id), nodes, input.statuses, input.activities, input.subagents).active,
    total: withSubagents(everyone).length,
  };
}

/** Another project with an active agent: its rows under the filter and the search, the waiting ones first. */
export interface ElsewhereProject {
  id: string;
  name: string;
  rows: SessionRow[];
}

export interface ElsewhereInput extends Pick<SessionsInput, "workspaces" | "nodes" | "isClosed" | "statuses" | "activities" | "subagents" | "filter" | "query"> {
  /** Every project, in the picker's order. */
  projects: readonly Project[];
  openProjectId: string | null;
  /** The project of every canvas read this run (`workspaceProjectsStore`). */
  projectOf: Readonly<Record<string, string>>;
}

export interface Elsewhere {
  /** In the picker's order; only those with a row under the filter and the search. */
  projects: ElsewhereProject[];
  /** The filters' figures: every agent of the projects with an active one, whatever the filter and the search. */
  counts: Record<PanelFilter, number>;
  /** "Active N", as on the first tab. */
  active: number;
  /** Every agent of those projects, whatever the filter and the search. */
  total: number;
  /** Agents whose canvas's project is not known yet: the panel asks Rust (`lookUpProjects`). */
  unplaced: { id: string; workspaceId: string; projectId: null }[];
}

const RANK: Record<PanelAgent["state"], number> = { waiting: 0, working: 1, active: 2, idle: 3, stopped: 4 };
const rank = (agent: PanelAgent) => (agent.needsYou ? RANK.waiting : RANK[agent.state]);

/**
 * The other projects with an active agent, and their running agents. An agent's process starts only from its terminal on
 * screen, so every one that runs anywhere is known: a project not opened this run has none. A stopped one may not be in
 * memory (only the canvases read this run are): none is listed, or the figures would change with the tabs visited.
 */
export function elsewhereProjects(input: ElsewhereInput): Elsewhere {
  const { nodes, isClosed, projectOf, filter } = input;
  const query = folded(input.query.trim());
  const has = (text: string | undefined) => query === "" || (text !== undefined && folded(text).includes(query));
  const openTabs = new Set(input.workspaces.map((w) => w.id));
  const byProject = new Map<string, Omit<SessionRow, "workspaceName">[]>();
  const unplaced: Elsewhere["unplaced"] = [];
  for (const [id, record] of Object.entries(nodes)) {
    const { workspaceId } = record;
    if (openTabs.has(workspaceId) || !listed(record) || isClosed(id)) continue;
    const projectId = projectOf[workspaceId];
    // The open project's, a tab of its still being read included.
    if (projectId !== undefined && projectId === input.openProjectId) continue;
    const agent = readAgent(id, record, input);
    if (agent.state === "stopped") continue;
    if (projectId === undefined) unplaced.push({ id, workspaceId, projectId: null });
    else byProject.set(projectId, [...(byProject.get(projectId) ?? []), { ...agent, workspaceId, fleet: record.kind === "fleet" }]);
  }
  const projects: ElsewhereProject[] = [];
  const everyone: SessionRow[] = [];
  let active = 0;
  for (const project of input.projects) {
    const own = byProject.get(project.id);
    if (!own) continue;
    const live = tallyAgents(own.map((r) => r.id), nodes, input.statuses, input.activities, input.subagents).active;
    if (live === 0) continue;
    active += live;
    // Its canvases go unnamed: another project's tabs are not read, the project's name stands for them.
    const rows = own.map((r): SessionRow => ({ ...r, workspaceName: project.name }));
    everyone.push(...rows);
    const shown = rows.flatMap((r) => narrowed(r, filter, (a) => has(project.name) || has(a.name) || has(AGENTS[a.agent]?.label)) ?? []);
    if (shown.length > 0) projects.push({ id: project.id, name: project.name, rows: shown.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)) });
  }
  return { projects, counts: filterCounts(withSubagents(everyone)), active, total: withSubagents(everyone).length, unplaced };
}
