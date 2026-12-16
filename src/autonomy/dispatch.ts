import { logInfo } from "@/app/log";
import { answersDialogs } from "@/agents/capabilities";
import { dialogText, heldByDialog, pendingDialog } from "@/agents/dialogs";
import { readDialog } from "@/agents/parentControl";
import { messages } from "@/i18n";
import { deciderMessages } from "@/mcp/deciderMessages";
import { oneLine } from "@/mission/mission";
import { memberOf } from "@/mission/store";
import { freshText } from "@/nodes/terminal/registry";
import { agentActivityStore, type AgentActivity } from "@/store/agentActivity";
import { nodeNameOf, nodesStore, sessionOf, terminalOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { handOver, installDeciderWires, isAutonomous } from "./decider";
import { askedAtTurnEnd } from "./turnQuestion";

/**
 * Hands the waits of autonomous agents to their workspace's Decider (`./decider`), installed at boot beside the waiting
 * alerts. Two kinds of wait:
 * - a dialog an autonomous agent starts waiting on, read on its screen once it is drawn: a guard's prompt, a login, a
 *   folder to trust and what holds its session from opening (its CLI's own setup) stay the user's and are not handed
 *   over; going on without a project's new MCP servers is;
 * - a question it asked at the end of a turn, read on its screen once the turn has ended (an idle that lasts). Not a
 *   sub-agent's nor a mission member's: what they end on is for their parent or their Manager.
 * Each wait is handed over once, and dropped if it ends before the Decider gets it (the user answered). The waiting
 * notice, the chip and the notifications still show it meanwhile: the user may answer first.
 */

/** After the wait begins, how long its dialog has to be drawn before its screen is read: hooks tell before the screen shows. */
export const DIALOG_SETTLE_MS = 1500;
/** How long an idle lasts before the turn counts as over (`@/shell/finishAlert`'s rule): a pause of an agent at work is no end. */
export const TURN_SETTLE_MS = 5000;
/**
 * How many questions of the end of a turn one agent hands over within TURN_WINDOW_MS: a Decider's answer starts a turn
 * that may end on another question, and so on. Past it, the agent's questions are the user's until the window moves on.
 */
export const MAX_TURN_QUESTIONS = 5;
export const TURN_WINDOW_MS = 30 * 60_000;

const t = () => messages(deciderMessages);

/** The waits handed over, by agent, kind and start: never twice. */
const handed = new Set<string>();
/** When each agent's questions of the end of a turn were handed over, for the cap. */
const turnTimes = new Map<string, number[]>();
/** Each agent's question of the end of a turn handed over and not answered yet: the idle it was asked in. */
const asked = new Map<string, number>();
/**
 * Agents whose permission request a Decider refused, and when: Claude Code stops the turn on a No and waits for what to
 * do instead, whatever its screen says. The rest it comes to next is handed back once, for one reply.
 */
const refusals = new Map<string, number>();
/** How long a refusal waits for the agent's rest: past it, a rest is no longer that refusal's. */
export const REFUSAL_WINDOW_MS = 15 * 60_000;
/** The reads programmed, by wait: one each. */
const timers = new Map<string, ReturnType<typeof setTimeout>>();

const activityOf = (nodeId: string): AgentActivity | undefined => agentActivityStore.getState().activities[nodeId];

/** The wait that began at `since` still stands: the same wait, of an agent still autonomous and running. */
const stillWaiting = (nodeId: string, since: number) => {
  const now = activityOf(nodeId);
  return now?.activity === "waiting" && now.since === since && isRunning(nodeId) && isAutonomous(nodeId);
};

/** The turn that ended at `since` is still the agent's last: nobody typed into it since. */
const stillAsking = (nodeId: string, since: number) => {
  const now = activityOf(nodeId);
  return now?.activity === "idle" && now.since === since && !now.left && isRunning(nodeId) && isAutonomous(nodeId);
};

const nameOf = (nodeId: string) => nodeNameOf(nodesStore.getState().nodes[nodeId]) || "An agent";

/** The question of the end of a turn handed over for `agentId` that a reply may still answer, as the idle it was asked in. */
export function askedQuestion(agentId: string): number | undefined {
  const since = asked.get(agentId);
  if (since === undefined) return undefined;
  if (stillAsking(agentId, since)) return since;
  asked.delete(agentId);
  return undefined;
}

/** The question of `agentId` is answered: a reply answers it once. */
export function answerQuestion(agentId: string) {
  asked.delete(agentId);
}

/** A Decider answered No to `agentId`'s request (`@/mcp/deciderTools`): its next rest is handed back, for one reply. */
export function noticeRefusal(agentId: string, now = Date.now()) {
  refusals.set(agentId, now);
}

/** Hands over the dialog `nodeId` began to wait on at `since`, unless it is the user's alone. */
function handDialog(nodeId: string, since: number) {
  const key = `dialog:${nodeId}:${since}`;
  if (handed.has(key) || !stillWaiting(nodeId, since)) return;
  const cli = sessionOf(nodesStore.getState().nodes[nodeId])?.agent;
  // Only the dialogs of a CLI whose screen dummyPlane reads (the capability table's `dialogs`).
  if (!cli || !answersDialogs(cli)) return;
  const read = readDialog(freshText(nodeId, 50), cli);
  const pending = pendingDialog(nodeId);
  const kind = read?.dialog.kind ?? pending?.kind;
  if (!kind || read?.guard || kind === "login" || kind === "trust") return;
  // Held from opening, it asks about its CLI's own setup: the user's, but for going on without new MCP servers.
  if (heldByDialog(nodeId) && kind !== "mcp") return;
  handed.add(key);
  const what = oneLine(dialogText(pending) ?? t().kinds[kind] ?? kind);
  logInfo(`autonomy: ${nodeId}'s ${kind} handed to the Decider`);
  handOver(nodeId, t().waiting(nameOf(nodeId), what), () => stillWaiting(nodeId, since));
}

/**
 * Hands over the question `nodeId` ended its turn on at `since`, if it asks one; or, after a Decider's No to its request,
 * the rest that No brought it to, whatever its screen says: the Decider tells it what to do instead.
 */
function handTurn(nodeId: string, since: number, now = Date.now()) {
  const key = `turn:${nodeId}:${since}`;
  if (handed.has(key) || !stillAsking(nodeId, since)) return;
  const refusedAt = refusals.get(nodeId);
  const afterNo = refusedAt !== undefined && now - refusedAt < REFUSAL_WINDOW_MS;
  if (!afterNo) refusals.delete(nodeId);
  // A sub-agent's or a mission member's last words are for its parent or its Manager, which read its report; not a stop the Decider made.
  if (!afterNo && (terminalOf(nodesStore.getState().nodes[nodeId])?.spawnedBy || memberOf(nodeId))) return;
  const cli = sessionOf(nodesStore.getState().nodes[nodeId])?.agent;
  if (!cli) return;
  const words = afterNo ? null : askedAtTurnEnd(freshText(nodeId, 80), cli);
  if (!afterNo && !words) return;
  const recent = (turnTimes.get(nodeId) ?? []).filter((at) => now - at < TURN_WINDOW_MS);
  if (recent.length >= MAX_TURN_QUESTIONS) {
    logInfo(`autonomy: ${nodeId} asked ${recent.length} questions in a row; this one stays the user's`);
    return;
  }
  handed.add(key);
  refusals.delete(nodeId);
  turnTimes.set(nodeId, [...recent, now]);
  asked.set(nodeId, since);
  const line = words ? t().asked(nameOf(nodeId), words.replace(/\s*\n\s*/g, " / ")) : t().stopped(nameOf(nodeId));
  handOver(nodeId, line, () => stillAsking(nodeId, since));
}

function schedule(key: string, ms: number, run: () => void) {
  if (timers.has(key)) return;
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key);
      run();
    }, ms),
  );
}

/** A dialog's read once it is drawn; a turn's once its idle lasted. */
const lookAtWait = (nodeId: string, since: number) => schedule(`dialog:${nodeId}:${since}`, DIALOG_SETTLE_MS, () => handDialog(nodeId, since));
const lookAtTurn = (nodeId: string, since: number) => schedule(`turn:${nodeId}:${since}`, TURN_SETTLE_MS, () => handTurn(nodeId, since));

/**
 * Starts handing over: the waits standing now (dummyPlane started while autonomous agents waited), each wait that
 * begins from now on, and an agent switched on while it waits or rests on a question, which applies at once. The
 * Decider's wires to its agents are kept from then on too (`installDeciderWires`).
 */
export function installAutonomy(): () => void {
  const offWires = installDeciderWires();
  for (const [nodeId, now] of Object.entries(agentActivityStore.getState().activities)) {
    if (now.activity === "waiting" && isAutonomous(nodeId)) lookAtWait(nodeId, now.since);
  }
  const offActivity = agentActivityStore.subscribe((state, previous) => {
    for (const [nodeId, now] of Object.entries(state.activities)) {
      const before = previous.activities[nodeId];
      if (now === before || now.activity === before?.activity || !isAutonomous(nodeId)) continue;
      if (now.activity === "waiting") lookAtWait(nodeId, now.since);
      // Out of work or a wait into rest: the turn ends, if the rest lasts. A session that just opened has no turn to end.
      else if (now.activity === "idle" && before) lookAtTurn(nodeId, now.since);
    }
  });
  const offNodes = nodesStore.subscribe((state, previous) => {
    if (state.nodes === previous.nodes) return;
    for (const [nodeId, record] of Object.entries(state.nodes)) {
      if (terminalOf(record)?.autonomous !== true || terminalOf(previous.nodes[nodeId])?.autonomous === true || !isAutonomous(nodeId)) continue;
      const now = activityOf(nodeId);
      if (now?.activity === "waiting") lookAtWait(nodeId, now.since);
      else if (now?.activity === "idle" && !now.left) lookAtTurn(nodeId, now.since);
    }
  });
  return () => {
    offWires();
    offActivity();
    offNodes();
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  };
}

/** Forgets every wait handed over: for tests. */
export function resetDispatch() {
  handed.clear();
  turnTimes.clear();
  asked.clear();
  refusals.clear();
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
}
