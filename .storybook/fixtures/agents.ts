import type { RoleId } from "@/agents/roles";
import { canvasStore } from "@/canvas/canvasStore";
import type { SceneFrame } from "@/canvas/groups";
import type { AgentId } from "@/ipc/pty";
import type { TerminalPayload, TerminalReport } from "@/nodes/types";
import { agentActivityStore, type AgentActivity } from "@/store/agentActivity";
import { agentRamStore } from "@/store/agentRam";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { terminalStatusStore, type TerminalStatus } from "@/store/terminalStatus";
import type { IpcAnswers } from "../mocks/ipc";
import { EXAMPLE_FOLDER, WORKSPACE_ID } from "./names";

/**
 * Where an agent stands, as a story asks for it. Each sets the stores the app reads it from:
 * - working, waiting, ready: its process runs (terminalStatus "running") and its activity says so;
 * - done, blocked, failed: it runs, rests, and its last report says so (Done, Blocked, Failed);
 * - booting: its process runs, its CLI's prompt is not up yet (Starting);
 * - starting: not started yet (the staggered start of a group);
 * - stopped: its process ended, or was never started;
 * - exited: its process ended on its own (code 1);
 * - error: its process could not start.
 */
export type AgentState = "working" | "waiting" | "ready" | "done" | "blocked" | "failed" | "booting" | "starting" | "stopped" | "exited" | "error";

export interface AgentSeed {
  /** The node id; also what a story passes to the components that take one (`id`, `nodeId`). */
  id: string;
  name: string;
  /** Its CLI; Claude Code when left out. */
  agent?: AgentId;
  state: AgentState;
  /** For how long it has been in that state, in minutes (the "7 min" of a row). */
  minutes?: number;
  /** What a waiting agent asks; what an error says. */
  message?: string;
  /** The report's words, for done, blocked and failed. */
  summary?: string;
  /** The id of the group (`GroupSeed.id`) it stands in; outside any group when left out. */
  group?: string;
  /** Its memory, in GB: the RAM chip (4 GB and more takes the warning tone). Only for an agent whose process runs. */
  ramGb?: number;
  /** Anything else of its saved payload: title, task, model, spawnedBy, role… */
  payload?: Partial<TerminalPayload>;
}

/** A group of agents on the canvas: a frame. Its members are the agents whose `group` is its id. */
export interface GroupSeed {
  id: string;
  name: string;
  role?: RoleId;
  pantheon?: string;
}

const RUNNING = new Set<AgentState>(["working", "waiting", "ready", "done", "blocked", "failed", "booting"]);
const REPORTED: Partial<Record<AgentState, TerminalReport["status"]>> = { done: "done", blocked: "blocked", failed: "failed" };
const ACTIVITY: Partial<Record<AgentState, AgentActivity["activity"]>> = {
  working: "working",
  waiting: "waiting",
  ready: "idle",
  done: "idle",
  blocked: "idle",
  failed: "idle",
};

function statusOf(seed: AgentSeed): TerminalStatus {
  switch (seed.state) {
    case "booting":
      return { state: "running", booting: true };
    case "starting":
      return { state: "starting" };
    case "stopped":
      return { state: "stopped" };
    case "exited":
      return { state: "exited", code: 1 };
    case "error":
      return { state: "error", message: seed.message ?? "The CLI could not start: it is not on the PATH." };
    default:
      return { state: "running" };
  }
}

/** The terminal node an agent seed stands for: what `nodesStore` holds for it. */
export function terminalRecord(seed: AgentSeed): NodeRecord {
  const report = REPORTED[seed.state];
  const payload: TerminalPayload = {
    title: seed.name,
    name: seed.name,
    agent: seed.agent ?? "claude",
    cwd: EXAMPLE_FOLDER,
    shell: "default",
    command: "",
    ...(report ? { lastReport: { status: report, summary: seed.summary ?? "Sign-in redirect fixed; 12 tests pass." } } : {}),
    ...seed.payload,
  };
  return { workspaceId: WORKSPACE_ID, kind: "terminal", payload };
}

const GROUP_SIZE = { width: 1600, height: 1000 };

/**
 * Puts agents on the canvas on screen, in the order given, with their groups: the nodes, their process status, their
 * activity, their memory and the frames. What it does not name is left as the reset left it (empty).
 */
export function seedAgents(agents: readonly AgentSeed[], groups: readonly GroupSeed[] = []) {
  const now = Date.now();
  const nodes: Record<string, NodeRecord> = {};
  const statuses: Record<string, TerminalStatus> = {};
  const activities: Record<string, AgentActivity> = {};
  for (const seed of agents) {
    nodes[seed.id] = terminalRecord(seed);
    statuses[seed.id] = statusOf(seed);
    const activity = ACTIVITY[seed.state];
    if (activity) {
      activities[seed.id] = {
        activity,
        since: now - (seed.minutes ?? 3) * 60_000,
        ...(seed.state === "waiting" ? { message: seed.message ?? "Run the migration on the staging database?" } : {}),
      };
    }
  }
  const frames: SceneFrame[] = groups.map((group, i) => ({
    id: group.id,
    name: group.name,
    x: i * (GROUP_SIZE.width + 200),
    y: 0,
    ...GROUP_SIZE,
    group: { role: group.role ?? "general", pantheon: group.pantheon ?? "marvel" },
    memberIds: agents.filter((a) => a.group === group.id).map((a) => a.id),
  }));
  nodesStore.setState((s) => ({ nodes: { ...s.nodes, ...nodes } }));
  terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, ...statuses } }));
  // Straight in, not through `apply`: it drops an event older than the one held.
  agentActivityStore.setState((s) => ({ activities: { ...s.activities, ...activities }, under: {} }));
  canvasStore.setState((s) => ({ nodeIds: [...s.nodeIds, ...agents.map((a) => a.id)], frames: [...s.frames, ...frames] }));
  const ram = agents.filter((a) => a.ramGb !== undefined && RUNNING.has(a.state)).map((a) => ({ nodeId: a.id, bytes: a.ramGb! * 1024 ** 3 }));
  if (ram.length > 0) agentRamStore.getState().apply(ram);
}

/** What Rust would say of these agents: the terminals that run, their activity (for components that ask it again). */
export function agentAnswers(agents: readonly AgentSeed[]): IpcAnswers {
  const now = Date.now();
  const live = agents.filter((a) => RUNNING.has(a.state));
  return {
    pty_list: live.map((a) => a.id),
    agent_activity_snapshot: {
      activities: live
        .filter((a) => ACTIVITY[a.state])
        .map((a) => ({ nodeId: a.id, activity: ACTIVITY[a.state], since: now - (a.minutes ?? 3) * 60_000, ...(a.state === "waiting" ? { message: a.message ?? "" } : {}) })),
      subagents: [],
      background: [],
      hooksAvailable: true,
    },
  };
}

/** The two groups of the example canvas. */
export const EXAMPLE_GROUPS: GroupSeed[] = [
  { id: "g-signin", name: "Sign-in rework", role: "backend" },
  { id: "g-index", name: "Index the repo", role: "docs" },
];

/** The eight example agents, one of each state worth seeing, on four CLIs, in two groups. */
export const EXAMPLE_AGENTS: AgentSeed[] = [
  { id: "t-hulk", name: "Hulk", state: "working", minutes: 7, group: "g-signin", ramGb: 1.9, payload: { title: "Sign-in rework", model: "claude-opus-5-5" } },
  { id: "t-thor", name: "Thor", state: "waiting", minutes: 2, group: "g-signin", ramGb: 0.8, message: "Run the migration on the staging database?", payload: { title: "Sign-in endpoints", spawnedBy: "t-hulk", model: "claude-sonnet-5-5" } },
  { id: "t-wanda", name: "Wanda", agent: "codex", state: "done", minutes: 3, group: "g-signin", ramGb: 0.5, summary: "Docs check: 4 links fixed, 1 left.", payload: { title: "Docs check" } },
  { id: "t-rogue", name: "Rogue", agent: "gemini", state: "stopped", group: "g-signin", payload: { title: "Repo questions" } },
  { id: "t-storm", name: "Storm", state: "ready", minutes: 20, group: "g-signin", ramGb: 0.4, payload: { title: "Lint sweep", model: "claude-haiku-5-5" } },
  { id: "t-nehemia", name: "Nehemia", state: "error", group: "g-signin", message: "The end-to-end test runner could not start.", payload: { title: "End-to-end test", spawnedBy: "t-hulk" } },
  { id: "t-loki", name: "Loki", agent: "grok", state: "working", minutes: 12, group: "g-index", ramGb: 4.6, payload: { title: "Index the repo" } },
  { id: "t-sif", name: "Sif", state: "starting", group: "g-index", payload: { title: "Playbooks" } },
];
