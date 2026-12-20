/*
 * What the home screen's stories answer as: the CLIs found on this PC, and Git.
 */
import type { Project } from "@/ipc/db";
import { AGENT_IDS } from "@/ipc/pty";
import { agentActivityStore } from "@/store/agentActivity";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { nodesStore } from "@/store/nodes";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import type { AgentSeed } from "./agents";
import type { Fixtures } from "./index";
import { exampleNotifications } from "./notifications";
import { PROJECT_ID, WORKSPACE_ID } from "./names";
import { exampleProjects } from "./projects";
import { exampleDiagnostics, seedUsage } from "./shell";
import type { IpcAnswers } from "../mocks/ipc";

const found = (...ids: string[]) => AGENT_IDS.map((id) => ({ id, available: id === "shell" || id === "custom" || ids.includes(id) }));

/** Claude Code and Codex installed, Git there. */
export const homeMachine: IpcAnswers = {
  list_agents: found("claude", "codex"),
  diagnostics: exampleDiagnostics(),
};

/** No coding agent, no Git. */
export const noCli: IpcAnswers = {
  list_agents: found(),
  diagnostics: exampleDiagnostics({ git: null, gitBash: null }),
};

/* ---------- A Home with something to say ---------- */

/** The canvas of example-index, read this run like the one of example-project. */
const INDEX_WORKSPACE = "w-index";

const HOME_AGENTS: AgentSeed[] = [
  { id: "t-thor", name: "Thor", state: "waiting", minutes: 2, ramGb: 0.8, message: "Run the migration on the staging database?" },
  { id: "t-nehemia", name: "Nehemia", state: "failed", minutes: 5, ramGb: 0.3, summary: "End-to-end test: the sign-in page never loads" },
  { id: "t-hulk", name: "Hulk", state: "working", minutes: 7, ramGb: 1.9 },
  { id: "t-wanda", name: "Wanda", agent: "codex", state: "done", minutes: 3, ramGb: 0.5, summary: "Docs check: 4 links fixed, 1 left" },
  { id: "t-storm", name: "Storm", state: "stopped" },
  { id: "t-sif", name: "Sif", state: "waiting", minutes: 1, ramGb: 0.4, message: "Re-index the whole repo, or only src/?", payload: { autonomous: true } },
  { id: "t-loki", name: "Loki", agent: "grok", state: "working", minutes: 12, ramGb: 4.6 },
];
const IN_INDEX = ["t-sif", "t-loki"];

/** Four projects: agents at work in two, one quiet, one whose folder is gone. */
export function homeProjects(now = Date.now()): Project[] {
  const [project, plane, index] = exampleProjects(now);
  return [
    { ...project, workspaceCount: 1, liveAgents: 2, liveAgentIds: ["t-thor", "t-hulk"] },
    { ...plane, liveAgents: 0, liveAgentIds: [] },
    { ...index, lastOpenedAt: now - 12 * 60_000, liveAgents: 2, liveAgentIds: ["t-sif", "t-loki"] },
    { ...index, id: "p-site", name: "example-site", path: "D:/Old/example-site", position: 3, lastOpenedAt: now - 14 * 86_400_000, missing: true, liveAgents: 0, liveAgentIds: [] },
  ];
}

export interface HomeSceneOptions {
  /** The agents that run: all of them unless a story keeps some. */
  agents?: readonly string[];
  /** Claude's week, in percent used; null: no answer of Claude's yet. */
  week?: number | null;
  /** The finishes in the bell's history. */
  finishes?: boolean;
}

/** The home screen with agents in two projects, both canvases read this run. */
export function homeScene({ agents, week = 31, finishes = true }: HomeSceneOptions = {}, more: Fixtures = {}): Fixtures {
  const seeds = agents ? HOME_AGENTS.filter((a) => agents.includes(a.id)) : HOME_AGENTS;
  const running = (ids: readonly string[] | undefined) => (ids ?? []).filter((id) => seeds.some((a) => a.id === id));
  return {
    agents: seeds,
    projects: homeProjects().map((p) => ({ ...p, liveAgents: running(p.liveAgentIds).length, liveAgentIds: running(p.liveAgentIds) })),
    open: null,
    notifications: finishes ? exampleNotifications() : [],
    ...more,
    ipc: { ...homeMachine, projects_of_nodes: {}, ...more.ipc },
    apply: async () => {
      const { nodes } = nodesStore.getState();
      const moved = Object.fromEntries(IN_INDEX.filter((id) => nodes[id]).map((id) => [id, { ...nodes[id], workspaceId: INDEX_WORKSPACE }]));
      nodesStore.setState({ nodes: { ...nodes, ...moved } });
      workspaceProjectsStore.setState({ projectOf: { [WORKSPACE_ID]: PROJECT_ID, [INDEX_WORKSPACE]: "p-example-index" } });
      deciderWaitsStore.setState({ autonomous: { "t-sif": true } });
      if (week !== null) {
        seedUsage({ claude: { session: 42, week } });
        agentActivityStore.setState((s) => ({ activities: { ...s.activities } }));
      }
      await more.apply?.();
    },
  };
}
