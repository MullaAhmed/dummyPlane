import type { SceneFrame } from "@/canvas/groups";
import type { Project } from "@/ipc/db";
import { readFleetPayload } from "@/nodes/types";
import type { AgentActivity } from "@/store/agentActivity";
import { terminalOf, type NodeRecord } from "@/store/nodes";
import type { TerminalStatus } from "@/store/terminalStatus";
import type { Workspace } from "@/store/workspaces";
import { isAgentNode, missionWorks, tallyAgents } from "./agentState";
import { filterCounts, inFilter, panelSections, panelStateOf, type PanelAgent, type PanelFilter, type PanelSection } from "./agentsView";
import { AGENTS } from "./catalog";

/*
 * The sessions sidebar (AgentsPanel.tsx): the user's agents across their projects, as a tree. The project on screen
 * comes first and lists every agent of its canvases: the canvas on screen by group, as the panel always did (its
 * frames are the only ones the app has), then its Fleets, then the agents of its other canvases, each with the name of
 * its canvas. Another project lists the agents that run there: its nodes are in memory only for the canvases read this
 * run, and an agent's process starts only from its terminal on screen (nodes/terminal/registry.ts), so every agent
 * that runs anywhere is known, while a stopped one of a project left behind may not be.
 */

/** An agent of the tree outside the canvas on screen: a row that names its canvas and goes there. */
export interface SessionRow extends PanelAgent {
  workspaceId: string;
  /** Its canvas's name; null while it is not known (another project's tabs are read on their own). */
  workspaceName: string | null;
  fleet: boolean;
}

/** A Fleet of the canvas on screen. */
export interface SceneFleet {
  id: string;
  name: string;
  state: PanelAgent["state"];
}

export interface ProjectBranch {
  id: string;
  name: string;
  /** The project on screen. */
  open: boolean;
  /** The canvas on screen by group (the open project alone; empty for another). */
  sections: PanelSection[];
  /** The Fleets of the canvas on screen shown, and how many it has whatever the filter (the open project alone). */
  fleets: SceneFleet[];
  allFleets: number;
  /** The open project's other canvases' agents; another project's running agents. */
  others: SessionRow[];
  /** What the branch lists under the filter and the search: its figure, the rows it shows once unfolded. */
  shown: number;
  /** Every agent the branch has, whatever the filter and the search: none says "No agent", else "No agent in this filter". */
  total: number;
}

export interface SessionsTree {
  branches: ProjectBranch[];
  /** The filters' figures: every agent of the tree, whatever the filter and the search. */
  counts: Record<PanelFilter, number>;
  /** "Active N": the agents that run with the agent in them, every project's, as every count reads it (`tallyAgents`). */
  active: number;
  /** Every agent of the tree, whatever the filter and the search. */
  total: number;
  /** Running agents whose canvas's project is not known yet: the sidebar asks Rust (`projectsOfNodes`). */
  unplaced: { id: string; workspaceId: string; projectId: null }[];
}

export interface SessionsInput {
  /** Every project, in the picker's order. */
  projects: readonly Project[];
  openProjectId: string | null;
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
  /** The project of every canvas read this run (`workspaceProjectsStore`). */
  projectOf: Readonly<Record<string, string>>;
  /** The names of other projects' tabs, read for the rows that name them. */
  workspaceNames: Readonly<Record<string, string>>;
  filter: PanelFilter;
  /** The search: an agent's name, its CLI or its canvas, or its project's name; empty shows all. */
  query: string;
}

/** A node the sidebar lists: an agent's or a console's terminal (never a one-shot install), or a Fleet. */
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
  const { nodes, isClosed, projectOf, filter } = input;
  const query = folded(input.query.trim());
  const has = (text: string | null | undefined) => query === "" || (text != null && folded(text).includes(query));
  const canvases = input.workspaces.filter((w) => holdsAgents(w.kind));
  const openCanvasIds = new Set(canvases.map((w) => w.id));
  const openTabIds = new Set(input.workspaces.map((w) => w.id));
  const nameOf = (workspaceId: string) => input.workspaces.find((w) => w.id === workspaceId)?.name ?? input.workspaceNames[workspaceId] ?? null;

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

  // The rest of memory: the open project's other canvases (every agent), other projects' (those that run).
  const elsewhere = new Map<string, SessionRow[]>();
  const openOthers: SessionRow[] = [];
  const unplaced: SessionsTree["unplaced"] = [];
  for (const [id, record] of Object.entries(nodes)) {
    if (sceneIds.has(id) || !listed(record) || isClosed(id)) continue;
    const { workspaceId } = record;
    if (workspaceId === input.sceneWorkspaceId) continue;
    const row: SessionRow = { ...readAgent(id, record, input), workspaceId, workspaceName: nameOf(workspaceId), fleet: record.kind === "fleet" };
    if (openCanvasIds.has(workspaceId)) {
      openOthers.push(row);
      continue;
    }
    // A tab of the open project still being read, or one that is not a canvas: not another project's.
    if (openTabIds.has(workspaceId)) continue;
    const projectId = projectOf[workspaceId];
    if (input.openProjectId !== null && projectId === input.openProjectId) continue;
    if (row.state === "stopped") continue;
    if (projectId === undefined) {
      unplaced.push({ id, workspaceId, projectId: null });
      continue;
    }
    elsewhere.set(projectId, [...(elsewhere.get(projectId) ?? []), row]);
  }
  // The open project's other canvases in their tabs' order; another project's agents by name, its tabs not known in order.
  const tabOrder = (row: SessionRow) => canvases.findIndex((w) => w.id === row.workspaceId);
  openOthers.sort((a, b) => tabOrder(a) - tabOrder(b));
  for (const rows of elsewhere.values()) rows.sort((a, b) => a.name.localeCompare(b.name));

  const everyone: PanelAgent[] = [...sceneAgents, ...sceneFleets.map((f) => ({ ...f, agent: "claude" as const })), ...openOthers, ...[...elsewhere.values()].flat()];
  const matchRow = (projectName: string) => (a: PanelAgent & { workspaceName?: string | null }) =>
    has(projectName) || has(a.name) || has(AGENTS[a.agent]?.label) || has(a.workspaceName);
  const shownRows = (rows: readonly SessionRow[], projectName: string) => rows.filter((r) => inFilter(r, filter) && matchRow(projectName)(r));

  const branches: ProjectBranch[] = [];
  // The open project always has its branch, the canvas on screen in it: a list not read yet only leaves its name blank.
  const open: Pick<Project, "id" | "name"> = input.projects.find((p) => p.id === input.openProjectId) ?? { id: input.openProjectId ?? "", name: "" };
  const ordered = [open, ...input.projects.filter((p) => p.id !== open.id)];
  for (const project of ordered) {
    const isOpen = project === open;
    if (isOpen) {
      const match = matchRow(project.name);
      const sceneName = input.sceneWorkspaceId ? nameOf(input.sceneWorkspaceId) : null;
      const sections = panelSections(sceneAgents, input.frames, filter, (a) => match({ ...a, workspaceName: sceneName }));
      const fleets = sceneFleets.filter((f) => inFilter(f, filter) && match({ ...f, agent: "claude", workspaceName: sceneName }));
      const others = shownRows(openOthers, project.name);
      const shown = sections.reduce((n, s) => n + s.agents.length, 0) + fleets.length + others.length;
      // Searching, a project with nothing to show leaves the tree; the open one stays, to say so.
      const total = sceneAgents.length + sceneFleets.length + openOthers.length;
      branches.push({ id: project.id, name: project.name, open: true, sections, fleets, allFleets: sceneFleets.length, others, shown, total });
      continue;
    }
    const all = elsewhere.get(project.id) ?? [];
    const others = shownRows(all, project.name);
    if (query !== "" && others.length === 0 && !has(project.name)) continue;
    branches.push({ id: project.id, name: project.name, open: false, sections: [], fleets: [], allFleets: 0, others, shown: others.length, total: all.length });
  }

  const ids = everyone.map((a) => a.id);
  return {
    branches,
    counts: filterCounts(everyone),
    active: tallyAgents(ids, nodes, input.statuses, input.activities).active,
    total: everyone.length,
    unplaced,
  };
}

/** A tab of the Workspaces view: its agents as its badge counts them (`tallyAgents`), every one it holds too. */
export interface WorkspaceLine {
  id: string;
  name: string;
  kind: Workspace["kind"];
  /** A canvas (an unknown kind reads as one): the code, notes, settings and outputs' tabs hold no agent. */
  holdsAgents: boolean;
  agents: number;
  working: number;
  waiting: number;
}

/** The open project's tabs, in their order, matching the search; a canvas counts the agents its nodes hold, another tab none. */
export function workspaceLines(
  workspaces: readonly Pick<Workspace, "id" | "name" | "kind">[],
  nodes: Readonly<Record<string, NodeRecord>>,
  isClosed: (id: string) => boolean,
  statuses: Readonly<Record<string, TerminalStatus | undefined>>,
  activities: Readonly<Record<string, AgentActivity | undefined>>,
  query: string,
): WorkspaceLine[] {
  const wanted = folded(query.trim());
  return workspaces
    .filter((w) => wanted === "" || folded(w.name).includes(wanted))
    .map((w) => {
      const ids = holdsAgents(w.kind) ? Object.keys(nodes).filter((id) => nodes[id].workspaceId === w.id && !isClosed(id) && listed(nodes[id])) : [];
      const tally = tallyAgents(ids, nodes, statuses, activities);
      return { id: w.id, name: w.name, kind: w.kind, holdsAgents: holdsAgents(w.kind), agents: ids.filter((id) => isAgentNode(nodes[id])).length, working: tally.working, waiting: tally.waiting };
    });
}
