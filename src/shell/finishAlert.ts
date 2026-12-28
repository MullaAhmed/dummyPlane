import { getCurrentWindow } from "@/host";
import { createElement } from "react";
import { toast } from "sonner";
import { finishAlertsStore } from "@/app/finishAlertsSetting";
import { notifyPerson } from "@/app/osNotify";
import { askedWords } from "@/agents/asksPerson";
import { knownNode, knownNodes } from "@/agents/canvasAgents";
import { onFinish, type FinishSignal } from "@/agents/finishes";
import { plainError } from "@/chat/plainError";
import { chatMessages } from "@/chat/messages";
import { hasSpawnedAtWork } from "@/agents/spawnFamily";
import { MAX_SUMMARY, summaryLine } from "@/agents/summaryLine";
import { anyAgent, type OpenAgent } from "@/agents/waitingAgents";
import { otherProjectName } from "@/agents/waitingElsewhere";
import { activeTerminalStore } from "@/canvas/activeTerminal";
import { nodeInSight } from "@/canvas/arrive";
import { terminalWithKeyboard } from "@/canvas/keyboardFocus";
import { messages } from "@/i18n";
import { deciderTakesTurn } from "@/autonomy/dispatch";
import { agentActivityStore, type AgentActivity } from "@/store/agentActivity";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { textQuestionsStore } from "@/store/textQuestions";
import { fleetDecisionsStore } from "@/store/fleetDecisions";
import { isManagerRecord, nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { askAnswered, askIfAsked } from "./askedAlert";
import { shellMessages } from "./messages";
import { bodyIn, inMission } from "./waitingAlert";
import { newsUnread, trackQuestionToast } from "@/mission/missionToasts";
import { recordNotification, type ToastKind } from "@/notifications/capture";
import { NewsMark } from "@/notifications/NewsMark";
import { reachAgent } from "@/notifications/reachAgent";

/**
 * A turn alerts when the agent worked this long in it, waits for the user left
 * out: a quick answer is read where it was asked, a real piece of work is what
 * the user went elsewhere during.
 */
export const MIN_WORK_MS = 20_000;
/**
 * How long an idle must last to end the turn. Without hooks (Codex, Gemini's
 * output, a hooked agent right after an answer) 1.5 s of quiet reads as idle
 * though the agent is still at it: a turn that resumes within this goes on.
 */
export const SETTLE_MS = 5_000;
/** The summary line an alert says, and its longest (`@/agents/summaryLine`). */
export { MAX_SUMMARY, summaryLine };

type State = FinishSignal["state"] | "finished" | "interrupted";

interface Turn {
  /** Time spent working in it, in ms: waiting for the user does not count. */
  worked: number;
  /** The report or mission's end that already alerted for it: its end says nothing more, nor the same report again. */
  told?: string;
  /**
   * It went idle with its task still going (`stillAtWork`): the turn that the
   * news of its sub-agents or its mission wakes it for goes on with this one,
   * so a short wrap-up after long work still alerts.
   */
  held: boolean;
  /** Seen out of idle: a chat only read back as failed (at app start) has no turn to tell of. */
  ran?: boolean;
  /** The idle that may end it, confirmed after SETTLE_MS. */
  settling?: ReturnType<typeof setTimeout>;
}

/** The turn under way of each agent: from leaving idle to an idle that lasts. */
const turns = new Map<string, Turn>();

const warn = (error: unknown) => console.warn("finish alert failed", error);

/**
 * Who alerts: what the user launched, and the Fleet. A sub-agent opened with
 * spawn_agent reports to its parent; a plain shell's output is no agent's
 * work. A mission's team agents alert, as their questions do (the question
 * alert covers every agent); Claude's built-in subagents are no terminals.
 */
function isMainAgent(nodeId: string): boolean {
  const record = knownNode(nodeId);
  if (record?.kind === "fleet") return true;
  if (record?.kind !== "terminal" || record.payload.agent === "shell") return false;
  // A mission's Manager works for its Fleet: the mission's end alerts once, on the Fleet.
  if (isManagerRecord(record)) return false;
  // A Decider's turns are its answers, each told already (`@/autonomy`).
  if (record.payload.decider) return false;
  // A running mission's team agent is the Fleet's to hear: the mission's end alerts once.
  return !record.payload.spawnedBy && !inMission(nodeId);
}

/**
 * Its turn ended but its task goes on: a Fleet whose mission runs (its end
 * alerts) or that waits on the user's decision (the wait alerts), an agent
 * whose sub-agents still work (their reports wake it). A
 * sub-agent gone idle without reporting holds nobody: nothing will wake its
 * parent, and a report made before a reload is forgotten with it.
 */
function stillAtWork(nodeId: string): boolean {
  const record = knownNode(nodeId);
  if (record?.kind === "fleet" && record.payload.mission?.state === "en_cours") return true;
  // A Fleet whose turn ended on a decision for the user (a plan's go-ahead, Land): the wait tells it (`./waitingAlert`).
  if (fleetDecisionsStore.getState().decisions[nodeId]) return true;
  const { activities } = agentActivityStore.getState();
  if (nodesStore.getState().nodes[nodeId]) return hasSpawnedAtWork(nodeId, (id) => activities[id]?.activity !== "idle");
  // Its canvas was not read, nor were its sub-agents: their activity alone says whether they work.
  return Object.entries(knownNodes()).some(([id, one]) => one.kind === "terminal" && one.payload.spawnedBy === nodeId && activities[id] !== undefined && activities[id].activity !== "idle");
}

/** The keyboard is in it: an xterm's textarea, or a fleet's field. */
function keyboardIn(): string | null {
  return terminalWithKeyboard() ?? document.activeElement?.closest("[data-fleet]")?.getAttribute("data-fleet") ?? null;
}

/** In the window, the user sees it: its canvas is on screen and it is the active terminal, has the keyboard or shows. */
function lookingAt(agent: OpenAgent): boolean {
  if (projectsStore.getState().view !== "project" || agent.workspaceId !== workspacesStore.getState().activeId) return false;
  return activeTerminalStore.getState().id === agent.id || keyboardIn() === agent.id || nodeInSight(agent.id);
}

/**
 * The tone a finish shows in, in the panel: a report's own. A turn that ended without one is Ready, which is no success:
 * neutral, and its row takes the resting ring, never the check a reported Done wears.
 */
const FINISH_KINDS: Record<State, ToastKind> = { done: "success", finished: "plain", blocked: "warning", failed: "error", interrupted: "warning" };

/** What calls the person back: the taskbar flashes, and the toast stays until they came to the agent. */
const CALLS: ReadonlySet<State> = new Set<State>(["blocked", "failed", "interrupted"]);

/**
 * Tells that a main agent finished. Window not focused: a Windows notification
 * (the question alert's rule, and its "Windows notifications" setting), whose
 * click comes back to the agent (`./waitingAlert`). Window focused: a notice
 * with Show, unless the user is looking at the agent. The view never moves on
 * its own: a finish asks nothing of the user. Whichever way it goes, the panel
 * keeps it, with the toast's words, read already when the user was looking at the agent. An agent of a project not
 * on screen is told too, its project named (the panel names it on its own).
 * `held`: the agent goes on only once the person says so (the safety check stopped it). It is told of any agent, a
 * sub-agent too, and however the finish switch stands.
 */
async function alert(nodeId: string, state: State, summary: string, { asks = false, held = false } = {}) {
  // A question the Decider gave back is the person's however the finish switch stands: it calls them back.
  if (!held && ((!asks && !finishAlertsStore.getState().enabled) || !isMainAgent(nodeId))) return;
  const agent = anyAgent(nodeId);
  if (!agent) return;
  const t = messages(shellMessages).finishAlert;
  const n = messages(shellMessages).notification;
  const title = n.title(agent.name, asks ? n.asks : t.states[state]);
  // What it said, or a mission's end: a turn over says nothing more than "Ready" in its title, which is not said twice.
  // A question, its first words only.
  const said = asks ? askedWords(summary) || n.question : summaryLine(summary) || (agent.kind === "fleet" && state !== "finished" ? t.missionOver : "");
  const focused = await getCurrentWindow()
    .isFocused()
    .catch(() => true);
  const looking = focused && lookingAt(agent);
  recordNotification({ type: asks ? "question" : "finished", kind: asks ? "info" : FINISH_KINDS[state], title, description: said, context: { nodeId: agent.id, workspaceId: agent.workspaceId }, read: looking });
  if (!focused) {
    // Windows shows a title and a body: the fixed line stays there, where nothing else is under the title. A blocked or
    // failed report, work cut off, or a question, calls the person back: the taskbar flashes too.
    const calls = asks || CALLS.has(state);
    void notifyPerson({ tag: `${asks ? "ask" : "finish"}:${nodeId}:${Date.now()}`, nodeId, title, body: bodyIn(agent.workspaceId, said || t.turnOver), calls, finished: !asks });
    return;
  }
  if (looking) return;
  const project = otherProjectName(agent.workspaceId);
  const description = project === null ? said : said ? messages(shellMessages).notification.elsewhere(project, said) : project;
  // One toast for each agent, its latest word: six turns are not six toasts. Blocked, failed or cut off, it stays until the user came to the agent.
  const id = `finish:${nodeId}`;
  const needsUser = asks || CALLS.has(state);
  if (needsUser) trackQuestionToast(id, newsUnread(nodeId));
  toast(title, {
    id,
    // Given even when there is none: sonner merges a toast into the one it replaces, which would keep the last one's.
    description: description || undefined,
    icon: createElement(NewsMark, { type: "finished", kind: FINISH_KINDS[state] }),
    action: { label: t.show, onClick: () => void reachAgent(agent).catch(warn) },
    duration: needsUser ? Infinity : undefined,
    closeButton: needsUser,
    // Two lines of what it said are enough to know it: the rest is in the agent, one press away.
    classNames: { description: "line-clamp-2!" },
  });
}

function drop(nodeId: string) {
  clearTimeout(turns.get(nodeId)?.settling);
  turns.delete(nodeId);
  askAnswered(nodeId);
}

/**
 * An idle that lasted: the turn is over, and alerts if it was real work nothing
 * told yet. One that only waits for its sub-agents or its mission is held.
 */
function settle(nodeId: string) {
  const turn = turns.get(nodeId);
  if (!turn) return;
  turn.settling = undefined;
  const activity = agentActivityStore.getState().activities[nodeId];
  if (activity?.activity !== "idle") return;
  // A turn that failed is that before all else: not "Ready", nor a question it asked before it broke, whatever it
  // worked and whoever answers for the person.
  if (activity.failed !== undefined) {
    turns.delete(nodeId);
    const reason = plainError(activity.failed)?.title ?? activity.failed;
    if (turn.told === undefined && turn.ran) void alert(nodeId, "failed", reason.trim() || messages(chatMessages).runFailed).catch(warn);
    return;
  }
  // Cut off: nothing finished and nothing asked. The person's own Stop is no news, nor is one whose asker is not known.
  if (activity.interrupted) {
    turns.delete(nodeId);
    const { stop } = activity;
    if (!turn.ran || stop === "person" || stop === "someone") return;
    const held = stop === "guard";
    if (held || turn.told === undefined) void alert(nodeId, "interrupted", messages(shellMessages).finishAlert.cut[stop ?? "nobody"], { held }).catch(warn);
    return;
  }
  // Its plan is ready: a wait, told as it began (`./waitingAlert`), whatever its last words ask.
  const planned = textQuestionsStore.getState().asks[nodeId]?.plan === true;
  if (planned && !deciderWaitsStore.getState().autonomous[nodeId]) {
    turns.delete(nodeId);
    return;
  }
  // A turn that ends on a question to the person calls them back, however short and even while its sub-agents work.
  // An autonomous agent's is the Decider's first (`deciderTakesTurn` below), told only if it goes back to them.
  if (turn.told === undefined && !deciderWaitsStore.getState().autonomous[nodeId] && askIfAsked(nodeId)) {
    turns.delete(nodeId);
    return;
  }
  if (turn.told === undefined && stillAtWork(nodeId)) {
    turn.held = true;
    return;
  }
  turns.delete(nodeId);
  // A question the Decider answers for the user (`@/autonomy/dispatch`): told only if it goes back to them (`installFinishAlerts`).
  if (deciderTakesTurn(nodeId)) return;
  if (!planned && turn.told === undefined && turn.worked >= MIN_WORK_MS) void alert(nodeId, "finished", "").catch(warn);
}

function changed(nodeId: string, before: AgentActivity | undefined, now: AgentActivity) {
  let turn = turns.get(nodeId);
  const pausing = turn?.settling !== undefined;
  clearTimeout(turn?.settling);
  if (turn) turn.settling = undefined;
  // Out of idle, not back from a pause nor woken from a held turn: a new turn.
  const starts = !pausing && (before === undefined || before.activity === "idle") && now.activity !== "idle";
  if (!turn || (starts && !turn.held)) turn = { worked: 0, held: false };
  turns.set(nodeId, turn);
  turn.ran ||= now.activity !== "idle" || (before !== undefined && before.activity !== "idle");
  if (before?.activity === "working") turn.worked += Math.max(0, now.since - before.since);
  if (now.activity === "idle") turn.settling = setTimeout(() => settle(nodeId), SETTLE_MS);
  // Out of idle: the person answered its question, or it went on by itself.
  else askAnswered(nodeId);
}

/** Its first message failed before any turn began, so its activity did not change: told as a turn that failed is, unless it goes through meanwhile. */
function neverStarted(nodeId: string) {
  const turn = turns.get(nodeId) ?? { worked: 0, held: false };
  clearTimeout(turn.settling);
  turns.set(nodeId, { ...turn, ran: true, settling: setTimeout(() => settle(nodeId), SETTLE_MS) });
}

/** A report or a mission's end: it alerts now, and the turn it ends says nothing more. The same report again says nothing. */
function finished({ nodeId, state, summary }: FinishSignal) {
  const turn = turns.get(nodeId) ?? { worked: 0, held: false };
  const told = `${state}\n${summary}`;
  if (turn.told === told) return;
  turn.told = told;
  // A Fleet whose Manager ended the mission while it rested: the "board is finished" line wakes it, and that
  // wrap-up goes on with this turn, which has alerted already.
  const record = nodesStore.getState().nodes[nodeId];
  if (record?.kind === "fleet" && (agentActivityStore.getState().activities[nodeId]?.activity ?? "idle") === "idle") turn.held = true;
  turns.set(nodeId, turn);
  void alert(nodeId, state, summary).catch(warn);
}

/**
 * Alerts when a main agent finishes: it reports (done, blocked, failed), its
 * Fleet ends the mission, its turn fails (its first message included) or is cut off by anything but the person's
 * Stop, or its turn ends after at least MIN_WORK_MS of work.
 * One alert per finish. Installed after the activity snapshot, so a reload
 * does not replay the turns already over. Off with "Alert when an agent finishes".
 * An autonomous agent's turn that ends on a question the Decider takes says
 * nothing; if the Decider leaves it to the user, it alerts then, with the
 * question's words (`@/store/deciderWaits` `turnsBack`), however short the turn.
 */
export function installFinishAlerts(): () => void {
  for (const nodeId of [...turns.keys()]) drop(nodeId);
  const unsubscribe = agentActivityStore.subscribe((state, previous) => {
    for (const nodeId of new Set([...Object.keys(previous.activities), ...Object.keys(state.activities)])) {
      const now = state.activities[nodeId];
      const before = previous.activities[nodeId];
      // Its process ended, or its agent exited back to the shell (`left`): no turn to finish, and a shell's output is no agent's work.
      if (!now || now.left) drop(nodeId);
      else if (now !== before && now.activity !== before?.activity) changed(nodeId, before, now);
      if (now?.unstarted && !before?.unstarted) neverStarted(nodeId);
    }
  });
  const unlisten = onFinish(finished);
  const unsubscribeDecider = deciderWaitsStore.subscribe((state, previous) => {
    if (state.turnsBack === previous.turnsBack) return;
    for (const [nodeId, back] of Object.entries(state.turnsBack)) {
      if (previous.turnsBack[nodeId]?.since !== back.since) void alert(nodeId, "finished", back.words, { asks: true }).catch(warn);
    }
  });
  return () => {
    unsubscribe();
    unlisten();
    unsubscribeDecider();
    for (const nodeId of [...turns.keys()]) drop(nodeId);
  };
}
