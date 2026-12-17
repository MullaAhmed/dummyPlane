import { messages } from "@/i18n";
import { cardDone, startMissionCards } from "@/kanban/fleetBoards";
import { agentMessages } from "@/mcp/messages";
import { nodesStore } from "@/store/nodes";
import { limitHold } from "@/usage/limit";
import { activeCount, freeSeat, handingOver, holdSeat, moving, oneAtATime, seatHeld, seatsHeld, seatsOf } from "./active";
import { duplicateWork } from "./activeWork";
import { capHold, withinCaps } from "./caps";
import type { ActiveWork } from "./duplicateTask";
import { notify } from "./events";
import { fleetTypeOf, GENERIC_READ, typedBriefNote, typedFleet } from "./fleetType";
import { settleGroups } from "./groupCommit";
import { assign, closingNow, deliveryPending, leftBehind, mergeMember, newMember, setupLine, subTaskText, takeUp, wakeFor, withTeamNote, withTicketNote } from "./launch";
import { laneOf, memberLane, sameLane, takesTask } from "./lanes";
import { closeIdleLanes } from "./laneClose";
import { missionSyncAgent } from "@/ipc/mission";
import { terminalOf } from "@/store/nodes";
import { missionRouterOn } from "./routerState";
import { newWorktreeLine } from "./setup";
import { advancePhases, phaseHold, phaseIdleLine } from "./phases";
import { conflictPending, NEW_AGENT, noNewWork, sameName, type Member, type Mission, type QueuedTask, type Report, type SubTask } from "./mission";
import { agentState, canvasKnown, isFleetClosed, missionOf, missionRunner, setMission, updateMember } from "./store";
import { teamAgent } from "./teamModel";
import { waitingOn, waitState } from "./waits";

const t = () => messages(agentMessages);
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** `report` comes mid-turn, the last commit may follow it; past this an agent's turn does not hold the queue up. */
const TURN_END_MS = 60_000;
const TURN_POLL_MS = 1000;

/** What the fleet last heard of its idle team, by mission: told once. */
const idleTold = new Map<string, string>();

const missionNow = (fleetId: string) => missionOf(nodesStore.getState().nodes[fleetId]);
const memberNow = (fleetId: string, nodeId: string) => missionNow(fleetId)?.members.find((m) => m.nodeId === nodeId && !m.handedTo);

/** New work may start: the mission runs, its fleet is open, and it is not winding down. */
const canStart = (fleetId: string, mission: Mission) => mission.state === "en_cours" && !noNewWork(mission, Date.now()) && !isFleetClosed(fleetId);

/**
 * The account's usage limit holds (`@/usage/limit`, read from the agents' screens by `./stalls`): a new agent would stop
 * at once, so none starts until the reset. Not in `canStart`: a merge goes on, it needs no agent.
 */
const limitHeld = () => limitHold() !== undefined;

/** Fewer than Max agents are at work: one more may start. */
const seatLeft = (fleetId: string, mission: Mission) => activeCount(fleetId, mission) < mission.maxAgents;

/**
 * The queue's tasks whose card stands in its board's done column leave it: that work was done outside the queue (an
 * ad-hoc agent, the user, a card the runner moved), and a new agent on it would redo it, while the mission could not be
 * shown finished (12 Nov, wt-be-upload-land: two entries "already done and merged" still listed as waiting). Read where
 * the queue is read, not on one mover: the user drags cards too. The runner of a running mission hears which.
 */
export function settleQueue(fleetId: string): void {
  const mission = missionNow(fleetId);
  // Two waiting tasks may share a card (the second starts once the first is done): a card a task of the plan holds,
  // done with the merge of that task, says nothing of the one still waiting.
  const held = new Set((mission?.plan ?? []).map((task) => task.card));
  const over = (mission?.queue ?? []).filter((task) => task.card && !held.has(task.card) && cardDone(fleetId, task.card));
  if (!mission || over.length === 0) return;
  setMission(fleetId, { queue: (mission.queue ?? []).filter((task) => !over.includes(task)) });
  if (mission.state === "en_cours") notify(missionRunner(fleetId), t().lines.queueSettled(over.map((task) => task.title)));
}

/**
 * Done, its branch not in the mission's yet: a new agent's worktree, cut from the mission's branch, would miss its work.
 * Not one fixing its own merge conflict (`conflictPending`): a retry now would undo its resolution mid-way; its next
 * report merges it (`afterReport`), or a `merge` that names it. Nor a shared worktree's agent: it merges with its group
 * (`settleShared`).
 */
const unmerged = (mission: Mission) => mission.members.filter((m) => !m.handedTo && !m.abandoned && !m.shared && m.report?.status === "termine" && !m.merged && !conflictPending(m));

async function turnEnded(nodeId: string) {
  for (let waited = 0; waited < TURN_END_MS && agentState(nodeId) === "travaille"; waited += TURN_POLL_MS) {
    await new Promise((resolve) => setTimeout(resolve, TURN_POLL_MS));
  }
}

/** The mission and member as they stand, if the member's branch is still to merge for this report. */
function mergeable(fleetId: string, nodeId: string, report: Report) {
  const mission = missionNow(fleetId);
  const member = memberNow(fleetId, nodeId);
  if (!mission?.worktree || !member || mission.state !== "en_cours" || noNewWork(mission, Date.now())) return null;
  if (member.report?.at !== report.at || member.report.status !== "termine") return null;
  return { mission, worktree: mission.worktree, member };
}

/**
 * Merges the branch of a member that reported "done", once its turn ended:
 * the next task's new agent starts from its work (final review H3). Whether
 * it is in. Each wait may change everything: all is read again after it.
 */
async function mergeBranch(fleetId: string, nodeId: string): Promise<boolean> {
  const report = memberNow(fleetId, nodeId)?.report;
  if (!report || !mergeable(fleetId, nodeId, report)) return false;
  await turnEnded(nodeId);
  const ready = mergeable(fleetId, nodeId, report);
  if (!ready) return false;
  const { line, merged, uncommitted } = await mergeMember(fleetId, ready.worktree, ready.member);
  if (!merged || uncommitted) notify(missionRunner(fleetId), line);
  return merged;
}

/** While its branch merges, a member holds its seat (`./active`) and the first task: from the first instant, so that no new agent takes them before its work is in. */
async function mergeOnce(fleetId: string, nodeId: string): Promise<boolean> {
  if (moving.has(nodeId)) return false;
  moving.add(nodeId);
  try {
    return await mergeBranch(fleetId, nodeId);
  } finally {
    moving.delete(nodeId);
  }
}

/** Its branch merged, its seat goes to a new agent; on a conflict too: the fleet is told, and the queue goes on. */
async function mergeThenFill(fleetId: string, nodeId: string): Promise<void> {
  await mergeOnce(fleetId, nodeId);
  await fill(fleetId);
}

/** The duplicates the fleet's runner was told of, once each: `fill` runs at every report. */
const duplicateTold = new Set<string>();

/** The agent already on a waiting task, if one is: the fleet and its Manager do not count (`./duplicateTask`). */
function holderOf(fleetId: string, mission: Mission, task: QueuedTask): ActiveWork | null {
  // A part of its own work that a teammate handed on reads like that work: who handed it is not on it (`@/mcp/handOff`).
  const from = task.handoffs?.[task.handoffs.length - 1]?.from;
  const giver = from === undefined ? undefined : mission.members.find((m) => !m.handedTo && sameName(m.name, from))?.nodeId;
  return duplicateWork(task, nodesStore.getState().nodes[fleetId]?.workspaceId, [fleetId, mission.manager, giver]);
}

/**
 * A waiting task that another agent is at work on is skipped: no second agent, its card untouched, it stays in the
 * queue and starts once that agent is no longer on it. The fleet's runner hears of it once, unless `tell` is off.
 */
function skipped(fleetId: string, mission: Mission, task: QueuedTask, tell = true): boolean {
  const who = holderOf(fleetId, mission, task);
  if (!who) return false;
  const key = `${fleetId}:${mission.startedAt}:${task.title}:${who.agentId}`;
  if (tell && !duplicateTold.has(key)) {
    duplicateTold.add(key);
    notify(missionRunner(fleetId), t().lines.duplicateSkipped(task.title, who));
  }
  return true;
}

/**
 * The queue's tasks nobody is starting on yet, whose phase is open (`./phases`), that wait for no other task and that
 * nobody else is at work on.
 */
function openTasks(fleetId: string, mission: Mission, tell = true): QueuedTask[] {
  // A task waiting for others (`waitsFor`) takes no seat, nor a merging member's, before each of them is in; nor does
  // one whose phase has not opened.
  return (mission.queue ?? []).filter((task) => !seatHeld(fleetId, task.title) && !phaseHold(mission, task) && waitingOn(mission, task).length === 0 && !skipped(fleetId, mission, task, tell));
}

/**
 * The queue's tasks that may start now: open (`openTasks`), and whose role is not at its cap (`./caps`); the first ones wait
 * for the members being merged, whose seats they will take. A skipped duplicate, or a task its role's cap holds, takes no
 * seat: the tasks behind it start.
 */
function unclaimed(fleetId: string, mission: Mission, tell = true): QueuedTask[] {
  const open = withinCaps(fleetId, mission, openTasks(fleetId, mission, tell));
  // A lane's agent being merged keeps its lane's first open task, which it takes once merged (`continueLane`); the
  // others being merged hold the first tasks left, as before lanes.
  const reserved = new Set<QueuedTask>();
  let plain = 0;
  for (const member of mission.members.filter((m) => moving.has(m.nodeId))) {
    const lane = member.lane;
    const next = lane ? open.find((task) => !reserved.has(task) && sameLane(laneOf(task)?.name, lane)) : undefined;
    if (next) reserved.add(next);
    else plain++;
  }
  return open.filter((task) => !reserved.has(task)).slice(plain);
}

/**
 * A free agent of `task`'s lane that takes it (`./lanes` takesTask): running, or asleep and wakeable; not being merged,
 * closed (`closingNow`), nor waiting for a sub-task being typed. The teammate a hand-off named first, when it is free.
 */
function freeLaneAgent(mission: Mission, task: QueuedTask, taken: ReadonlySet<string>): Member | undefined {
  const lane = laneOf(task);
  if (!lane) return undefined;
  const routed = missionRouterOn(mission);
  const nodes = nodesStore.getState().nodes;
  const free = mission.members.filter(
    (m) =>
      // What the mission says first: most members are no lane's free agent.
      takesTask(mission, m, task, terminalOf(nodes[m.nodeId])?.presetId, routed) &&
      !taken.has(m.nodeId) &&
      !moving.has(m.nodeId) &&
      !handingOver.has(m.nodeId) &&
      !closingNow(m.nodeId) &&
      !deliveryPending(m.nodeId) &&
      takeUp(m, { ...task, agent: m.name }) !== null,
  );
  const named = [...(task.handoffs ?? [])].reverse().find((h) => h.teammate)?.teammate;
  return free.find((m) => named !== undefined && sameName(m.name, named)) ?? free[0];
}

/** What a new agent's creation has to say, and the agent: it joined and took `task`, or why not; nothing when the mission no longer wants it. */
async function create(fleetId: string, task: QueuedTask): Promise<{ said: string; made?: Member } | undefined> {
  // Its turn may come long after it was asked for: all is read again.
  const record = nodesStore.getState().nodes[fleetId];
  const mission = missionOf(record);
  if (!record || !mission || !canStart(fleetId, mission) || limitHeld() || !canvasKnown(fleetId)) return undefined;
  if (!mission.queue?.some((waiting) => waiting.title === task.title)) return undefined;
  // Read again too: an agent may have taken the task, or its card, while this one waited for its turn.
  if (skipped(fleetId, mission, task)) return undefined;
  // A new worktree: its agent is told how to fill it, read while the worktree is made.
  const lookingUp = newWorktreeLine(fleetId, record.workspaceId);
  const made = await newMember(fleetId, record.workspaceId, mission, { ...task, agent: NEW_AGENT });
  if (typeof made === "string") return { said: t().lines.newFailed(task.title, made) };
  const setup = await lookingUp;
  // A typed mission's agent is told its role, its folders and its commit rule (`./fleetType`); Generic's brief is as it was.
  const typed = typedFleet(fleetId) ? await fleetTypeOf(fleetId) : GENERIC_READ;
  const now = missionNow(fleetId);
  // Finished meanwhile: its team is gone, this one would sit idle in its worktree.
  if (now?.state !== "en_cours") {
    leftBehind(fleetId, mission, made);
    return undefined;
  }
  const subTask: SubTask = { ...task, agent: made.name };
  const queue = (now.queue ?? []).filter((waiting) => waiting.title !== task.title);
  setMission(fleetId, { queue, plan: [...(now.plan ?? []), subTask], members: [...now.members, made] });
  // In the tick it joins the team: counted once, never twice nor not at all.
  freeSeat(fleetId, task.title);
  void startMissionCards(fleetId, [made], [subTask]).catch(() => undefined);
  const note = typedBriefNote(typed, now, subTask, teamAgent(fleetId));
  // A task a teammate handed on says who and why.
  const handed = task.handoffs?.length ? task.handoffs[task.handoffs.length - 1] : undefined;
  const handedNote = handed ? t().lines.handedBrief(handed.from, handed.why) : undefined;
  // Joined in a shared worktree, it installs nothing: only that worktree's maker does.
  void assign(fleetId, made, withTicketNote(fleetId, now, withTeamNote(now, subTaskText(now.name ?? "", subTask, made.branch, handedNote, setupLine(made, setup), note), made), task));
  return { said: t().lines.newAgent(made.name, task.title, queue.length), made };
}

/** A new agent for `task`: its seat held by the caller before any wait, then created in turn with the others. */
async function startHeld(fleetId: string, task: QueuedTask): Promise<{ said: string; made?: Member } | undefined> {
  try {
    return await oneAtATime(fleetId, () => create(fleetId, task));
  } catch (error) {
    return { said: t().lines.newFailed(task.title, errorText(error)) };
  } finally {
    freeSeat(fleetId, task.title);
  }
}

/** A new agent for `task`, its seat held at once. */
async function startNew(fleetId: string, task: QueuedTask): Promise<void> {
  holdSeat(fleetId, task.title);
  const result = await startHeld(fleetId, task);
  if (result) notify(missionRunner(fleetId), result.said);
}

/**
 * New agents for the tasks waiting, while fewer than Max agents are at work:
 * each in a new terminal, in the task's group, else the mission's, on the
 * router's model (`newMember`). An agent that finished never takes another
 * task: a new conversation keeps each task's context apart. Each task once and
 * never past the cap, however many fills run at once: the seats are held
 * before the first wait.
 */
function fill(fleetId: string): Promise<void> {
  settleQueue(fleetId);
  const mission = missionNow(fleetId);
  if (!mission?.queue?.length || !canStart(fleetId, mission) || limitHeld() || !canvasKnown(fleetId)) return Promise.resolve();
  const seats = mission.maxAgents - activeCount(fleetId, mission);
  if (seats <= 0) return Promise.resolve();
  // A task of a lane goes to a free agent of that lane first (docs/design/fleets.md, "Role lanes and hand-off"), each
  // agent once; the others to new agents, as before lanes.
  const taken = new Set<string>();
  const starts = unclaimed(fleetId, mission)
    .slice(0, seats)
    .map((task) => {
      const agent = freeLaneAgent(mission, task, taken);
      if (!agent) return startNew(fleetId, task);
      taken.add(agent.nodeId);
      return startLane(fleetId, agent, task);
    });
  return Promise.all(starts).then(() => undefined);
}

/** A free lane agent takes `task`, its seat held at once (`continueLane`): what it says goes to the mission's runner. */
async function startLane(fleetId: string, member: Member, task: QueuedTask): Promise<void> {
  holdSeat(fleetId, task.title);
  // The held seat counts for it, once (`handingOver`): it is given no second task, nor closed by a merge meanwhile. Not
  // `moving`, a merge's: it would count twice, and hold back a task of the queue for itself.
  handingOver.add(member.nodeId);
  try {
    // It may still be in the turn it reported, or handed its own task on, in: its worktree does not move under it.
    await turnEnded(member.nodeId);
    const said = await oneAtATime(fleetId, () => continueLane(fleetId, member.nodeId, task));
    if (said) notify(missionRunner(fleetId), said);
  } catch (error) {
    notify(missionRunner(fleetId), t().lines.newFailed(task.title, errorText(error)));
  } finally {
    handingOver.delete(member.nodeId);
    freeSeat(fleetId, task.title);
  }
}

/**
 * A lane's free agent takes its lane's next task in its own terminal (docs/design/fleets.md, "The lane life cycle"):
 * its worktree first brought up to the mission's branch when all of its branch is in (`missionSyncAgent`: its head
 * becomes the one its next merge starts from), else told to merge it; then its record takes the task (`takeUp`, as
 * `reassign` to a member), the task leaves the queue for the plan, its card goes to In progress, and its brief is typed.
 * What its runner hears; nothing when the mission no longer wants it (all is read again after each wait).
 */
async function continueLane(fleetId: string, nodeId: string, task: QueuedTask): Promise<string | undefined> {
  const before = missionNow(fleetId);
  const member = before?.members.find((m) => m.nodeId === nodeId);
  if (!before || !member || !canStart(fleetId, before) || !before.queue?.some((waiting) => waiting.title === task.title)) return undefined;
  if (!takesTask(before, member, task, terminalOf(nodesStore.getState().nodes[nodeId])?.presetId, missionRouterOn(before))) return undefined;
  const l = t().lines;
  // A shared worktree's agent goes on in its group's worktree: there is nothing of its own to bring up.
  let sync = "";
  let squashed: { squashed: string } | Record<string, never> = {};
  if (!member.shared && before.worktree && agentState(nodeId) === "travaille") {
    // At work past the wait (`turnEnded`): a reset would pull its files from under it.
    sync = l.laneNotSynced(before.branch ?? "", "working");
  } else if (!member.shared && before.worktree) {
    try {
      const synced = await missionSyncAgent(before.worktree, member.worktree, member.branch, member.squashed);
      if (synced.kind === "synced") {
        sync = l.laneSynced(synced.head.slice(0, 8));
        squashed = { squashed: synced.head };
      } else sync = l.laneNotSynced(before.branch ?? "", synced.why);
    } catch (error) {
      sync = l.laneNotSynced(before.branch ?? "", "failed", errorText(error));
    }
  }
  const now = missionNow(fleetId);
  const found = now?.members.find((m) => m.nodeId === nodeId);
  if (!now || !found || !canStart(fleetId, now) || !now.queue?.some((waiting) => waiting.title === task.title)) return undefined;
  // Its Manager may have reassigned it something meanwhile.
  if (!takesTask(now, found, task, terminalOf(nodesStore.getState().nodes[nodeId])?.presetId, missionRouterOn(now))) return undefined;
  const subTask: SubTask = { ...task, agent: found.name };
  const taken = takeUp({ ...found, ...squashed }, subTask);
  if (!taken) return undefined;
  const queue = now.queue.filter((waiting) => waiting.title !== task.title);
  setMission(fleetId, { queue, plan: [...(now.plan ?? []), subTask], members: now.members.map((m) => (m.nodeId === nodeId ? taken.to : m)) });
  void startMissionCards(fleetId, [taken.to], [subTask]).catch(() => undefined);
  const typed = typedFleet(fleetId) ? await fleetTypeOf(fleetId) : GENERIC_READ;
  const latest = missionNow(fleetId) ?? now;
  const note = typedBriefNote(typed, latest, subTask, teamAgent(fleetId));
  const handed = task.handoffs?.length ? task.handoffs[task.handoffs.length - 1] : undefined;
  const extra = [sync, handed ? l.handedBrief(handed.from, handed.why) : ""].filter(Boolean).join(" ");
  const text = subTaskText(latest.name ?? "", subTask, taken.to.branch, extra || undefined, undefined, note);
  void assign(fleetId, taken.to, withTicketNote(fleetId, latest, withTeamNote(latest, text, taken.to), task), taken.asleep ? wakeFor(nodeId) : undefined);
  return l.laneNext(taken.to.name, memberLane(latest, taken.to) ?? "", task.title, queue.length);
}

/**
 * The shared worktrees nothing holds any more are committed and merged (`./groupCommit`), then the queue fills: a task
 * that waited for their work may start now. Nothing to do on Generic, at once.
 */
const settleShared = (fleetId: string) => settleGroups(fleetId).then((lines) => (lines.length > 0 ? fill(fleetId) : undefined));

/**
 * The queue moves, up to Max agents at work: the branches of the members done
 * and not merged go into the mission's first, then new agents take the tasks.
 * After a task arrives, a conflict is resolved, or the mission starts.
 */
export async function pumpQueue(fleetId: string): Promise<void> {
  settleQueue(fleetId);
  // A merge (`merge`, the queue's), an approval or a settled card may have settled a phase: the next one may open first.
  advancePhases(fleetId);
  const mission = missionNow(fleetId);
  // With or without a queue: a shared worktree's last agent may have been handed over or relaunched.
  const shared = settleShared(fleetId);
  if (!mission?.queue?.length || !canStart(fleetId, mission)) return shared;
  // Each merge holds its seat at once: the parallel fill leaves it its task.
  const merges = unmerged(mission).filter((m) => !moving.has(m.nodeId)).map((m) => mergeThenFill(fleetId, m.nodeId));
  await Promise.all([...merges, fill(fleetId), shared]);
  if (advancePhases(fleetId)) await fill(fleetId);
}

/** What a waiting task still waits for, and where each stands. */
const unmet = (mission: Mission, task: QueuedTask) => waitingOn(mission, task).map((title) => ({ title, state: t().plan.state[waitState(mission, title)] }));

/** Nobody is left working: the fleet hears once why nothing moves any more. */
function tellIfIdle(fleetId: string) {
  const mission = missionNow(fleetId);
  if (mission?.state !== "en_cours" || !mission.queue) return;
  // One its Manager took off its task (`requeue_task`, `drop_task`) may never report: it is no one at work.
  const team = mission.members.filter((m) => !m.handedTo && !m.abandoned);
  if (team.some((m) => !m.report || moving.has(m.nodeId)) || seatsHeld(fleetId) > 0) return;
  const waiting = mission.queue.filter((task) => !phaseHold(mission, task) && waitingOn(mission, task).length > 0);
  // A phase left (`./phases`): not "empty, land and finish" nor "stuck"; what keeps the phase from settling, or nothing
  // once it settled, the phases' own news telling what comes next.
  const phase = waiting.length === 0 ? phaseIdleLine(mission) : undefined;
  if (phase === null) return;
  // A limit holds the queue: it was told to the runner (`./stalls`) and starts on its own at the reset, so not "stuck".
  // The other lines stay true, and nothing says them again once it lifts.
  if (limitHeld() && phase === undefined && mission.queue.length > 0 && waiting.length === 0) return;
  // Nobody works, so what a task waits for will not come on its own: say which, not "no new agent could take it".
  const line =
    phase !== undefined
      ? phase
      : mission.queue.length === 0
      ? t().lines.queueEmpty(mission.overnight === true)
      : waiting.length > 0
        ? t().lines.queueWaits(waiting.map((task) => ({ title: task.title, waits: unmet(mission, task) })))
        : t().lines.queueStuck(mission.queue.length);
  const key = `${fleetId}:${mission.startedAt}`;
  if (idleTold.get(key) === line) return;
  idleTold.set(key, line);
  notify(missionRunner(fleetId), line);
}

/** The fleet's keys in what the queue remembers having told its runner: `fleetId:startedAt…`. */
const toldBy = (fleetId: string) => (key: string) => key.startsWith(`${fleetId}:`);

/** How many lines the queue remembers having told a fleet's runner: an idle team, a duplicate skipped. */
export const toldKept = (fleetId: string) => [...idleTold.keys()].filter(toldBy(fleetId)).length + [...duplicateTold].filter(toldBy(fleetId)).length;

/** Its mission ended (`endMission`): what its runner was told goes with it, or it would pile up mission after mission. */
export function forgetTold(fleetId: string) {
  for (const key of [...idleTold.keys()].filter(toldBy(fleetId))) idleTold.delete(key);
  for (const key of [...duplicateTold].filter(toldBy(fleetId))) duplicateTold.delete(key);
}

/**
 * An agent reported: whatever its status, it no
 * longer counts against Max agents, and a new agent, in a new terminal, takes
 * its seat and the next task. "Done", its branch is merged first, its seat
 * held meanwhile. Its own terminal takes no other task. The rest is the
 * fleet's to decide.
 */
export async function afterReport(fleetId: string, nodeId: string): Promise<void> {
  if (isFleetClosed(fleetId)) return;
  const mission = missionNow(fleetId);
  const member = memberNow(fleetId, nodeId);
  // A shared worktree's agent is merged with its group, once its last agent reported (`settleShared`).
  const merges = mission?.queue?.length && member?.report?.status === "termine" && !member.shared && !member.abandoned && canStart(fleetId, mission);
  // Merging first: `fill` sees its seat taken and leaves it the first task.
  await Promise.all([merges ? mergeThenFill(fleetId, nodeId) : undefined, fill(fleetId), settleShared(fleetId)]);
  // Its report or its merge may have settled its phase: the next one opens, its tasks taking their seats, or its gate is
  // asked, before the idle line.
  if (advancePhases(fleetId)) await fill(fleetId);
  // The lane agents nothing needs any more close (`closeIdleLanes`), once the queue moved.
  closeIdleLanes(fleetId);
  tellIfIdle(fleetId);
}

/**
 * `next_task`: a new agent, in a new terminal, takes the queue's next task.
 * For an agent that reported "blocked" or "failed", its task is abandoned
 * (`reassign` no longer finds it), what it did not finish stays on its branch
 * and its terminal stays for the user to look at; "done", its branch is merged
 * first, as at its report.
 */
export async function giveNext(fleetId: string, member: Member): Promise<{ given: string } | { refused: string }> {
  const report = member.report;
  if (!report) return { refused: t().reassign.notDone(member.name) };
  if (member.abandoned) return { refused: t().lines.alreadyLeft(member.name) };
  settleQueue(fleetId);
  const mission = missionNow(fleetId);
  if (mission && noNewWork(mission, Date.now())) return { refused: t().lines.windingDown };
  if (!mission) return { refused: t().lines.nothingFor(member.name) };
  const limit = limitHold();
  if (limit) return { refused: t().lines.limitHeld(limit.resets) };
  if (unclaimed(fleetId, mission, false).length === 0) {
    // Tasks wait, but another agent is on each: say who, the caller reads it here.
    const waiting = (mission.queue ?? []).filter((task) => !seatHeld(fleetId, task.title));
    const held = waiting.map((task) => ({ task, who: holderOf(fleetId, mission, task) })).find(({ who }) => who);
    if (held?.who) return { refused: t().lines.duplicateNext(held.task.title, held.who) };
    // Or tasks that wait for others, in an open phase: say for which.
    const blocked = waiting.find((task) => !phaseHold(mission, task) && waitingOn(mission, task).length > 0);
    if (blocked) return { refused: t().lines.nextWaits(blocked.title, unmet(mission, blocked)) };
    // Or tasks whose role is at its cap: say which role holds them, and who.
    const capped = openTasks(fleetId, mission, false)
      .map((task) => ({ task, hold: capHold(fleetId, mission, task) }))
      .find(({ hold }) => hold);
    if (capped?.hold) return { refused: t().lines.roleCapped(capped.task.title, capped.hold) };
    // Or tasks of a phase not open yet (`./phases`): say which phase holds them, and what it waits for.
    const phased = waiting.map((task) => ({ task, hold: phaseHold(mission, task) })).find(({ hold }) => hold);
    return { refused: phased?.hold ? t().phases.heldNext(phased.task.title, phased.hold) : t().lines.nothingFor(member.name) };
  }
  if (!canvasKnown(fleetId)) return { refused: t().reassign.hidden };
  if (!seatLeft(fleetId, mission)) return { refused: t().lines.noSeat(seatsOf(fleetId, mission)) };
  // A shared worktree's agent is merged with its group, never alone.
  if (report.status === "termine" && !member.merged && !member.shared && !(await mergeOnce(fleetId, member.nodeId))) return { refused: t().lines.notMoved(member.name) };
  // All is read again after the merge; the seat is held before the next wait.
  const now = missionNow(fleetId);
  const task = now && unclaimed(fleetId, now, false)[0];
  if (!now || !task) return { refused: t().lines.nothingFor(member.name) };
  if (!seatLeft(fleetId, now)) return { refused: t().lines.noSeat(seatsOf(fleetId, now)) };
  holdSeat(fleetId, task.title);
  const result = await startHeld(fleetId, task);
  if (!result?.made) return { refused: result?.said ?? t().lines.nothingFor(member.name) };
  if (report.status !== "termine") {
    updateMember(fleetId, member.nodeId, { abandoned: true });
    // Left to a new agent, a shared worktree's blocked agent holds its group no more.
    if (member.shared) void settleShared(fleetId);
  }
  return { given: result.said };
}
