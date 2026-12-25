import { agentStateOf, isAgentNode, isLive, withMission } from "@/agents/agentState";
import { AGENTS } from "@/agents/catalog";
import { stateWords } from "@/agents/messages";
import { workLine } from "@/agents/workLine";
import type { AgentId } from "@/ipc/pty";
import type { NotificationEntry } from "@/notifications/store";
import { pillActivity, pillOf, type PillTone } from "@/nodes/terminal/pill";
import { isAsleep, readFleetPayload } from "@/nodes/types";
import type { AgentActivity } from "@/store/agentActivity";
import { sessionOf, type NodeRecord } from "@/store/nodes";
import type { Project } from "@/ipc/db";
import type { TerminalStatus } from "@/store/terminalStatus";

/*
 * What Home says of every project's agents, read once: the status line, the project cards, the figures and the lists
 * all come from here, so no two of them can disagree.
 */

export interface HomeInput {
  projects: readonly Project[];
  nodes: Readonly<Record<string, NodeRecord>>;
  /** A node taken off its canvas, kept for an undo only (`nodesStore.isClosed`). */
  isClosed: (id: string) => boolean;
  statuses: Readonly<Record<string, TerminalStatus | undefined>>;
  /** As the person reads them (`useActivities`): a wait the Decider has is work with the Decider. */
  activities: Readonly<Record<string, AgentActivity | undefined>>;
  /** The project of each workspace read this run (`workspaceProjectsStore`). */
  projectOf: Readonly<Record<string, string>>;
}

export interface HomeAgent {
  id: string;
  name: string;
  /** What it works on, in a line; "" when nothing says it yet. */
  task: string;
  cli: AgentId;
  workspaceId: string;
  /** Null until Rust says which. */
  projectId: string | null;
  projectName: string | null;
  /** The state's word, ink and mark, as its header's pill would say them. */
  label: string;
  tone: PillTone;
  /** Since when it has been so, while its process runs. */
  since: number | undefined;
  /** It runs, its agent in it, and rests on no report: what every count calls a live agent. */
  live: boolean;
  /** It waits for the person, or it failed. */
  needsYou: boolean;
}

export interface Tally {
  waiting: number;
  working: number;
  ready: number;
}

/** Live agents the app knows of by their count alone: their project's canvases are not read yet. */
export interface Unread {
  projectId: string;
  projectName: string;
  count: number;
  /** Those of them that wait for the person: never lost among the others. */
  waiting: number;
}

export interface HomeView {
  /** Those that wait, the longest wait first, then those that failed; one with no time last. */
  needsYou: HomeAgent[];
  /** The live agents read, the one to look at first: waiting, then working, then the rest, the longest first. */
  live: HomeAgent[];
  unread: Unread[];
  /** What each project's live agents do, by project id; a project with none has no entry. */
  tallies: Readonly<Record<string, Tally>>;
  /** The live agents of every project, read or not. */
  total: Tally;
  liveCount: number;
}

/** One agent as Home reads it; null for what is no agent, or whose process this run knows nothing of. */
function readAgent(id: string, record: NodeRecord, input: HomeInput, projectId: string | null): HomeAgent | null {
  const status = input.statuses[id];
  if (!isAgentNode(record) || !status) return null;
  const activity = input.activities[id];
  const session = sessionOf(record);
  const report = session?.lastReport?.status;
  const state = withMission(record, agentStateOf(status, activity, report));
  const asleep = record.kind === "terminal" && isAsleep(record.payload);
  const pill = pillOf(status, pillActivity(status, activity), false, report, asleep);
  // A Fleet at rest whose mission works is at work, as its own pill says.
  const onMission = state === "working" && pill.tone !== "working" && pill.tone !== "workingIndigo";
  const fleet = record.kind === "fleet";
  const cli = session?.agent ?? "claude";
  const tone: PillTone = onMission ? "working" : pill.tone;
  return {
    id,
    name: (fleet ? readFleetPayload(record.payload).name : session?.name) || AGENTS[cli].label,
    task: record.kind === "terminal" ? workLine(record.payload) : (readFleetPayload(record.payload).mission?.name ?? ""),
    cli,
    workspaceId: record.workspaceId,
    projectId,
    projectName: input.projects.find((p) => p.id === projectId)?.name ?? null,
    label: onMission ? stateWords.working : pill.label,
    tone,
    since: status.state === "running" ? activity?.since : undefined,
    live: isLive(state),
    needsYou: tone === "waiting" || tone === "failed",
  };
}

const rank = (agent: HomeAgent) => (agent.tone === "waiting" ? 0 : agent.tone === "working" || agent.tone === "workingIndigo" ? 1 : 2);
const longestFirst = (a: HomeAgent, b: HomeAgent) => (a.since ?? Infinity) - (b.since ?? Infinity) || a.name.localeCompare(b.name);

const count = (tally: Tally, kind: "waiting" | "working" | "ready", by = 1) => {
  tally[kind] += by;
};

export function readHome(input: HomeInput): HomeView {
  // A workspace read before the map was installed: the project that counts the agent says it.
  const counted = new Map(input.projects.flatMap((p) => (p.liveAgentIds ?? []).map((id) => [id, p.id] as const)));
  const agents: HomeAgent[] = [];
  for (const [id, record] of Object.entries(input.nodes)) {
    if (input.isClosed(id)) continue;
    const agent = readAgent(id, record, input, input.projectOf[record.workspaceId] ?? counted.get(id) ?? null);
    if (agent) agents.push(agent);
  }

  const tallies: Record<string, Tally> = {};
  const total: Tally = { waiting: 0, working: 0, ready: 0 };
  const add = (projectId: string | null, kind: keyof Tally, by = 1) => {
    count(total, kind, by);
    if (projectId !== null) count((tallies[projectId] ??= { waiting: 0, working: 0, ready: 0 }), kind, by);
  };

  const live = agents.filter((a) => a.live).sort((a, b) => rank(a) - rank(b) || longestFirst(a, b));
  for (const agent of live) add(agent.projectId, (["waiting", "working", "ready"] as const)[rank(agent)]);

  const unread: Unread[] = [];
  for (const project of input.projects) {
    let missing = 0;
    let waiting = 0;
    if (project.liveAgentIds) {
      // By id, never a count taken from a count: the backend's was read when Home opened, the stores move on.
      for (const id of project.liveAgentIds) {
        if (input.nodes[id] && input.statuses[id]) continue;
        const activity = input.activities[id]?.activity;
        add(project.id, activity === "waiting" ? "waiting" : activity === "working" ? "working" : "ready");
        if (activity === "waiting") waiting += 1;
        missing += 1;
      }
    } else {
      // A backend that sends no ids: all there is to say is how many are not listed.
      const read = live.filter((a) => a.projectId === project.id).length;
      missing = Math.max(0, project.liveAgents - read);
      if (missing > 0) add(project.id, "ready", missing);
    }
    if (missing > 0) unread.push({ projectId: project.id, projectName: project.name, count: missing, waiting });
  }

  return {
    needsYou: agents.filter((a) => a.needsYou).sort((a, b) => Number(a.tone === "failed") - Number(b.tone === "failed") || longestFirst(a, b)),
    live,
    unread,
    tallies,
    total,
    liveCount: total.waiting + total.working + total.ready,
  };
}

/** A finish of today, as the bell's history keeps it. */
export interface Finish {
  entry: NotificationEntry;
  name: string;
  projectName: string | null;
}

const midnight = (now: number) => new Date(now).setHours(0, 0, 0, 0);

/** The agents that reported done since local midnight, the latest first: the history keeps one row per agent. */
export function finishedToday(entries: readonly NotificationEntry[], nodes: Readonly<Record<string, NodeRecord>>, projects: readonly Project[], now: number): Finish[] {
  const since = midnight(now);
  return entries
    .filter((e) => e.type === "finished" && e.kind === "success" && e.at >= since)
    .sort((a, b) => b.at - a.at)
    .map((entry) => {
      const record = entry.plane.nodeId ? nodes[entry.plane.nodeId] : undefined;
      const named = record?.kind === "terminal" || record?.kind === "fleet" ? record.payload.name : "";
      return {
        entry,
        // A node not in memory goes by the title it was told with, "Wanda · Done", less its state.
        name: named || entry.title.split(" · ")[0],
        projectName: projects.find((p) => p.id === entry.plane.projectId)?.name ?? entry.plane.projectName,
      };
    });
}
