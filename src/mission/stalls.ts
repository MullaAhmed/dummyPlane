import { isClosedNode } from "@/agents/closedNode";
import { dialogText, pendingDialog } from "@/agents/dialogs";
import { hasReported, hasSpawnedAtWork, isLaunching, spawnedByOf } from "@/agents/spawnFamily";
import { talk } from "@/agents/talkWires";
import { openAgent } from "@/agents/waitingAgents";
import { cardsLeft } from "@/kanban/carriedCards";
import { messages } from "@/i18n";
import { agentMessages } from "@/mcp/messages";
import { freshText } from "@/nodes/terminal/registry";
import { chatOf } from "@/engine/chatStore";
import { chatPhase } from "@/engine/reducer";
import { isChat } from "./chats";
import { recordNotification } from "@/notifications/capture";
import { formatClock } from "@/i18n/format";
import { clearLifted, dropLimit, forgetLimits, holdLimit, liftedOf, limitedNodes, limitHeld, limitOf, markLifted, readLimitScreen, type LimitScreen } from "@/usage/limit";
import { usageStore } from "@/usage/usageStore";
import { agentActivityStore, type AgentActivity } from "@/store/agentActivity";
import { isManagerRecord, nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { isRestarting, isRunning, statusOf } from "@/store/terminalStatus";
import { shellMessages } from "@/shell/messages";
import { notify } from "./events";
import { missionMessages } from "./messages";
import { showWaitToast } from "./missionToasts";
import type { Member, Mission } from "./mission";
import { phasesLeft } from "./phases";
import { countsMerged, teammateAtWork } from "./sharedGroups";
import { isFleetClosed, missionOf, missionRunner } from "./store";

/**
 * What sits still in a running mission, and who is told, once per stall (the clock looks, `./clock`):
 * - a team agent idle too long without having reported, and not waiting for the user: its runner (its Manager, or its
 *   Fleet run the old way) reads what to do;
 * - a runner idle while the mission has open work (reports to merge, decisions to take, agents idle): the runner itself,
 *   or the Fleet for a Manager;
 * - an agent held long by a dialog or an expired login: only the user can end it, so the user hears it again, through the
 *   notification panel, a popup and, when the window is away, the system's notification; its runner too, for a team agent;
 * - a sub-agent's report typed into an idle parent that never took it up (its terminal compacted meanwhile): typed again;
 * - an agent whose screen says its usage limit was hit (`checkLimits`): its runner hears it once, the user once for the
 *   account, no mission starts a new agent until the reset the screen gives (`@/usage/limit`), and the runner hears the
 *   reset, to resume it. Such an agent is not "idle too long" meanwhile.
 * Outside any mission, a sub-agent (spawn_agent) that has not reported: idle too long, stopped or closed, its parent hears
 * it, once per event.
 * The thresholds below follow what the sessions showed: stalls of 20 to 48 min noticed only by a babysitter, one agent idle
 * 136 min, one login expired overnight (about 10 h).
 */

/** A team agent idle this long without a report is stalled: a turn ends between two commands, a stall does not. */
export const MEMBER_IDLE_MS = 10 * 60_000;
/** A runner idle this long while the mission has open work is stalled: its team's news wakes it, nothing else. */
export const RUNNER_IDLE_MS = 5 * 60_000;
/** An agent held by a dialog this long is held by a user who is away: told again, to the user. */
export const HELD_MS = 10 * 60_000;
/** An agent idle at an expired login this long: nothing else will ever move it, so the user hears it soon. */
export const LOGIN_MS = 3 * 60_000;
/** A parent's terminal that has not taken up a report typed into it this long lost it (it compacted while idle). */
export const UNHEARD_MS = 3 * 60_000;

const MINUTE = 60_000;

/** Claude's words for a session whose login ran out: on screen, at its prompt, while no dialog is open. */
const LOGIN_EXPIRED = /login expired|please run \/login|oauth token (has )?expired|authentication_error/i;
/** How far down its screen the words count: higher up they are quoted text, a past error. */
const SCREEN_LINES = 12;
/** The limit's lines, then Claude's own "continuing automatically" lines, the prompt box and the status line: about 20 rows. */
const LIMIT_LINES = 30;
/** Claude continues by itself at the reset, a moment after it: an agent still idle this long past it is to be resumed. */
export const LIMIT_GRACE_MS = MINUTE;

/** What each stall was told for: one notice per stall. A stall is a start (`since`), or for a runner the open work. */
const told = new Map<string, string>();

/** Reports typed into a parent, until it takes them up: `trackChildReport`. */
interface Typed {
  parentId: string;
  name: string;
  status: string;
  summary: string;
  at: number;
  /** Where the parent's activity stood when the line was typed: any other transition since is the line taken up. */
  since: number | undefined;
}
const typed: Typed[] = [];

/** A sub-agent outside any mission as the last look found it: a change since is what its parent is told. */
type Found = "launching" | "running" | "stopped" | "closed";
const spawnedFound = new Map<string, Found>();

/**
 * Sub-agents their own parent is closing (its close_agent): found closed from now on, so that the parent is not told,
 * as of a close it did not ask for, that a sub-agent it just closed "was closed with no report".
 */
export function closedByParent(ids: readonly string[]) {
  for (const id of ids) spawnedFound.set(id, "closed");
}

/** For tests: forget what was told. */
export function forgetStalls() {
  forgetLimits();
  told.clear();
  spawnedFound.clear();
  typed.length = 0;
}

/** A sub-agent's report was typed into `parentId` at `at`: if the parent never works on it, it is typed again. */
export function trackChildReport(parentId: string, name: string, status: string, summary: string, at = Date.now()) {
  typed.push({ parentId, name, status, summary, at, since: agentActivityStore.getState().activities[parentId]?.since });
}

const minutes = (ms: number) => Math.floor(ms / MINUTE);

/**
 * What an agent shows of its state, read for an expired login or a usage limit: a terminal's last screen lines; a chat's
 * errors while its last turn failed, the engine's words for it, the newest last. Its working, waiting and idle come from its activity,
 * which a chat writes as a terminal's hooks do (`@/engine/agentState`): no screen is read for a chat.
 */
export function shownText(nodeId: string, lines: number): string {
  if (!isChat(nodeId)) return freshText(nodeId, lines);
  // Only while its last turn failed: an error a later turn got past says nothing of now.
  const chat = chatOf(nodeId);
  return chatPhase(chat) === "failed" ? chat.errors.join("\n") : "";
}

/** Whether an idle agent's screen (a chat's errors) says its login expired. */
export function needsLogin(nodeId: string): boolean {
  return LOGIN_EXPIRED.test(shownText(nodeId, SCREEN_LINES));
}

/** An agent of a mission that is idle, at rest, its terminal running: since when, or null. */
function idleSince(nodeId: string): number | null {
  const act: AgentActivity | undefined = agentActivityStore.getState().activities[nodeId];
  return act?.activity === "idle" && !act.left && isRunning(nodeId) && !isRestarting(nodeId) ? act.since : null;
}

/**
 * Idle since, for the lines about an agent that sits still: null for one at its usage limit (it is told on its own:
 * `checkLimits`), and counted from the reset for one whose limit lifted, not from the hit hours before.
 */
function quietSince(nodeId: string): number | null {
  const idle = idleSince(nodeId);
  if (idle === null || limitOf(nodeId)) return null;
  const lifted = liftedOf(nodeId)?.at;
  return lifted === undefined ? idle : Math.max(idle, lifted);
}

/** The agents of every mission, running or not: a mission's own, not the sub-agents no mission watches. */
function teamIds(): Set<string> {
  return new Set(Object.values(nodesStore.getState().nodes).flatMap((record) => missionOf(record)?.members.map((m) => m.nodeId) ?? []));
}

/** An agent held by a dialog: since when, or null. */
function waitingSince(nodeId: string): number | null {
  const act = agentActivityStore.getState().activities[nodeId];
  return act?.activity === "waiting" && isRunning(nodeId) ? act.since : null;
}

/** Says it once per stall: false when `key` was told for this `stall` already. */
function once(key: string, stall: string, seen: Set<string>): boolean {
  seen.add(key);
  if (told.get(key) === stall) return false;
  told.set(key, stall);
  return true;
}

/** The user hears an agent has waited for them long: a popup, the panel's entry, and the system's notification. */
function tellUser(nodeId: string, since: number, login: boolean) {
  const record = nodesStore.getState().nodes[nodeId];
  const t = messages(missionMessages);
  const title = t.stuckTitle(nodeNameOf(record) || "An agent", formatClock(since, Date.now()));
  const description = login ? t.stuckLogin : t.stuckQuestion(agentActivityStore.getState().activities[nodeId]?.message);
  const agent = openAgent(nodeId);
  showWaitToast(`stuck:${nodeId}`, title, () => (login ? needsLogin(nodeId) : waitingSince(nodeId) !== null), {
    description,
    // Imported late, as everywhere in the missions: the commands reach into them.
    action: agent ? { label: t.show, onClick: () => void import("@/commands/goToRun").then(({ goToAgent }) => goToAgent(agent)) } : undefined,
  });
  recordNotification({ type: "question", kind: "warning", title, description, context: { nodeId, workspaceId: record?.workspaceId } });
  // A window away is where a login that ran out overnight goes unseen. Imported late: it needs the app's window.
  void import("@/shell/waitingAlert").then(({ alertStuck }) => alertStuck(nodeId, title, login ? description : messages(shellMessages).notification.question)).catch(() => undefined);
}

/** A member whose sub-task is open: typed, not reported, not handed over, not dropped. */
const open = (m: Member) => m.sentAt !== undefined && !m.report && !m.handedTo && !m.abandoned && !m.cleanedUp;

/**
 * What only the runner can move: reports to merge (once the team is done, or a queued task waits on one), blocked or failed
 * ones to decide, the mission left unfinished.
 * Agents idle without a report are not here: each is told on its own (`checkMember`). None when all is in the team's hands.
 */
export function openWork(mission: Mission): string[] {
  const t = messages(agentMessages).lines;
  const names = (members: Member[]) => members.map((m) => m.name).join(", ");
  // A done report waits for its merge, but a runner at rest while its teammates still work is doing what it should: it is
  // work only once nobody is left at work, or once a queued task waits behind that merge (`notMoved`). A shared
  // worktree's agent waits for its group's last agent, whose report merges them all: no merge is due for it meanwhile.
  const atWork = mission.members.some(open);
  const unmerged =
    atWork && !(mission.queue?.length ?? 0)
      ? []
      : mission.members.filter((m) => m.report?.status === "termine" && !countsMerged(mission, m) && !teammateAtWork(mission, m) && !m.cleanedUp && !m.handedTo);
  const undecided = mission.members.filter((m) => (m.report?.status === "bloque" || m.report?.status === "echec") && !m.handedTo && !m.abandoned);
  const work = [
    ...(unmerged.length ? [t.openUnmerged(names(unmerged))] : []),
    ...(undecided.length ? [t.openUndecided(names(undecided))] : []),
  ];
  const everyoneReported = mission.members.length > 0 && mission.members.every((m) => m.report || m.handedTo || m.abandoned);
  // A phase left (`./phases`): the mission is not to finish. A phase at its gate waits on the user; one waiting for its
  // tasks, on the Fleet, which was told to plan it (not the Manager's to be woken for); one still to come, on the work above.
  if (phasesLeft(mission)) return work;
  return work.length === 0 && everyoneReported && !(mission.queue?.length ?? 0) ? [t.openFinish] : work;
}

/** The runner of a mission, idle with open work: it is told (a Manager's Fleet hears it of its Manager). */
function checkRunner(fleetId: string, mission: Mission, now: number, seen: Set<string>) {
  const runner = missionRunner(fleetId);
  const work = openWork(mission);
  const key = `runner:${fleetId}`;
  // Open work keeps its notice: a runner that works on it for a moment and idles again with the same left is not told
  // twice. It is told again when that changes, or after the work was all done once.
  if (work.length === 0) return;
  seen.add(key);
  const since = quietSince(runner);
  if (since === null || now - since < RUNNER_IDLE_MS || !once(key, work.join("|"), seen)) return;
  const lines = messages(agentMessages).lines;
  const min = minutes(now - since);
  if (runner === fleetId) notify(fleetId, lines.runnerIdle(min, work.join("; ")));
  else notify(fleetId, lines.managerIdle(nodeNameOf(nodesStore.getState().nodes[runner]), min, work.join("; ")));
}

/** One team agent: idle without a report, or held long. */
function checkMember(fleetId: string, member: Member, now: number, seen: Set<string>) {
  const runner = missionRunner(fleetId);
  const lines = messages(agentMessages).lines;
  const id = member.nodeId;
  const held = waitingSince(id);
  if (held !== null && now - held >= HELD_MS && once(`held:${id}`, String(held), seen)) {
    const what = dialogText(pendingDialog(id));
    talk(id, runner);
    notify(runner, lines.heldLong(member.name, minutes(now - held), what));
    tellUser(id, held, false);
    return;
  }
  const idle = idleSince(id);
  if (idle === null) return;
  const waited = now - idle;
  if (waited >= LOGIN_MS && needsLogin(id)) {
    if (!once(`login:${id}`, String(idle), seen)) return;
    talk(id, runner);
    notify(runner, lines.memberLogin(member.name, minutes(waited)));
    tellUser(id, idle, true);
    return;
  }
  // At its usage limit it is told on its own, and counted from the reset once the limit lifted.
  const quiet = quietSince(id);
  if (quiet === null) return;
  // Its own sub-agents at work: its turn ended to wait for their reports, not for want of work.
  if (now - quiet < MEMBER_IDLE_MS || hasSpawnedAtWork(id) || !once(`idle:${id}`, String(quiet), seen)) return;
  talk(id, runner);
  notify(runner, lines.memberIdle(member.name, member.task, minutes(now - quiet)));
}

/** The Fleet and its Manager held long (the Fleet waits for the user's own answer: only the user hears it). */
function checkLeaders(fleetId: string, mission: Mission, now: number, seen: Set<string>) {
  const lines = messages(agentMessages).lines;
  for (const id of new Set([fleetId, mission.manager].filter((x): x is string => !!x))) {
    const held = waitingSince(id);
    if (held !== null && now - held >= HELD_MS && once(`held:${id}`, String(held), seen)) tellUser(id, held, false);
    const idle = idleSince(id);
    if (idle === null || now - idle < LOGIN_MS || !needsLogin(id) || !once(`login:${id}`, String(idle), seen)) continue;
    if (id !== fleetId) notify(fleetId, lines.managerLogin(nodeNameOf(nodesStore.getState().nodes[id]), minutes(now - idle)));
    tellUser(id, idle, true);
  }
}

/** Reports typed into a parent that never took them up: typed again, once. */
function checkUnheard(now: number) {
  const lines = messages(agentMessages).lines;
  for (let i = typed.length - 1; i >= 0; i--) {
    const { parentId, name, status, summary, at, since } = typed[i];
    const act = agentActivityStore.getState().activities[parentId];
    // Gone, or its activity moved since the line was typed (it worked on it, even briefly): heard. At a dialog it is
    // not typed into, and the report waits.
    if (!isRunning(parentId) || !act || act.activity === "working" || act.since !== since) {
      typed.splice(i, 1);
      continue;
    }
    if (act.activity !== "idle" || act.left || now - at < UNHEARD_MS) continue;
    typed.splice(i, 1);
    notify(parentId, lines.reportAgain(name, status, summary));
  }
}

/**
 * Whether a line typed into a sub-agent's parent reaches an agent that wants it: not a closed or stopped terminal, nor
 * its bare shell, nor a sub-agent that reported (the line would be new work to it, and seat it again).
 */
function listens(parentId: string): boolean {
  if (!isRunning(parentId) || isClosedNode(parentId) || agentActivityStore.getState().activities[parentId]?.left) return false;
  return spawnedByOf(parentId) === undefined || !hasReported(parentId);
}

/**
 * The sub-agents no mission watches (a team agent, of a mission running or not, is its mission's), until they report:
 * idle too long, stopped (its process, or its agent back to the shell) or closed. A stop and a close are told on the
 * change from the last look, so neither is what an earlier run of dummyPlane left behind; a stall once.
 */
function checkSpawned(now: number, seen: Set<string>) {
  const nodes = nodesStore.getState().nodes;
  const team = teamIds();
  const lines = messages(agentMessages).spawn;
  for (const [id, record] of Object.entries(nodes)) {
    const parentId = terminalOf(record)?.spawnedBy;
    if (!parentId || team.has(id) || isManagerRecord(record)) continue;
    const key = `quiet:${id}`;
    // Told for one idle start: kept while its parent cannot listen, too.
    seen.add(key);
    // spawn_agent itself tells the parent of a start that fails.
    if (isLaunching(id)) {
      spawnedFound.set(id, "launching");
      continue;
    }
    const closed = isClosedNode(id);
    // A restart, its own or its parent's, is looked at once it is over.
    if (isRestarting(parentId) || (!closed && (isRestarting(id) || statusOf(id).state === "starting"))) continue;
    const before = spawnedFound.get(id);
    const found: Found = closed ? "closed" : isRunning(id) && !agentActivityStore.getState().activities[id]?.left ? "running" : "stopped";
    spawnedFound.set(id, found);
    if (hasReported(id) || !listens(parentId)) continue;
    const name = nodeNameOf(record) || "A sub-agent";
    if (found === "closed") {
      if (before && before !== "closed") notify(parentId, `${lines.closed(name)}${cardsLeft(id)}`);
    } else if (found === "stopped") {
      if (before !== "running") continue;
      talk(id, parentId);
      notify(parentId, `${lines.ended(name)}${cardsLeft(id)}`);
    } else {
      const idle = quietSince(id);
      // Its own sub-agents at work: it waits for their reports.
      if (idle === null || now - idle < MEMBER_IDLE_MS || hasSpawnedAtWork(id) || !once(key, String(idle), seen)) continue;
      talk(id, parentId);
      notify(parentId, lines.quiet(name, minutes(now - idle)));
    }
  }
}

/**
 * Who `nodeId`'s limit is told to, and the name they know it by: a mission's open team agent, to its runner and its Fleet;
 * a Manager, to its Fleet; a sub-agent no mission watches that has not reported, to its parent. None for the rest (a top
 * agent, one that reported): the user alone hears it.
 */
function limitRunners(nodeId: string): { name: string; to: string[] } | undefined {
  const nodes = nodesStore.getState().nodes;
  for (const [fleetId, record] of Object.entries(nodes)) {
    const mission = missionOf(record);
    if (mission?.state !== "en_cours" || isFleetClosed(fleetId)) continue;
    const found = mission.members.find((m) => m.nodeId === nodeId);
    if (found) return open(found) ? { name: found.name, to: [...new Set([missionRunner(fleetId), fleetId])] } : undefined;
    if (nodeId === mission.manager) return { name: nodeNameOf(nodes[nodeId]) || "The Manager", to: [fleetId] };
  }
  const parentId = spawnedByOf(nodeId);
  if (!parentId || teamIds().has(nodeId) || isManagerRecord(nodes[nodeId]) || hasReported(nodeId) || !listens(parentId)) return undefined;
  return { name: nodeNameOf(nodes[nodeId]) || "A sub-agent", to: [parentId] };
}

/**
 * One line to each runner of `ids`, naming its agents among them. Not to a runner at its limit itself: a line typed into
 * it bounces off the same limit, and ends the wait Claude Code keeps for its own continuing; the reset line is the one
 * it takes.
 */
function tellRunners(ids: string[], line: (names: string[], first: string) => string) {
  const byRunner = new Map<string, { id: string; name: string }[]>();
  for (const id of ids) {
    const runners = limitRunners(id);
    for (const to of runners?.to ?? []) if (!limitOf(to)) byRunner.set(to, [...(byRunner.get(to) ?? []), { id, name: runners!.name }]);
  }
  for (const [to, agents] of byRunner) {
    for (const { id } of agents) talk(id, to);
    notify(to, line(agents.map((a) => a.name), agents[0].id));
  }
}

/** The user hears the account ran out of usage: one popup, one entry in the panel, and the system's notification. */
function tellLimit(ids: string[]) {
  const nodes = nodesStore.getState().nodes;
  const first = limitOf(ids[0]);
  const names = ids.map((id) => nodeNameOf(nodes[id]) || "An agent");
  const t = messages(missionMessages);
  const title = t.limitTitle(first?.resets ?? null);
  const description = t.limitBody(names, limitHeld());
  showWaitToast("usage-limit", title, () => ids.some((id) => limitOf(id)), { description });
  recordNotification({ type: "question", kind: "warning", title, description, context: { workspaceId: nodes[ids[0]]?.workspaceId } });
  void import("@/shell/waitingAlert").then(({ alertStuck }) => alertStuck(ids[0], title, description)).catch(() => undefined);
}

/** The running missions' queues move again: what the limit held back starts. Imported late: the queue imports a lot. */
function pumpMissions() {
  for (const [fleetId, record] of Object.entries(nodesStore.getState().nodes)) {
    if (missionOf(record)?.state === "en_cours" && !isFleetClosed(fleetId)) void import("./queue").then(({ pumpQueue }) => pumpQueue(fleetId)).catch(() => undefined);
  }
}

/**
 * `found`, with the status line's reset for the account when the screen gave no time (a form not read, or none: a weekly
 * limit days away is the case the sessions never showed): the account's window is the same epoch Claude Code gave.
 */
function resetFrom(nodeId: string, found: LimitScreen, now: number): LimitScreen {
  if (found.until !== null) return found;
  const state = usageStore.getState();
  const limits = state.accountLimits[state.nodeAccounts[nodeId]?.account ?? ""];
  const window = /5-hour|session/i.test(found.name) ? limits?.fiveHour : /week/i.test(found.name) ? limits?.sevenDay : undefined;
  // Only a window that is full, and resets ahead: another reading is another limit's.
  if (!window?.resetsAt || window.resetsAt <= now || window.usedPercent < 100) return found;
  return { ...found, until: window.resetsAt, resets: found.resets ?? formatClock(window.resetsAt, now) };
}

/**
 * Every idle agent's screen is read for the usage limit, and the limit is held and lifted as it says. The limit is the
 * account's: the first agent to show it tells its runner (once) and the user (once, however many follow), and while any
 * agent shows it with a reset time no mission starts a new agent (`@/usage/limit`, read by the queue). The reset is read
 * once, at the hit: a screen keeps its words long after, and its time of day would be next day's. At the reset (a minute
 * past, for Claude's own continuing) the agents still idle at it are told to their runners, and the queues move.
 * An agent that went on (its screen no longer shows the limit) is let go at its own look; a stop with no limit text is
 * `checkSpawned`'s and the members' as before.
 */
function checkLimits(now: number) {
  const wasHeld = limitHeld();
  const fresh: string[] = [];
  const resume: string[] = [];
  for (const id of Object.keys(nodesStore.getState().nodes)) {
    const idle = idleSince(id);
    if (idle === null) continue;
    const found = readLimitScreen(shownText(id, LIMIT_LINES), idle);
    if (!found) {
      dropLimit(id);
      clearLifted(id);
      continue;
    }
    // The same hit read again (it hit again at the reset it had): the reset was read once, at the first hit.
    const known = limitOf(id);
    if (known) {
      if (known.line !== found.line) holdLimit(id, { ...resetFrom(id, found, now), since: idle });
      continue;
    }
    if (liftedOf(id)?.line === found.line) continue;
    const limit = resetFrom(id, found, now);
    if (limit.until !== null && now >= limit.until + LIMIT_GRACE_MS) {
      // Over before dummyPlane looked (it was closed, the machine slept): only the agent's resuming is left to say.
      markLifted(id, limit.line, now);
      resume.push(id);
      continue;
    }
    holdLimit(id, { ...limit, since: idle });
    fresh.push(id);
  }
  for (const [id, limit] of limitedNodes()) {
    if (limit.until === null) {
      // No time on its screen: nothing to wait for, kept only until its agent is gone.
      if (!isRunning(id) || isClosedNode(id)) dropLimit(id);
      continue;
    }
    if (now < limit.until + LIMIT_GRACE_MS) continue;
    // Still idle at it, its screen the same: to be resumed. At work again, or past it: Claude continued by itself.
    if (idleSince(id) !== null && readLimitScreen(shownText(id, LIMIT_LINES), limit.since)?.line === limit.line) resume.push(id);
    dropLimit(id);
    markLifted(id, limit.line, now);
  }
  const lines = messages(agentMessages).spawn;
  if (fresh.length > 0) {
    tellRunners(fresh, (names, first) => lines.limitHit(names, limitOf(first)?.name ?? "", limitOf(first)?.resets ?? null));
    // Once for the account: an agent that hits the limit already held is the same limit.
    if (!wasHeld) tellLimit(fresh);
  }
  if (resume.length > 0) tellRunners(resume, (names) => lines.limitReset(names));
  if (wasHeld && !limitHeld()) pumpMissions();
}

/** One look at every running mission and every sub-agent outside one: who sits still, and who has to hear it. It never stops nor types into an agent but by `notify`. */
export function checkStalls(now = Date.now()) {
  checkLimits(now);
  const seen = new Set<string>();
  for (const [fleetId, record] of Object.entries(nodesStore.getState().nodes)) {
    const mission = missionOf(record);
    if (mission?.state !== "en_cours" || isFleetClosed(fleetId)) continue;
    checkLeaders(fleetId, mission, now, seen);
    for (const member of mission.members) if (open(member)) checkMember(fleetId, member, now, seen);
    checkRunner(fleetId, mission, now, seen);
  }
  checkSpawned(now, seen);
  checkUnheard(now);
  // A stall over (its agent works, reported or went) is forgotten: the next one is told.
  for (const key of [...told.keys()]) if (!seen.has(key)) told.delete(key);
}
