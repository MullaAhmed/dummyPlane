import { messages } from "@/i18n";
import { missionCommitShared, missionMerge } from "@/ipc/mission";
import { finishMissionCard } from "@/kanban/fleetBoards";
import { agentMessages } from "@/mcp/messages";
import { nodesStore } from "@/store/nodes";
import { seatTitles } from "./active";
import { notify } from "./events";
import { oneMergeAtATime } from "./launch";
import { missionLiveChanged } from "./liveSignal";
import { GROUP_FILES, noNewWork, type Member, type Mission, type SharedGroup } from "./mission";
import { commitEnds, commitStarts, commitUnderWay, groupHeld, groupMessage, groupName, groupsOf, underFolder, type Group, type GroupHold } from "./sharedGroups";
import { agentState, missionOf, missionRunner, setMission } from "./store";

/**
 * A shared worktree's commit and merge (docs/design/fleets.md, "The switches, as built", 7b; `./sharedGroups`). Once
 * nothing holds a group (`groupHeld`), dummyPlane commits what its worktree holds on its branch (`git add -A`: ignored
 * files, the copied skills among them, and `.env*` stay out), its message naming the group and its agents, then
 * squash-merges that branch into the mission's in the merge queue (`oneMergeAtATime`), as an agent's. Nothing to commit,
 * the merge finds it empty and its tasks count as merged. A conflict or a failure waits for a `merge`, as an agent's
 * conflict does. Never a second commit of a group: its record (`Mission.groups`) closes it.
 */

const t = () => messages(agentMessages).groups;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** `report` comes mid-turn, a last file may follow it: each member's turn ends before the commit, as before a merge (`./queue`). */
const TURN_END_MS = 60_000;
const TURN_POLL_MS = 1000;

async function turnsEnded(members: readonly Member[]) {
  await Promise.all(
    members.map(async (member) => {
      for (let waited = 0; waited < TURN_END_MS && agentState(member.nodeId) === "travaille"; waited += TURN_POLL_MS) {
        await new Promise((resolve) => setTimeout(resolve, TURN_POLL_MS));
      }
    }),
  );
}

const missionNow = (fleetId: string) => missionOf(nodesStore.getState().nodes[fleetId]);

/**
 * The record of `branch` changed by `patch`, the others kept: made when it has none. `conflictAt` undefined clears it,
 * and the files of its conflict (`conflicts`) with it.
 */
function recordGroup(fleetId: string, branch: string, patch: { commit?: string; merged?: true; conflictAt?: number; conflicts?: string[]; outside?: string[] }) {
  const groups = missionNow(fleetId)?.groups ?? [];
  const found = groups.find((group) => group.branch === branch);
  const conflictAt = "conflictAt" in patch ? patch.conflictAt : found?.conflictAt;
  const conflicts = conflictAt === undefined ? [] : (patch.conflicts ?? found?.conflicts ?? []).slice(0, GROUP_FILES);
  const outside = (patch.outside ?? found?.outside ?? []).slice(0, GROUP_FILES);
  const record: SharedGroup = {
    branch,
    commit: patch.commit ?? found?.commit ?? "",
    ...(patch.merged || found?.merged ? { merged: true as const } : {}),
    ...(conflictAt !== undefined ? { conflictAt } : {}),
    ...(conflicts.length > 0 ? { conflicts } : {}),
    ...(outside.length > 0 ? { outside } : {}),
  };
  setMission(fleetId, { groups: found ? groups.map((group) => (group === found ? record : group)) : [...groups, record] });
}

/**
 * The groups whose commit or merge failed (not a conflict), by worktree, with what was told: the queue's own settling
 * leaves them, or every report and status change would run git again and fail the same way; `merge` takes them again.
 * In memory: a restart tries each once more.
 */
const stuck = new Map<string, string>();

/** A group's failure told, or taken back: the panel reads `stuck` (`groupState`). */
function stuckSet(worktree: string, line: string) {
  stuck.set(worktree, line);
  missionLiveChanged();
}

function stuckDelete(worktree: string) {
  if (stuck.delete(worktree)) missionLiveChanged();
}

/** Still the mission it was: running, the same slug (a group's branch is named after it). */
const sameMission = (fleetId: string, mission: Mission) => {
  const now = missionNow(fleetId);
  return now?.state === "en_cours" && now.slug === mission.slug && now.worktree === mission.worktree ? now : undefined;
};

/**
 * Squashes the group's branch into the mission's: its tasks count as merged once it is in, or found empty; each member's
 * card done that reported done. A conflict or a failure is recorded (`conflictAt`): no merge retries it by itself.
 */
async function mergeGroup(fleetId: string, group: Group): Promise<string> {
  const mission = missionNow(fleetId);
  const name = groupName(group.key);
  if (!mission?.worktree) return t().failed(name, messages(agentMessages).merge.noBranch);
  const worktree = mission.worktree;
  try {
    const { merge, head } = await oneMergeAtATime(worktree, () => missionMerge(worktree, group.worktree, group.branch, groupMessage(group)));
    const now = sameMission(fleetId, mission);
    if (!now) return "";
    stuckDelete(group.worktree);
    if (merge.kind === "conflict") {
      recordGroup(fleetId, group.branch, { conflictAt: Date.now(), conflicts: merge.files });
      return t().conflict(name, merge.files.slice(0, 8).join(", "), group.worktree, group.members[0]?.name ?? "");
    }
    recordGroup(fleetId, group.branch, { merged: true, conflictAt: undefined });
    // Its members' own records follow: what the panel, the board and the morning report read.
    const ids = new Set(group.members.map((member) => member.nodeId));
    setMission(fleetId, { members: now.members.map((member) => (ids.has(member.nodeId) && member.shared && member.branch === group.branch ? { ...member, merged: true, ...(head ? { squashed: head } : {}) } : member)) });
    const plan = missionNow(fleetId)?.plan;
    for (const member of group.members) if (member.report?.status === "termine" && !member.handedTo) void finishMissionCard(fleetId, plan, member.task).catch(() => undefined);
    return merge.kind === "merged" ? t().merged(name) : t().mergedEmpty(name);
  } catch (error) {
    return stuckLine(group, t().failed(name, errorText(error)));
  }
}

/** A failure to tell, once per worktree and error: "" when the same was told already. */
function stuckLine(group: Group, line: string): string {
  if (stuck.get(group.worktree) === line) return "";
  stuckSet(group.worktree, line);
  return line;
}

/** The files a group's commit took in outside the mission's reports folder; none when it has no reports folder. */
const outsideReports = (mission: Mission, files: readonly string[]) => {
  const reports = mission.folders?.reports;
  return reports ? files.filter((file) => !underFolder(file, reports)) : [];
};

/** What a group's commit says: its sha or that it held nothing, the files outside the reports folder, what it left out. */
function commitLine(mission: Mission, group: Group, commit: { commit?: string; files: string[]; left: string[] }): string {
  const names = group.members.map((member) => member.name);
  const said = commit.commit ? t().committed(groupName(group.key), names, commit.commit, commit.files.length) : t().nothingToCommit(groupName(group.key), names);
  const reports = mission.folders?.reports;
  const outside = outsideReports(mission, commit.files);
  return [said, ...(outside.length > 0 && reports ? [t().outside(reports, outside)] : []), ...(commit.left.length > 0 ? [t().leftOut(commit.left)] : [])].join(" ");
}

/**
 * Commits then merges `group`, its commit marked under way from the caller's check on (`commitStarts`): its members'
 * turns end first, then the commit runs in the merge queue, never beside another git command of dummyPlane's in that
 * worktree. What to tell, "" when the mission moved on meanwhile.
 */
async function commitGroup(fleetId: string, mission: Mission, group: Group): Promise<string> {
  try {
    await turnsEnded(group.members);
    if (!sameMission(fleetId, mission) || !mission.worktree) return "";
    const worktree = mission.worktree;
    const commit = await oneMergeAtATime(worktree, () => missionCommitShared(group.worktree, group.branch, groupMessage(group)));
    const now = sameMission(fleetId, mission);
    if (!now) return "";
    recordGroup(fleetId, group.branch, { commit: commit.commit ?? "", outside: outsideReports(now, commit.files) });
    stuckDelete(group.worktree);
    const said = commitLine(now, group, commit);
    const merged = await mergeGroup(fleetId, { ...group, members: groupsOf(missionNow(fleetId) ?? now).find((g) => g.branch === group.branch)?.members ?? group.members });
    return [said, merged].filter(Boolean).join(" ");
  } catch (error) {
    return stuckLine(group, t().commitFailed(groupName(group.key), errorText(error)));
  } finally {
    commitEnds(group.worktree);
  }
}

/**
 * The mission's groups that nothing holds any more are committed and merged, each once however many callers come at
 * once (the check and `commitStarts` run in one tick); a committed group whose merge was cut short (a restart between
 * the two) is merged. A group whose commit or merge failed waits for a `merge` (`stuck`); `retry`: the branches whose
 * conflicted merge a `merge` takes again. What was done, line by line; `tell`, those lines go to the mission's runner
 * too. Nothing on a mission not running, nor on Generic.
 */
export async function settleGroups(fleetId: string, { tell = true, stuck: again = false, retry = [] as readonly string[] } = {}): Promise<string[]> {
  const mission = missionNow(fleetId);
  if (mission?.state !== "en_cours" || !mission.members.some((member) => member.shared)) return [];
  const seats = seatTitles(fleetId);
  const open = !noNewWork(mission, Date.now());
  const jobs: Promise<string>[] = [];
  for (const group of groupsOf(mission)) {
    if (commitUnderWay(group.worktree) || (stuck.has(group.worktree) && !again)) continue;
    if (group.record) {
      if (group.record.merged || (group.record.conflictAt !== undefined && !retry.includes(group.branch))) continue;
      commitStarts(group.worktree);
      jobs.push(mergeGroup(fleetId, group).finally(() => commitEnds(group.worktree)));
      continue;
    }
    if (groupHeld(mission, group, seats, open)) continue;
    commitStarts(group.worktree);
    const job = commitGroup(fleetId, mission, group);
    // A caller that answers a tool (`merge`, within the 30 s a tool has) does not wait out an agent's turn, up to a
    // minute: that commit goes on, and its runner hears it as it ends.
    if (!tell && group.members.some((member) => agentState(member.nodeId) === "travaille")) void job.then((line) => line && notify(missionRunner(fleetId), line));
    else jobs.push(job);
  }
  const lines = (await Promise.all(jobs)).filter(Boolean);
  if (tell) for (const line of lines) notify(missionRunner(fleetId), line);
  return lines;
}

/**
 * Where a shared worktree stands, in the order `merge` reads it (`groupsLeft`): merged; its merge conflicted (the files
 * git named); its commit or merge failed and waits for a `merge` (`stuck`: no record yet is the commit's failure, a record
 * the merge's); committed and its merge under way or to come (`commit` "" when it held nothing to commit); its commit
 * under way; held (its agents at work, undecided, its tasks to come); or due (nothing holds it: the queue commits it at
 * its next look). The mission panel reads it, so its words and `merge`'s never part.
 */
export type GroupState =
  | { kind: "merged"; commit: string }
  | { kind: "conflict"; files: string[] }
  | { kind: "stuck"; step: "commit" | "merge" }
  | { kind: "committed"; commit: string }
  | { kind: "committing" }
  | { kind: "held"; hold: GroupHold }
  | { kind: "due" };

export function groupState(fleetId: string, mission: Mission, group: Group): GroupState {
  const record = group.record;
  if (record?.merged) return { kind: "merged", commit: record.commit };
  if (record?.conflictAt !== undefined) return { kind: "conflict", files: record.conflicts ?? [] };
  if (stuck.has(group.worktree)) return { kind: "stuck", step: record ? "merge" : "commit" };
  if (record) return { kind: "committed", commit: record.commit };
  if (commitUnderWay(group.worktree)) return { kind: "committing" };
  const hold = groupHeld(mission, group, seatTitles(fleetId), !noNewWork(mission, Date.now()));
  return hold ? { kind: "held", hold } : { kind: "due" };
}

/**
 * The shared members `merge` leaves out, each with why: their group still held (its agents at work, its tasks to come),
 * or its merge conflicted and waits for a `merge` that names one of them. Never a silent skip.
 */
export function groupsLeft(fleetId: string, mission: Mission): { name: string; how: string }[] {
  return groupsOf(mission).flatMap((group) => {
    const state = groupState(fleetId, mission, group);
    if (state.kind === "merged" || state.kind === "due") return [];
    const done = group.members.filter((member) => member.report?.status === "termine" && !member.handedTo);
    const name = groupName(group.key);
    const how =
      state.kind === "conflict"
        ? t().leftConflict(name)
        : state.kind === "stuck"
          ? t().leftStuck(name)
          : state.kind === "held"
            ? t().leftHeld(name, state.hold.atWork, state.hold.undecided, state.hold.coming)
            : t().leftCommitting(name);
    return done.map((member) => ({ name: member.name, how }));
  });
}

/**
 * `merge`'s part for shared worktrees (`launch.ts` mergeMission): the groups nothing holds are committed and merged, a
 * failed commit or merge is taken again, and a conflicted merge when `named` (a member's node) is one of its agents. Its lines, and
 * the shared members still left out, with why.
 */
export async function mergeGroups(fleetId: string, named?: string): Promise<{ lines: string[]; left: { name: string; how: string }[] }> {
  const mission = missionNow(fleetId);
  if (!mission?.members.some((member) => member.shared)) return { lines: [], left: [] };
  const retry = groupsOf(mission)
    .filter((group) => group.members.some((member) => member.nodeId === named))
    .map((group) => group.branch);
  const lines = await settleGroups(fleetId, { tell: false, stuck: true, retry });
  const now = missionNow(fleetId);
  return { lines, left: now ? groupsLeft(fleetId, now) : [] };
}
