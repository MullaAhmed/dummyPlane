import { laneOf, lanesOf, MAX_HANDOFFS, memberLane, sameLane, type LaneTask, type LaneTaskStatus, type LaneView } from "./lanes";
import { sameName, type HandOffRecord, type Member, type Mission, type PastTask, type QueuedTask, type SubTask } from "./mission";

/**
 * The mission's lanes as the mission panel draws them (docs/fleet.md, "The mission panel"): `lanesOf`, the engine's
 * selector, joined with what only the mission itself holds of each agent and task (its report, its time, its budget,
 * what it waits for). Pure, as the selector is.
 */

/** A task one of a lane's agents handed on: what it was, and the hand-off. */
export interface HandedOn {
  title: string;
  handoff: HandOffRecord;
}

export interface LaneRow {
  lane: LaneView;
  /** Its agents with a row of their own: at work, free, or waiting on a decision. */
  live: Member[];
  /** The agents that left it: closed by their merge, taken off their task, or whose task went to another. */
  gone: Member[];
  /** Nobody is at work in it: its next task is what it waits to start. */
  idle: boolean;
  /** Its tasks no agent has taken, in the queue's order. */
  queued: QueuedTask[];
  /** The ones of `queued` in view before anything is opened: handed over, and the next in line while nobody is at work. */
  shown: QueuedTask[];
  /** The tasks its agents went through before their current one. */
  past: { member: Member; task: PastTask }[];
  /** What its agents handed on, a live agent's own row aside (it says its own). */
  handedOn: HandedOn[];
}

/** A task the Manager must decide: handed on as many times as a task may be. */
export const atHandOffLimit = (handoffs: readonly HandOffRecord[] | undefined): boolean => (handoffs?.length ?? 0) >= MAX_HANDOFFS;

/** Off its lane for good: closed, or its task dropped or given to another. One that handed its own task on stays: it is free. */
const left = (member: Member) => member.handedTo !== undefined || member.cleanedUp === true || (member.abandoned === true && !member.handedOff);

const isSolo = (lane: LaneView) => lane.kind === "solo";
const ofLane = (lane: LaneView, name: string | undefined) => (isSolo(lane) ? name === undefined : sameLane(lane.name, name));

/** Whether the mission has no lane: nothing but one-off tasks, as every mission saved before lanes without a role. */
export const isLaneless = (lanes: readonly LaneView[]): boolean => lanes.every(isSolo);

export function laneRows(mission: Mission): LaneRow[] {
  const lanes = lanesOf(mission);
  const queue = mission.queue ?? [];
  const handed = handOffsOf(mission);
  /** Where a member stands: its lane, else the one its task is in now (a one-off given to a lane's agent). */
  const homeOf = (member: Member) => {
    const name = memberLane(mission, member);
    return lanes.find((lane) => ofLane(lane, name)) ?? lanes.find((lane) => lane.tasks.some((task) => task.title === member.task)) ?? lanes[lanes.length - 1];
  };
  const homes = new Map(mission.members.map((member) => [member, homeOf(member)]));
  return lanes.map((lane) => {
    const members = mission.members.filter((member) => homes.get(member) === lane);
    const live = members.filter((member) => !left(member));
    const queued = queue.filter((task) => ofLane(lane, laneOf(task)?.name));
    const idle = !lane.agents.some((agent) => agent.state === "working");
    return {
      lane,
      live,
      gone: members.filter(left),
      idle,
      queued,
      shown: queued.filter((task, i) => (i === 0 && idle) || (task.handoffs?.length ?? 0) > 0),
      past: members.flatMap((member) => (member.past ?? []).map((task) => ({ member, task }))),
      handedOn: isSolo(lane)
        ? []
        : handed.filter(
            ({ title, handoff }) =>
              !sameLane(handoff.to, lane.name) &&
              members.some((member) => sameName(member.name, handoff.from)) &&
              !live.some((member) => member.handedOff && member.task === title && sameName(member.name, handoff.from)),
          ),
    };
  });
}

/** Every hand-off of the mission's tasks with its task, oldest first: a task taken up again is in the plan and the queue. */
function handOffsOf(mission: Mission): HandedOn[] {
  const found = new Map<string, HandedOn>();
  for (const task of [...(mission.plan ?? []), ...(mission.queue ?? [])]) {
    for (const handoff of task.handoffs ?? []) found.set(`${task.title}\n${handoff.at}\n${handoff.from}`, { title: task.title, handoff });
  }
  return [...found.values()].sort((a, b) => a.handoff.at - b.handoff.at);
}

/** The lane of the agent called `name`, as a hand-off names who it came from; nothing for an agent of none. */
export function laneOfAgent(mission: Mission, name: string): string | undefined {
  const member = mission.members.find((m) => sameName(m.name, name));
  return member ? memberLane(mission, member) : undefined;
}

/** A lane's tasks in the order it goes through them: what is in, what is under way, what is to come. One handed on is another lane's. */
const ORDER: Record<Exclude<LaneTaskStatus, "handed">, number> = { merged: 0, reported: 1, failed: 2, blocked: 3, working: 4, waiting: 5 };
export function inOrder(tasks: readonly LaneTask[]): (LaneTask & { status: keyof typeof ORDER })[] {
  const kept = tasks.filter((task): task is LaneTask & { status: keyof typeof ORDER } => task.status !== "handed");
  return kept.sort((a, b) => ORDER[a.status] - ORDER[b.status]);
}

/** A lane of the plan, before the go-ahead: its tasks in the plan's order, whole. */
export interface PlannedLane {
  lane: LaneView;
  tasks: SubTask[];
}

export function plannedLanes(mission: Mission): PlannedLane[] {
  const plan = mission.plan ?? [];
  // The plan alone: what was already in the queue stands under its own heading.
  return lanesOf({ ...mission, queue: [], members: [] })
    .map((lane) => ({ lane, tasks: plan.filter((task) => ofLane(lane, laneOf(task)?.name)) }))
    .filter(({ tasks }) => tasks.length > 0);
}

/** What every one of `tasks` says the same, so it is said once for them all; undefined when they differ. */
export function common<T, V>(tasks: readonly T[], value: (task: T) => V): { value: V } | undefined {
  const [first, ...rest] = tasks.map(value);
  return tasks.length > 0 && rest.every((other) => other === first) ? { value: first } : undefined;
}
