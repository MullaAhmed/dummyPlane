import { HALF_CHARACTER } from "@/lib/cut";
import { missionLiveChanged } from "./liveSignal";
import { oneLine, sameName, type Member, type Mission, type QueuedTask, type SharedGroup, type SubTask } from "./mission";

/**
 * Shared worktrees (docs/design/fleets.md, "The switches, as built", 7b). A fleet type's role with isolation "shared"
 * puts its agents of one phase in one worktree and branch: the first of its tasks to start makes them, the next ones
 * start there (`openGroupFor`). Those members are one group: the shared members on the same branch (`Member.shared`).
 * Its agents write and never commit; once none of them is at work and none of its tasks waits (`groupHeld`), dummyPlane
 * commits what the worktree holds and merges it like any branch (`./groupCommit`). A committed group takes no task:
 * the next task of its role and phase opens a new one. Here what the rest of the mission reads, from the mission alone.
 */

/** A shared role's group key: its role and its phase, "" on a type without phases (7a validates the phase). */
export interface GroupKey {
  role: string;
  phase: string;
}

/** The group key of a task, if its role shares a worktree. */
export const groupKeyOf = (task: Pick<SubTask, "role" | "phase">): GroupKey | undefined =>
  task.role?.shared ? { role: task.role.name, phase: task.phase ?? "" } : undefined;

/** Two keys name one group: role and phase alike, case and accents aside, as a plan reads them. */
export const sameKey = (a: GroupKey, b: GroupKey) => sameName(a.role, b.role) && sameName(a.phase, b.phase);

/** A group by its branch: its key, its members in the order they joined, and its worktree, named after its first member. */
export interface Group {
  branch: string;
  worktree: string;
  key: GroupKey;
  members: Member[];
  /** The agent git named its worktree and branch after: its first member's (or the one that member took them over from). */
  owner: string;
  record?: SharedGroup;
}

/** The task a member holds, as the plan keeps it (the queue's tasks join the plan when they start). */
const taskOf = (mission: Mission, member: Member) => mission.plan?.find((task) => task.title === member.task);

/** The mission's groups, in the order their first member joined. A shared member whose task left the plan is in none. */
export function groupsOf(mission: Mission): Group[] {
  const groups = new Map<string, Group>();
  for (const member of mission.members) {
    if (!member.shared) continue;
    const found = groups.get(member.branch);
    if (found) {
      found.members.push(member);
      continue;
    }
    const task = taskOf(mission, member);
    const key = task ? groupKeyOf(task) : undefined;
    if (!key) continue;
    const record = mission.groups?.find((group) => group.branch === member.branch);
    groups.set(member.branch, { branch: member.branch, worktree: member.worktree, key, members: [member], owner: member.worktreeOf ?? member.name, ...(record ? { record } : {}) });
  }
  return [...groups.values()];
}

/** The group of the shared member `member`, if it is one. */
export const groupOfMember = (mission: Mission, member: Pick<Member, "shared" | "branch">) => (member.shared ? groupsOf(mission).find((group) => group.branch === member.branch) : undefined);

/**
 * The worktrees whose group commit is under way (`./groupCommit`), by path: no task joins one meanwhile. Kept in
 * memory: a restart finds the commit recorded (`Mission.groups`), or not made, and makes it then.
 */
const committing = new Set<string>();

export const commitStarts = (worktree: string) => {
  committing.add(worktree);
  missionLiveChanged();
};
export const commitEnds = (worktree: string) => {
  committing.delete(worktree);
  missionLiveChanged();
};
export const commitUnderWay = (worktree: string) => committing.has(worktree);

/** A group no task joins any more: committed, or its commit under way. */
export const groupClosed = (group: Group) => group.record !== undefined || committing.has(group.worktree);

/**
 * The group a task of a shared role starts in (`launch.ts` newMember): the open one of its role and phase, its worktree
 * still there. None: its agent makes a worktree and branch, the first of a new group. A task of an "own" role, or of
 * Generic, never joins one.
 */
export function openGroupFor(mission: Mission, task: Pick<SubTask, "role" | "phase">): Group | undefined {
  const key = groupKeyOf(task);
  if (!key) return undefined;
  return groupsOf(mission).find((group) => sameKey(group.key, key) && !groupClosed(group) && !group.members.some((m) => m.cleanedUp));
}

/**
 * Whether a member's work counts as merged into the mission's branch: a shared member's only once its group was merged
 * (`SharedGroup.merged`), whatever its own record says; any other's once its own branch was (`Member.merged`). The one
 * reading of "merged" for what a merge decides: `waitsFor` (`./waits` taskIn), the stall watch, a phase settled (7a).
 */
export function countsMerged(mission: Mission, member: Member): boolean {
  if (member.shared) return mission.groups?.some((group) => group.branch === member.branch && group.merged === true) === true;
  return member.merged === true;
}

/** A shared member whose group dummyPlane has not committed yet: its work merges with the group's, never alone, and no `merge` is due for it. */
export const awaitsGroup = (mission: Mission, member: Member) => member.shared === true && !mission.groups?.some((group) => group.branch === member.branch);

/** On its task: no report, not handed over, not left to a new agent. A stopped one too: its relaunch or reassign goes on in the worktree. */
const onTask = (member: Member) => !member.report && !member.handedTo && !member.abandoned;

/**
 * Blocked or failed, and nobody decided yet: its runner may answer it and it goes on in the worktree, so its group waits
 * as an own agent's branch does, which merges by itself only on "done". A `merge` naming it (recorded done), a
 * `reassign` (handed over) or a `next_task` (left) decides.
 */
const undecided = (member: Member) => (member.report?.status === "bloque" || member.report?.status === "echec") && !member.handedTo && !member.abandoned;

/** A shared member one of whose group is on its task, or blocked and undecided: their group commits once that one is through, no `merge` due before. */
export const teammateAtWork = (mission: Mission, member: Member) => groupOfMember(mission, member)?.members.some((m) => onTask(m) || undecided(m)) === true;

/** The seat a held title stands for: a reassign's new agent holds `reassign:<title>` (`./active`). */
const REASSIGN = "reassign:";
const heldTitle = (title: string) => (title.startsWith(REASSIGN) ? title.slice(REASSIGN.length) : title);

/** Whether a queued task waits, directly or through other queued tasks, for one of `titles`. */
function waitsOnAny(queue: readonly QueuedTask[], task: QueuedTask, titles: readonly string[]): boolean {
  const seen: string[] = [];
  const next = [...(task.waitsFor ?? [])];
  while (next.length > 0) {
    const title = next.pop() as string;
    if (titles.some((other) => sameName(other, title))) return true;
    if (seen.some((other) => sameName(other, title))) continue;
    seen.push(title);
    next.push(...(queue.find((queued) => sameName(queued.title, title))?.waitsFor ?? []));
  }
  return false;
}

/**
 * What keeps a group from its commit, by name: its members on their task, those blocked or failed that nobody decided
 * on yet, and the tasks of its role and phase still to start in it.
 */
export interface GroupHold {
  atWork: string[];
  undecided: string[];
  coming: string[];
}

/**
 * What keeps the group from being committed now, or null when nothing does: one of its members on its task (`onTask`),
 * one blocked or failed that nobody decided on (`undecided`), a new agent on its way for a task of its role and phase (`seats`, `./active` seatTitles), or a task of them waiting in
 * the queue that could start in it. Not a queued task that waits for one of the group's own tasks: those are merged only
 * by this commit, so it would never come; nor any while no new work starts (`queueOpen` false: a night winding down).
 */
export function groupHeld(mission: Mission, group: Group, seats: readonly string[], queueOpen: boolean): GroupHold | null {
  const atWork = group.members.filter(onTask).map((member) => member.name);
  const stopped = group.members.filter(undecided).map((member) => member.name);
  const ofKey = (task: Pick<SubTask, "role" | "phase"> | undefined) => {
    const key = task ? groupKeyOf(task) : undefined;
    return key !== undefined && sameKey(key, group.key);
  };
  const taskTitled = (title: string) => mission.queue?.find((task) => task.title === title) ?? mission.plan?.find((task) => task.title === title);
  const onTheirWay = seats.map(heldTitle).filter((title) => ofKey(taskTitled(title)));
  const own = group.members.map((member) => member.task);
  const queue = mission.queue ?? [];
  const waiting = queueOpen ? queue.filter((task) => ofKey(task) && !onTheirWay.includes(task.title) && !waitsOnAny(queue, task, own)).map((task) => task.title) : [];
  const coming = [...onTheirWay, ...waiting];
  return atWork.length > 0 || stopped.length > 0 || coming.length > 0 ? { atWork, undecided: stopped, coming } : null;
}

/** A group's name in a line or a commit: its role, and its phase in brackets. */
export const groupName = (key: GroupKey) => `${key.role}${key.phase ? ` (${key.phase})` : ""}`;

/**
 * The message of a group's commit on its branch, and of its squash into the mission's: the group and its agents first,
 * then each agent's task with what it reported and left to check by hand. Never a branch's name, never a trailer. Half a
 * character is dropped: the message goes to git through Rust (`squashMessage`).
 */
export function groupMessage(group: Pick<Group, "key" | "members">): string {
  const names = group.members.map((member) => member.name).join(", ");
  const tasks = group.members.map((member) => {
    const summary = member.report?.summary.trim();
    const check = member.report?.check?.trim();
    return [`${member.name}: ${oneLine(member.task)}`, ...(summary ? [summary] : []), ...(check ? [`To check by hand: ${check}`] : [])].join("\n");
  });
  return [`${oneLine(groupName(group.key))}: shared worktree of ${names}`, ...tasks].join("\n\n").replace(HALF_CHARACTER, "");
}

/** A file a group's commit took in lies under the mission's reports folder (both as from the repo's root). */
export function underFolder(file: string, folder: string): boolean {
  const plain = (path: string) => path.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  const root = plain(folder);
  return root === "" || plain(file) === root || plain(file).startsWith(`${root}/`);
}

/**
 * The shared worktrees the mission's clean-up keeps as they are (`launch.ts` cleanMissionNow, as it keeps a terminal's
 * folder left open): each group dummyPlane did not commit, its agents' work uncommitted there. `why` names its agents.
 */
export function uncommittedGroups(mission: Mission, why: (names: string) => string): { path: string; why: string }[] {
  return groupsOf(mission)
    .filter((group) => !group.record)
    .map((group) => ({ path: group.worktree, why: why(group.members.map((member) => member.name).join(", ")) }));
}
