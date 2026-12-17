import { activeMembers, seatTitles } from "./active";
import { laneOf, laneOfTitle, memberLane, sameLane, type LaneKind } from "./lanes";
import { NEW_AGENT, sameName, type Mission, type SubTask } from "./mission";

/**
 * A lane's width caps how many of its agents work at once (docs/design/fleets.md, "Caps" and "Role lanes and
 * hand-off"), on top of Max active agents: a task whose lane is at its width waits in the queue, and the go-ahead starts
 * at most a lane's width. A role's lane is capped by the role's cap, as planned (`PlanRole`), read without waiting for
 * the fleet types; a lane the Fleet named, or a linked agent's, by one; a solo task by nothing here.
 */

/** A lane's agents at work at once (`capHold`): its name and kind, its width, how many hold a seat of it and who, by name. */
export interface CapHold {
  /** The lane's name: a role's name on a typed fleet. */
  role: string;
  kind: LaneKind;
  cap: number;
  held: number;
  who: string;
}

/** The seat a held title stands for: a reassign's new agent holds `reassign:<title>`. */
const REASSIGN = "reassign:";
const heldTitle = (title: string) => (title.startsWith(REASSIGN) ? title.slice(REASSIGN.length) : title);

/**
 * The agents of the lane `lane` at work now: the members at work on a task of it (`activeMembers`, as Max active agents
 * counts them), by name, and how many agents are on their way to one (a seat held: a new agent, or a lane agent given
 * its next task).
 */
export function laneAtWork(fleetId: string, mission: Mission, lane: string): { members: string[]; coming: number } {
  const of = (title: string) => sameLane(laneOfTitle(mission, title)?.name, lane);
  return {
    members: activeMembers(mission)
      .filter((member) => sameLane(laneOfTitle(mission, member.task)?.name ?? memberLane(mission, member), lane))
      .map((member) => member.name),
    coming: seatTitles(fleetId).filter((title) => of(heldTitle(title))).length,
  };
}

/** The agents of `role` at work now, as the mission panel counts them against the role's cap: its lane's. */
export const roleAtWork = laneAtWork;

/** Who holds a lane's seats, as a refusal names them: its members, the agents on their way last. */
const whoOf = ({ members, coming }: { members: string[]; coming: number }) =>
  [...members, ...(coming === 0 ? [] : [coming === 1 ? "a new agent on its way" : `${coming} new agents on their way`])].join(", ");

/**
 * What holds `task` back, if its lane is at its width: `extra` more agents of that lane about to start (taken before it
 * in the same pass) count too. Null for a solo task, a role without a cap, or below it.
 */
export function capHold(fleetId: string, mission: Mission, task: Pick<SubTask, "role" | "lane">, extra = 0): CapHold | null {
  const lane = laneOf(task);
  if (!lane || lane.width === undefined) return null;
  const atWork = laneAtWork(fleetId, mission, lane.name);
  const held = atWork.members.length + atWork.coming + extra;
  return held >= lane.width ? { role: lane.name, kind: lane.kind, cap: lane.width, held, who: whoOf(atWork) } : null;
}

/** A lane's key in a count: its name, whatever its case. */
const laneKey = (name: string) => name.trim().toLowerCase();

/**
 * `tasks` in their order, without those their lane's width holds: the ones kept before a task count against its lane,
 * as if they had started. What the queue may start now, before Max active agents takes its share.
 */
export function withinCaps<T extends Pick<SubTask, "role" | "lane">>(fleetId: string, mission: Mission, tasks: readonly T[]): T[] {
  const taken = new Map<string, number>();
  return tasks.filter((task) => {
    const lane = laneOf(task);
    if (!lane || lane.width === undefined) return true;
    const extra = taken.get(laneKey(lane.name)) ?? 0;
    if (capHold(fleetId, mission, task, extra)) return false;
    taken.set(laneKey(lane.name), extra + 1);
    return true;
  });
}

/**
 * The sub-tasks the go-ahead starts: in the plan's order, those that wait for no other task, up to `max` (Max active
 * agents) and each lane up to its width. The others wait at the head of the queue, and start as seats and lanes free up.
 */
export function startsAtGoAhead(plan: readonly SubTask[], max: number): SubTask[] {
  const taken = new Map<string, number>();
  const starting: SubTask[] = [];
  // A linked agent's sub-task starts at the go-ahead whatever its place (it never waits in the queue): its lane is taken first.
  const linked = (task: SubTask) => !sameName(task.agent, NEW_AGENT);
  for (const task of plan.filter(linked)) {
    const lane = laneOf(task);
    if (lane) taken.set(laneKey(lane.name), (taken.get(laneKey(lane.name)) ?? 0) + 1);
  }
  for (const task of plan) {
    if (starting.length >= max) break;
    if (linked(task)) {
      starting.push(task);
      continue;
    }
    if (task.waitsFor?.length) continue;
    const lane = laneOf(task);
    if (lane && lane.width !== undefined) {
      const count = taken.get(laneKey(lane.name)) ?? 0;
      if (count >= lane.width) continue;
      taken.set(laneKey(lane.name), count + 1);
    }
    starting.push(task);
  }
  return starting;
}
