import { conflictPending, sameName, type HandOffRecord, type Member, type Mission, type QueuedTask, type SubTask } from "./mission";
import type { Level } from "./router";
import { countsMerged, groupClosed, groupOfMember, openGroupFor } from "./sharedGroups";

/**
 * Role lanes (docs/design/fleets.md, "Role lanes and hand-off"). A lane is a named line of a mission's tasks served by
 * its own agents, one task after another: a typed fleet's role, or a Generic fleet's `lane` (a linked agent's task is
 * given its name as its lane when planned, `proposedPlan`). A task with neither is solo: a fresh agent, closed after its
 * merge, as before lanes. Here what reads the mission alone; the queue (`./queue`) gives the lanes their tasks.
 */

/** What a lane is: a role of the roster, or a lane named in the plan (the Fleet's, or a linked agent's name). */
export type LaneKind = "role" | "named";

/** A task's lane: its name as planned, its kind, and how many of its agents work at once (none: Max active agents). */
export interface LaneRef {
  name: string;
  kind: LaneKind;
  width?: number;
}

/** How many hand-offs a task takes: one more is ping-pong, which the Manager decides. */
export const MAX_HANDOFFS = 3;

/**
 * The lane of a task, or undefined for a solo task. Never read from a plan entry's `agent`: once the mission runs, a
 * task the queue started names its new agent there, and that is no lane.
 */
export function laneOf(task: Pick<QueuedTask, "role" | "lane">): LaneRef | undefined {
  if (task.role) return { name: task.role.name, kind: "role", ...(task.role.maxAtOnce !== undefined ? { width: task.role.maxAtOnce } : {}) };
  if (task.lane) return { name: task.lane, kind: "named", width: 1 };
  return undefined;
}

/** Two lane names are one lane: case and accents aside, as a plan reads names. */
export const sameLane = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined && sameName(a, b);

/** The plan's entry for `title`, the latest when the task was taken up again (`requeue_task`, a hand-off). */
export function plannedTask(mission: Mission, title: string): SubTask | undefined {
  const plan = mission.plan ?? [];
  for (let i = plan.length - 1; i >= 0; i--) if (plan[i].title === title) return plan[i];
  return undefined;
}

/** The lane a member serves: the one it was given (`Member.lane`), else its task's. */
export function memberLane(mission: Mission, member: Member): string | undefined {
  if (member.lane) return member.lane;
  const planned = plannedTask(mission, member.task);
  return planned ? laneOf(planned)?.name : undefined;
}

/** The lane of the mission's task `title`: of its plan entry once an agent holds it, else of the queue. */
export function laneOfTitle(mission: Mission, title: string): LaneRef | undefined {
  const planned = plannedTask(mission, title);
  if (planned) return laneOf(planned);
  const queued = mission.queue?.find((task) => task.title === title);
  return queued ? laneOf(queued) : undefined;
}

/**
 * Whether a member is free for its lane's next task, from the mission alone: a lane agent whose task is done and merged
 * (a shared one's while its group is open), or that handed its own task on and took none since; not fixing a conflict,
 * handed over, nor cleaned up. Its terminal, its merge and its cleanup are the queue's to read.
 */
export function laneReady(mission: Mission, member: Member): boolean {
  if (!member.lane || member.handedTo || member.cleanedUp || member.brief !== undefined) return false;
  if (member.handedOff) return member.abandoned === true && !member.report;
  if (member.abandoned || member.report?.status !== "termine" || conflictPending(member)) return false;
  if (member.shared) {
    const group = groupOfMember(mission, member);
    return group !== undefined && !groupClosed(group);
  }
  return member.merged === true;
}

/** The router's levels, lowest first. */
const RANK: readonly Level[] = ["faible", "moyen", "eleve", "extreme"];
const levelRank = (level: Level) => RANK.indexOf(level);

/**
 * Whether the free lane agent `member` takes `task`: of its lane, of its kit (`presetId`, the preset its terminal runs)
 * and, where levels pick the model (`routed`), of a level not above the one it was started on, since it keeps its model.
 * A shared one only within its open group (same role and phase): another group is another worktree.
 */
export function takesTask(mission: Mission, member: Member, task: QueuedTask, presetId: string | undefined, routed: boolean): boolean {
  if (!laneReady(mission, member) || !sameLane(member.lane, laneOf(task)?.name)) return false;
  // A linked agent runs the user's own setup: only a task that names a preset is another kit.
  if (!(member.linked && !task.preset) && (task.preset?.id ?? undefined) !== (presetId || undefined)) return false;
  if (routed && !member.keptModel && task.level && member.level && levelRank(task.level) > levelRank(member.level)) return false;
  if (member.shared || task.role?.shared) {
    const group = openGroupFor(mission, task);
    return member.shared === true && group !== undefined && group.branch === member.branch;
  }
  return true;
}

/** A lane's agents as `lanesOf` gives them. "reported": done, its branch not merged yet. */
export type LaneAgentState = "working" | "reported" | "free" | "blocked" | "failed" | "handedOff" | "closed";
/** A lane's tasks as `lanesOf` gives them: "handed", one its agent handed on, still with that agent. */
export type LaneTaskStatus = "waiting" | "working" | "reported" | "merged" | "blocked" | "failed" | "handed";

export interface LaneAgent {
  name: string;
  nodeId: string;
  state: LaneAgentState;
  task?: string;
}

export interface LaneTask {
  title: string;
  status: LaneTaskStatus;
  agent?: string;
  card?: string;
  handoffs: HandOffRecord[];
}

/** A lane of the mission, for the UI: its agents, its tasks by status, the hand-offs into it and out of it. */
export interface LaneView {
  /** The role or lane name; "" for the solo tasks, all in one view, last. */
  name: string;
  kind: LaneKind | "solo";
  width?: number;
  agents: LaneAgent[];
  tasks: LaneTask[];
  counts: Record<LaneTaskStatus, number>;
  /** The hand-offs into this lane, and out of it by its agents, oldest first. */
  handoffs: HandOffRecord[];
}

const STATUSES: readonly LaneTaskStatus[] = ["waiting", "working", "reported", "merged", "blocked", "failed", "handed"];

function agentState(mission: Mission, member: Member): LaneAgentState {
  if (member.cleanedUp) return "closed";
  if (member.handedOff && member.abandoned && !member.report) return "handedOff";
  if (member.report?.status === "bloque") return "blocked";
  if (member.report?.status === "echec") return "failed";
  if (member.abandoned) return "closed";
  if (!member.report) return "working";
  return member.merged || countsMerged(mission, member) ? "free" : "reported";
}

function taskStatus(mission: Mission, member: Member): LaneTaskStatus | null {
  if (member.handedOff && member.abandoned && !member.report) return "handed";
  // Left by next_task, requeue_task or drop_task: the task is elsewhere now, or nobody's.
  if (member.abandoned) return null;
  if (!member.report) return "working";
  if (member.report.status === "bloque") return "blocked";
  if (member.report.status === "echec") return "failed";
  return member.merged || countsMerged(mission, member) ? "merged" : "reported";
}

/**
 * The mission's lanes, for the Fleet node, the mission panel and the board (docs/design/fleets.md, "The selector"): in
 * the order of their first task in the plan, then the queue; the solo tasks last, in one view named "". Pure: it reads
 * the mission alone, so a done task whose merge is under way reads "reported".
 */
export function lanesOf(mission: Mission): LaneView[] {
  const views: LaneView[] = [];
  const solo: LaneView = { name: "", kind: "solo", agents: [], tasks: [], counts: emptyCounts(), handoffs: [] };
  const viewOf = (name: string | undefined, ref?: LaneRef): LaneView => {
    if (name === undefined) return solo;
    const found = views.find((view) => sameLane(view.name, name));
    if (found) return found;
    const view: LaneView = { name, kind: ref?.kind ?? "named", ...(ref?.width !== undefined ? { width: ref.width } : {}), agents: [], tasks: [], counts: emptyCounts(), handoffs: [] };
    views.push(view);
    return view;
  };
  const queue = mission.queue ?? [];
  const plan = mission.plan ?? [];
  // The lanes in the order their first task was planned, then queued.
  for (const task of [...plan, ...queue]) {
    const ref = laneOf(task);
    if (ref) viewOf(ref.name, ref);
  }
  const listed = new Set<string>();
  const add = (view: LaneView, entry: LaneTask) => {
    view.tasks.push(entry);
    view.counts[entry.status]++;
  };
  for (const member of mission.members) {
    if (member.handedTo) continue;
    const planned = plannedTask(mission, member.task);
    const name = memberLane(mission, member);
    const view = viewOf(name, planned ? laneOf(planned) : undefined);
    view.agents.push({ name: member.name, nodeId: member.nodeId, state: agentState(mission, member), ...(member.task ? { task: member.task } : {}) });
    for (const past of member.past ?? []) {
      const pastPlanned = plannedTask(mission, past.task);
      add(view, {
        title: past.task,
        status: past.status === "bloque" ? "blocked" : past.status === "echec" ? "failed" : past.merged || (member.shared && countsMerged(mission, member)) ? "merged" : "reported",
        agent: member.name,
        ...(pastPlanned?.card ? { card: pastPlanned.card } : {}),
        handoffs: pastPlanned?.handoffs ?? [],
      });
    }
    const status = taskStatus(mission, member);
    if (status && member.task) {
      // A task handed on and waiting in the queue is also listed there, in its new lane: here it reads "handed".
      if (status !== "handed") listed.add(member.task);
      add(view, { title: member.task, status, agent: member.name, ...(planned?.card ? { card: planned.card } : {}), handoffs: planned?.handoffs ?? [] });
    }
  }
  for (const task of queue) {
    const ref = laneOf(task);
    listed.add(task.title);
    add(viewOf(ref?.name, ref), { title: task.title, status: "waiting", ...(task.card ? { card: task.card } : {}), handoffs: task.handoffs ?? [] });
  }
  // Before the go-ahead, the plan's tasks wait; once it runs, a task of the plan nobody holds was let go of.
  if (mission.state === "redaction" || mission.state === "plan" || mission.state === "lancement") {
    for (const task of plan) {
      if (listed.has(task.title)) continue;
      const ref = laneOf(task);
      add(viewOf(ref?.name, ref), { title: task.title, status: "waiting", ...(task.card ? { card: task.card } : {}), handoffs: task.handoffs ?? [] });
    }
  }
  // Each hand-off once, in the lane it went to and in the lanes of the agents that handed it.
  const seen = new Set<string>();
  for (const task of [...plan, ...queue]) {
    for (const handoff of task.handoffs ?? []) {
      const key = `${task.title}\u0000${handoff.at}\u0000${handoff.from}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const into = views.find((view) => sameLane(view.name, handoff.to));
      into?.handoffs.push(handoff);
      const fromMember = mission.members.find((m) => sameName(m.name, handoff.from));
      const fromLane = fromMember ? memberLane(mission, fromMember) : undefined;
      const outOf = fromLane ? views.find((view) => sameLane(view.name, fromLane)) : undefined;
      if (outOf && outOf !== into) outOf.handoffs.push(handoff);
    }
  }
  for (const view of views) view.handoffs.sort((a, b) => a.at - b.at);
  return solo.tasks.length > 0 || solo.agents.length > 0 ? [...views, solo] : views;
}

function emptyCounts(): Record<LaneTaskStatus, number> {
  return Object.fromEntries(STATUSES.map((status) => [status, 0])) as Record<LaneTaskStatus, number>;
}

/** The lanes a hand-off may name: the mission's, then the roster's roles not planned yet (`roles`), each once. */
export function laneNames(mission: Mission, roles: readonly string[] = []): string[] {
  const names: string[] = [];
  const add = (name: string | undefined) => {
    if (name && !names.some((other) => sameName(other, name))) names.push(name);
  };
  for (const task of [...(mission.plan ?? []), ...(mission.queue ?? [])]) add(laneOf(task)?.name);
  for (const member of mission.members) add(member.lane);
  for (const role of roles) add(role);
  return names;
}

/** The chain of a task's hand-offs, as the Manager reads it: "Thor → api, Loki → ui". */
export const handOffChain = (handoffs: readonly HandOffRecord[]) => handoffs.map((h) => `${h.from} → ${h.to}`).join(", ");
