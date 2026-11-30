import { activeMembers, seatTitles } from "./active";
import { sameName, type Mission, type PlanRole, type SubTask } from "./mission";

/**
 * A fleet type's roles cap how many of their agents work at once (docs/design/fleets.md, "Caps"), on top of Max active
 * agents: a task whose role is at its cap waits in the queue, and the go-ahead starts at most a role's cap. The cap is
 * the one the task was planned with (`PlanRole`), read without waiting for the fleet types. Generic tasks have no role:
 * nothing here holds them.
 */

/** A role's agents at work at once (`capHold`): its name, its cap, how many hold a seat of it and who, by name. */
export interface CapHold {
  role: string;
  cap: number;
  held: number;
  who: string;
}

/** The role of the mission's task `title`: of the plan once an agent holds it, else of the queue. */
function roleOfTask(mission: Mission, title: string): PlanRole | undefined {
  return mission.plan?.find((task) => task.title === title)?.role ?? mission.queue?.find((task) => task.title === title)?.role;
}

/** The seat a held title stands for: a reassign's new agent holds `reassign:<title>`. */
const REASSIGN = "reassign:";
const heldTitle = (title: string) => (title.startsWith(REASSIGN) ? title.slice(REASSIGN.length) : title);

/**
 * The agents of `role` at work now: the members at work on a task of that role (`activeMembers`, as Max active agents
 * counts them), by name, and how many new agents are on their way for one (a seat held).
 */
export function roleAtWork(fleetId: string, mission: Mission, role: string): { members: string[]; coming: number } {
  const of = (title: string) => {
    const planned = roleOfTask(mission, title);
    return planned !== undefined && sameName(planned.name, role);
  };
  return {
    members: activeMembers(mission)
      .filter((member) => of(member.task))
      .map((member) => member.name),
    coming: seatTitles(fleetId).filter((title) => of(heldTitle(title))).length,
  };
}

/** Who holds a role's seats, as a refusal names them: its members, the agents on their way last. */
const whoOf = ({ members, coming }: { members: string[]; coming: number }) =>
  [...members, ...(coming === 0 ? [] : [coming === 1 ? "a new agent on its way" : `${coming} new agents on their way`])].join(", ");

/**
 * What holds `task` back, if its role is at its cap: `extra` more agents of that role about to start (taken before it
 * in the same pass) count too. Null for a task with no role, or a role without a cap, or below it.
 */
export function capHold(fleetId: string, mission: Mission, task: Pick<SubTask, "role">, extra = 0): CapHold | null {
  const role = task.role;
  if (!role || role.maxAtOnce === undefined) return null;
  const atWork = roleAtWork(fleetId, mission, role.name);
  const held = atWork.members.length + atWork.coming + extra;
  return held >= role.maxAtOnce ? { role: role.name, cap: role.maxAtOnce, held, who: whoOf(atWork) } : null;
}

/** A role's key in a count: its name, whatever its case. */
const roleKey = (role: PlanRole) => role.name.trim().toLowerCase();

/**
 * `tasks` in their order, without those their role's cap holds: the ones kept before a task count against its role's
 * cap, as if they had started. What the queue may start now, before Max active agents takes its share.
 */
export function withinCaps<T extends Pick<SubTask, "role">>(fleetId: string, mission: Mission, tasks: readonly T[]): T[] {
  const taken = new Map<string, number>();
  return tasks.filter((task) => {
    const role = task.role;
    if (!role || role.maxAtOnce === undefined) return true;
    const extra = taken.get(roleKey(role)) ?? 0;
    if (capHold(fleetId, mission, task, extra)) return false;
    taken.set(roleKey(role), extra + 1);
    return true;
  });
}

/**
 * The sub-tasks the go-ahead starts: in the plan's order, those that wait for no other task, up to `max` (Max active
 * agents) and each role up to its cap. The others wait at the head of the queue, and start as seats and caps free up.
 */
export function startsAtGoAhead(plan: readonly SubTask[], max: number): SubTask[] {
  const taken = new Map<string, number>();
  const starting: SubTask[] = [];
  for (const task of plan) {
    if (starting.length >= max) break;
    if (task.waitsFor?.length) continue;
    const role = task.role;
    if (role && role.maxAtOnce !== undefined) {
      const count = taken.get(roleKey(role)) ?? 0;
      if (count >= role.maxAtOnce) continue;
      taken.set(roleKey(role), count + 1);
    }
    starting.push(task);
  }
  return starting;
}
