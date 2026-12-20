import { logInfo } from "@/app/log";
import { answersDialogs } from "@/agents/capabilities";
import { dialogText, heldByDialog, pendingDialog } from "@/agents/dialogs";
import { readDialog } from "@/agents/parentControl";
import { chatOf } from "@/engine/chatStore";
import { isEngineNode } from "@/engine/nodes";
import { asksNow } from "@/engine/together/asks";
import { chatDialog } from "@/engine/together/dialog";
import { messages } from "@/i18n";
import { deciderMessages } from "@/mcp/deciderMessages";
import { oneLine } from "@/mission/mission";
import { memberOf } from "@/mission/store";
import { freshText } from "@/nodes/terminal/registry";
import { agentActivityStore, type AgentActivity } from "@/store/agentActivity";
import { deciderWaitsStore, forgetWaits, releaseTurn, releaseWait, setAutonomous } from "@/store/deciderWaits";
import { nodeNameOf, nodesStore, sessionOf, terminalOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { handOver, installDeciderWatch, installDeciderWires, isAutonomous } from "./decider";
import { askedAtTurnEnd } from "./turnQuestion";

/**
 * Hands the waits of autonomous agents to their workspace's Decider (`./decider`), installed at boot beside the waiting
 * alerts. Two kinds of wait:
 * - a dialog an autonomous agent starts waiting on, read on its screen once it is drawn: a guard's prompt, a login, a
 *   folder to trust and what holds its session from opening (its CLI's own setup) stay the user's and are not handed
 *   over; going on without a project's new MCP servers is;
 * - a question it asked at the end of a turn, read on its screen once the turn has ended (an idle that lasts). Not a
 *   sub-agent's nor a mission member's: what they end on is for their parent or their Manager.
 * Each wait is handed over once, and dropped if it ends before the Decider gets it (the user answered).
 *
 * Meanwhile the user is spared it (`@/store/deciderWaits`): what speaks to them reads an autonomous agent's wait as at
 * work with the Decider, from its first moment (before its dialog is even read), so no notification, waiting notice,
 * chip or trip to the agent asks it of them. It goes back to them, and tells them then, when it is theirs alone (a
 * guard's prompt, a login, a folder to trust, its CLI's own setup, a CLI whose dialogs are not read), when the Decider
 * cannot be opened, ends its turn, waits or stops without having answered it (`./decider`), or after HOLD_CAP_MS. A
 * question of the end of a turn goes back the same way, to its finish alert (`@/shell/finishAlert`).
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
/**
 * The longest the Decider has a wait before it goes back to the user, from the wait's start: on 2026-12-17 the
 * Decider took 2 min 20 s, opening included, to decide one question (Fable at its highest effort reads the agent's
 * work first). Ten minutes leaves it room, and a Decider stuck behind the user's own typing in it a limit.
 */
export const HOLD_CAP_MS = 10 * 60_000;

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
/** Each agent's turn whose end is to be read (`lookAtTurn`): the idle it rests in. */
const turnsToRead = new Map<string, number>();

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

/** The wait `nodeId` began at `since` goes back to the user, if it still stands: what speaks to them tells it now. */
function giveBack(nodeId: string, since: number, why: string) {
  if (!stillWaiting(nodeId, since) || deciderWaitsStore.getState().released[nodeId] === since) return;
  logInfo(`autonomy: ${nodeId}'s wait handed back to the user (${why})`);
  releaseWait(nodeId, since);
}

/** The question `nodeId` ended its turn on at `since` goes back to the user, if it is still its last words. */
function giveTurnBack(nodeId: string, since: number, words: string, why: string) {
  if (!stillAsking(nodeId, since) || deciderWaitsStore.getState().turnsBack[nodeId]?.since === since) return;
  logInfo(`autonomy: ${nodeId}'s question handed back to the user (${why})`);
  asked.delete(nodeId);
  releaseTurn(nodeId, since, words);
}

/** What a dialog asks, as one line of plain text: the bars (`│`) Claude frames a question with left out, wherever they fall. */
const plainWhat = (text: string) => oneLine(text.replace(/[│┃]\s?/g, ""));

/** Hands over the dialog `nodeId` began to wait on at `since`, unless it is the user's alone: then it goes back to them. */
function handDialog(nodeId: string, since: number) {
  const key = `dialog:${nodeId}:${since}`;
  if (handed.has(key) || !stillWaiting(nodeId, since)) return;
  const cli = sessionOf(nodesStore.getState().nodes[nodeId])?.agent;
  // Only the dialogs of a CLI whose screen dummyPlane reads (the capability table's `dialogs`).
  if (!cli || !answersDialogs(cli)) return giveBack(nodeId, since, "unread");
  if (isEngineNode(nodeId)) return void handChat(nodeId, since, key);
  const read = readDialog(freshText(nodeId, 50), cli);
  const pending = pendingDialog(nodeId);
  const kind = read?.dialog.kind ?? pending?.kind;
  if (!kind || read?.guard || kind === "login" || kind === "trust") return giveBack(nodeId, since, read?.guard ? "guard" : (kind ?? "unread"));
  // Held from opening, it asks about its CLI's own setup: the user's, but for going on without new MCP servers.
  if (heldByDialog(nodeId) && kind !== "mcp") return giveBack(nodeId, since, "setup");
  handed.add(key);
  const what = plainWhat(dialogText(pending) ?? t().kinds[kind] ?? kind);
  logInfo(`autonomy: ${nodeId}'s ${kind} handed to the Decider`);
  handOver(
    nodeId,
    t().waiting(nameOf(nodeId), what),
    () => stillWaiting(nodeId, since),
    () => giveBack(nodeId, since, "not answered"),
  );
}

/**
 * `handDialog` for a chat: what it waits on read from the engine, under the same limits. A secret, a guard's prompt,
 * words not all there to read, an answer that takes typing or ticking: the user's.
 */
async function handChat(nodeId: string, since: number, key: string) {
  const now = await asksNow(nodeId).catch(() => null);
  if (handed.has(key) || !stillWaiting(nodeId, since)) return;
  const waiting = now && chatDialog(now.asked);
  if (!waiting) return giveBack(nodeId, since, "unread");
  const users = waiting.read.guard ? "guard" : waiting.users;
  if (users) return giveBack(nodeId, since, users);
  handed.add(key);
  const what = plainWhat(activityOf(nodeId)?.message ?? t().kinds[waiting.read.dialog.kind]);
  logInfo(`autonomy: ${nodeId}'s ${waiting.read.dialog.kind} handed to the Decider`);
  handOver(
    nodeId,
    t().waiting(nameOf(nodeId), what),
    () => stillWaiting(nodeId, since),
    () => giveBack(nodeId, since, "not answered"),
  );
}

/** What a chat's agent said last: a chat has no screen to read the end of a turn on. */
function lastReply(nodeId: string): string {
  const said = [...chatOf(nodeId).entries].reverse().find((entry) => entry.kind === "message" && entry.role === "assistant");
  return said?.kind === "message" ? said.text : "";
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
  // A dialog left on its screen is no question of the end of a turn: a reply would be typed into it.
  if (readDialog(freshText(nodeId, 50), cli)) return;
  const words = afterNo ? null : askedAtTurnEnd(isEngineNode(nodeId) ? lastReply(nodeId) : freshText(nodeId, 80), cli);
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
  const back = (why: string) => () => giveTurnBack(nodeId, since, words ?? "", why);
  handOver(nodeId, line, () => stillAsking(nodeId, since), back("not answered"));
  schedule(`turncap:${nodeId}:${since}`, HOLD_CAP_MS, back("time"));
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

/** A dialog's read once it is drawn, and its limit (HOLD_CAP_MS); a turn's once its idle lasted. */
function lookAtWait(nodeId: string, since: number) {
  schedule(`dialog:${nodeId}:${since}`, DIALOG_SETTLE_MS, () => handDialog(nodeId, since));
  schedule(`cap:${nodeId}:${since}`, HOLD_CAP_MS, () => giveBack(nodeId, since, "time"));
}
function lookAtTurn(nodeId: string, since: number) {
  turnsToRead.set(nodeId, since);
  schedule(`turn:${nodeId}:${since}`, TURN_SETTLE_MS, () => {
    if (turnsToRead.get(nodeId) === since) turnsToRead.delete(nodeId);
    handTurn(nodeId, since);
  });
}

/**
 * Whether the Decider has the question `nodeId` ended its turn on (`askedQuestion`), its end read now if its read is
 * still to come: the finish alert (`@/shell/finishAlert`) asks it once the same idle has lasted, and says nothing then.
 */
export function deciderTakesTurn(nodeId: string): boolean {
  const since = turnsToRead.get(nodeId);
  if (since !== undefined) {
    const key = `turn:${nodeId}:${since}`;
    clearTimeout(timers.get(key));
    timers.delete(key);
    turnsToRead.delete(nodeId);
    handTurn(nodeId, since);
  }
  return askedQuestion(nodeId) !== undefined;
}

/** The autonomous agents, as the nodes say (`@/store/deciderWaits`): what the person reading spares the user of. */
function syncAutonomous() {
  setAutonomous(Object.keys(nodesStore.getState().nodes).filter(isAutonomous));
}

/**
 * Starts handing over: the waits standing now (dummyPlane started while autonomous agents waited), each wait that
 * begins from now on, and an agent switched on while it waits or rests on a question, which applies at once. The
 * Decider's wires to its agents are kept from then on too (`installDeciderWires`).
 */
export function installAutonomy(): () => void {
  const offWires = installDeciderWires();
  const offWatch = installDeciderWatch();
  syncAutonomous();
  for (const [nodeId, now] of Object.entries(agentActivityStore.getState().activities)) {
    if (now.activity === "waiting" && isAutonomous(nodeId)) lookAtWait(nodeId, now.since);
  }
  const offActivity = agentActivityStore.subscribe((state, previous) => {
    for (const [nodeId, now] of Object.entries(state.activities)) {
      const before = previous.activities[nodeId];
      if (now === before) continue;
      // Out of the wait or the rest handed back: what was kept of it goes.
      if (before && (now.activity !== before.activity || now.since !== before.since)) forgetWaits(nodeId);
      // A wait right after another (a kept wait let go for its CLI's new one) is a new wait all the same.
      const newWait = now.activity === "waiting" && before?.activity === "waiting" && now.since !== before.since;
      if ((now.activity === before?.activity && !newWait) || !isAutonomous(nodeId)) continue;
      if (now.activity === "waiting") lookAtWait(nodeId, now.since);
      // Out of work or a wait into rest: the turn ends, if the rest lasts. A session that just opened has no turn to end.
      else if (now.activity === "idle" && before) lookAtTurn(nodeId, now.since);
    }
  });
  const offNodes = nodesStore.subscribe((state, previous) => {
    if (state.nodes === previous.nodes) return;
    syncAutonomous();
    for (const [nodeId, record] of Object.entries(state.nodes)) {
      if (terminalOf(record)?.autonomous !== true || terminalOf(previous.nodes[nodeId])?.autonomous === true || !isAutonomous(nodeId)) continue;
      const now = activityOf(nodeId);
      if (now?.activity === "waiting") lookAtWait(nodeId, now.since);
      else if (now?.activity === "idle" && !now.left) lookAtTurn(nodeId, now.since);
    }
  });
  return () => {
    offWires();
    offWatch();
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
  turnsToRead.clear();
  deciderWaitsStore.setState({ autonomous: {}, released: {}, turnsBack: {} });
}
