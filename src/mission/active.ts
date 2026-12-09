import { isClosedNode } from "@/agents/closedNode";
import { isRestarting, isRunning } from "@/store/terminalStatus";
import { missionLiveChanged } from "./liveSignal";
import type { Member, Mission } from "./mission";

/**
 * Who counts against Max agents: the agents at work at once, not the team
 *. Shared by the queue and `reassign`, which
 * `./queue` imports: it lives apart so neither imports the other.
 */

/** Members being moved on, each one once: two reports must not give two tasks. */
export const moving = new Set<string>();

/** By fleet, the tasks a new agent is being started for: each one once, each one a seat already. */
const seats = new Map<string, Set<string>>();

export function holdSeat(fleetId: string, title: string) {
  const held = seats.get(fleetId) ?? new Set<string>();
  held.add(title);
  seats.set(fleetId, held);
  missionLiveChanged();
}

export function freeSeat(fleetId: string, title: string) {
  const held = seats.get(fleetId);
  held?.delete(title);
  if (held?.size === 0) seats.delete(fleetId);
  missionLiveChanged();
}

export const seatHeld = (fleetId: string, title: string) => seats.get(fleetId)?.has(title) === true;
export const seatsHeld = (fleetId: string) => seats.get(fleetId)?.size ?? 0;
/** The seats held for new agents on their way, by the title each holds them under (`reassign:<title>` for a reassign's). */
export const seatTitles = (fleetId: string): string[] => [...(seats.get(fleetId) ?? [])];

/**
 * Members whose seat reassign "new" holds for the agent it creates in their place: the held seat counts for both, once.
 * Not counted while that agent is created, even if their terminal stops meanwhile.
 */
export const handingOver = new Set<string>();

/**
 * On a task: not handed over nor abandoned, and no report, or moving on to the next one. An agent the Manager stopped
 * (`requeue_task`, `drop_task`) holds no seat from then on, while its process is still ending.
 */
const onTask = (m: Member) => !m.handedTo && !m.abandoned && !handingOver.has(m.nodeId) && (!m.report || moving.has(m.nodeId));

/**
 * The members at work: not handed over, on a task (no report, or moving on to
 * the next one) and running. A member whose task is not typed yet counts too:
 * its terminal is still starting, or relaunching for a new conversation. One
 * that never starts keeps its seat until its task is reassigned. One whose
 * terminal is being started again counts while it is, whoever asked for it
 * (`relaunch`, its menu, its resume card): its old process's exit frees no seat.
 */
export function activeMembers(mission: Mission): Member[] {
  // A closed terminal never starts nor runs again on its own: one closed before its task was typed would keep its seat for good.
  return mission.members.filter((m) => onTask(m) && !isClosedNode(m.nodeId) && (m.sentAt === undefined || isRunning(m.nodeId) || isRestarting(m.nodeId)));
}

/** Whether a member holds a seat now: it counts against Max agents. */
export const hasSeat = (mission: Mission, nodeId: string) => activeMembers(mission).some((m) => m.nodeId === nodeId);

/**
 * Whether starting a member's terminal again takes one more seat: on its task, it holds none now (stopped after
 * its sub-task was typed, so the queue may have filled its place), and one once it runs.
 */
export function relaunchTakesSeat(mission: Mission, member: Member): boolean {
  return onTask(member) && !hasSeat(mission, member.nodeId);
}

/** The seats taken: the members at work, and the new agents on their way. */
export const activeCount = (fleetId: string, mission: Mission) => activeMembers(mission).length + seatsHeld(fleetId);

/**
 * The seats of a mission as a refusal for want of one tells them (`Seats` in `@/mcp/messages`): the taken ones
 * against Max agents, and who holds them, by name, the agents on their way last.
 */
export function seatsOf(fleetId: string, mission: Mission): { held: number; max: number; who: string } {
  const names = activeMembers(mission).map((m) => m.name);
  const coming = seatsHeld(fleetId);
  if (coming > 0) names.push(coming === 1 ? "a new agent on its way" : `${coming} new agents on their way`);
  return { held: activeCount(fleetId, mission), max: mission.maxAgents, who: names.join(", ") };
}

/** The agents being created, by fleet: one at a time, each named and placed once the previous one exists. */
const creating = new Map<string, Promise<unknown>>();

export function oneAtATime<T>(fleetId: string, create: () => Promise<T>): Promise<T> {
  const turn = (creating.get(fleetId) ?? Promise.resolve()).then(create, create);
  creating.set(fleetId, turn.catch(() => undefined));
  return turn;
}
