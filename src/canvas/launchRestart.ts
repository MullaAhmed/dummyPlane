import { toast } from "sonner";
import { createStore, useStore } from "zustand";
import { isAgentCli } from "@/agents/capabilities";
import { messages } from "@/i18n";
import { sameFolder } from "@/nodes/terminal/folder";
import { hasUnsentInput } from "@/nodes/terminal/draft";
import { canResume, launchSettingsOf, newConversation, sameLaunch } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodeNameOf, nodesStore, sessionOf, updateSession, useNodes } from "@/store/nodes";
import { isRestarting, isRunning, terminalStatusStore } from "@/store/terminalStatus";
import { usageStore } from "@/usage/usageStore";
import { restartByHand } from "@/nodes/terminal/restartByHand";
import { applyChoicesAtRest } from "@/engine/together/rechoose";
import { liveRun, restartTerminal } from "./folderMove";
import { canvasMessages } from "./messages";
import { startedChoiceDiffers } from "./startedChoice";

/**
 * A launch setting changed in a running terminal's Edit panel restarts it on the new one, with no click, its
 * conversation resumed (`restartTerminal`). The rule:
 * - several changes in a row make one restart: a row's change (model, effort, permission, shell, preset, command)
 *   restarts it once the panel has been quiet for `QUIET_MS`; a list's switch (skills, plugins, MCP servers,
 *   subagents) waits for the panel to fold, so reading down a list is not one restart per click. A fold restarts at
 *   once whatever waits;
 * - while its agent is at work (`agentActivityStore`, the app's own reading), it waits until the agent is no longer
 *   working, and so it does while its prompt holds text the user typed and has not sent (`hasUnsentInput`): a restart
 *   would lose it. An idle agent, or one waiting for an answer, restarts at once;
 * - an agent that started a moment ago is left to finish starting first (`SETTLE_MS`): Claude Code counts a session
 *   killed that early as a start that failed, starts the next one on its classic renderer and, after a few, turns its
 *   fullscreen one off for good. Changes made meanwhile make one restart, when it has started;
 * - a change undone back to what it runs with, a stop, or a restart made otherwise drops it;
 * - only a restart that loses nothing goes by itself: a plain shell or a one-shot command starts with the setting next
 *   time, a folder move keeps its own offer (the Folder row's), and an agent whose restart would start a new
 *   conversation (another account, a CLI that cannot resume, a conversation it has no id of) keeps "Restart now",
 *   with a line that says so. A mission's or a Fleet's terminal follows the same rule.
 * Only a change made in the panel starts it (`launchEdited`): a setting that differs for any other reason (a preset
 * edited in Settings) keeps the offer.
 */
export const QUIET_MS = 2000;
/** While a restart waits: how often unsent text, which no store holds, is read again. */
const RECHECK_MS = 3000;
/**
 * How long an agent is left to start before a restart by itself may stop it. Seen in the app on Claude Code 2.1.345:
 * one stopped 10 s after its start was counted a failed start (the next one opened on the classic renderer), one
 * stopped after 13 s was not.
 */
export const SETTLE_MS = 20_000;

/** What a restart waits for: the panel's quiet (`soon`), its fold (a list's change), its agent's start, or its agent's work. */
export type AutoRestart = "soon" | "fold" | "afterStart" | "afterWork";

const restartsStore = createStore<Record<string, AutoRestart>>()(() => ({}));
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** When this rule last restarted each terminal: the start of the session it runs, for a CLI that reports none. */
const fired = new Map<string, number>();
const rechecks = new Map<string, ReturnType<typeof setInterval>>();
const watches = new Map<string, () => void>();

const toastId = (nodeId: string) => `launch-restart:${nodeId}`;
const sessionNow = (nodeId: string) => sessionOf(nodesStore.getState().nodes[nodeId]);

/**
 * Before the panel's first change to a running terminal with no record of its start (`launched`, kept since it has
 * one: a process started by an older build): what is stored is what it runs, so that the change shows.
 */
export function keepStartedLaunch(nodeId: string, before: TerminalPayload) {
  // A chat has no launch of its own to keep: what it would set apart offers a process's restart it has none of.
  if (before.engine) return;
  if (isRunning(nodeId) && !before.launched) updateSession(nodeId, { launched: launchSettingsOf(before) });
}

/**
 * Another Claude account: a new conversation, as another folder is (Claude keeps each one with its account). A running
 * terminal keeps the conversation it runs aside with its launch (`launched.sessionId`), and a change back to the account
 * it runs on takes it again: an undo leaves nothing new. The patch, and whether a new conversation comes of it.
 */
export function accountChange(payload: TerminalPayload, accountId: string | undefined, running: boolean): { patch: Partial<TerminalPayload>; fresh: boolean } {
  const runs = running ? payload.launched : undefined;
  const onRunning = (id: string | undefined) => runs !== undefined && (id ?? "") === runs.accountId && sameFolder(payload.cwd, runs.cwd);
  if (runs?.sessionId && onRunning(accountId)) return { patch: { accountId, sessionId: runs.sessionId }, fresh: false };
  const aside = runs && payload.sessionId && onRunning(payload.accountId) ? { launched: { ...runs, sessionId: payload.sessionId } } : {};
  return { patch: { accountId, ...newConversation("claude"), ...aside }, fresh: true };
}

/** Whether the running terminal's next launch reads other settings than its process started with, its lists included. */
export function launchDiffers(nodeId: string): boolean {
  const session = sessionNow(nodeId);
  // A chat's process is the engine's: no launch of its own to tell apart from its settings.
  if (!session || session.engine || !isRunning(nodeId)) return false;
  const { launched } = session;
  return (launched !== undefined && !sameLaunch(launched, launchSettingsOf(session))) || startedChoiceDiffers(nodeId, session.extensions, session.extras);
}

/** Whether its restart would start its agent on a new conversation: another account, or none it can take up. */
export function startsAnew(session: TerminalPayload): boolean {
  if (!isAgentCli(session.agent)) return false;
  const { launched } = session;
  if (launched && launched.accountId !== launchSettingsOf(session).accountId) return true;
  return !canResume(session);
}

/**
 * Whether a restart may go with no click: it loses nothing. Not a plain shell or a one-shot command (they start with the
 * setting next time), not a folder move (its own offer), not an agent the user started by hand in its shell (`fromShell`,
 * or a Claude whose status line names another folder or conversation than the terminal's: a `claude` typed after a
 * `cd`, after the agent left, or a `--continue`), whose restart would not take up what runs, not a new conversation
 * (`startsAnew`).
 */
function restartsByItself(nodeId: string, session: TerminalPayload): boolean {
  if (session.agent === "shell" || session.oneShot || session.fromShell) return false;
  if (session.launched && !sameFolder(session.launched.cwd, session.cwd)) return false;
  const run = session.agent === "claude" ? liveRun(nodeId) : undefined;
  if (run?.folder && !sameFolder(run.folder, session.cwd)) return false;
  if (run?.sessionId && session.sessionId && run.sessionId !== session.sessionId) return false;
  return !startsAnew(session);
}

/** A restart still to make: the setting differs and its restart may go by itself. */
function stillDue(nodeId: string): TerminalPayload | undefined {
  const session = sessionNow(nodeId);
  return session && launchDiffers(nodeId) && restartsByItself(nodeId, session) ? session : undefined;
}

/**
 * Not to be restarted now: at work (Rust's reading of its activity, raw, as what acts on a terminal reads it; an agent
 * that left is not), or with text typed in its prompt and not sent.
 */
function busy(nodeId: string): boolean {
  const activity = agentActivityStore.getState().activities[nodeId];
  return (activity?.activity === "working" && !activity.left) || hasUnsentInput(nodeId);
}

/**
 * How long the terminal's agent still has to finish starting, 0 once it has: counted from its last start, which
 * Claude's launch dates (`markLaunch`) and this rule's own restart does for any CLI. A session whose start nobody
 * dated (it ran before the app's window loaded) started long ago.
 */
function settling(nodeId: string): number {
  const started = Math.max(usageStore.getState().launchedAt[nodeId] ?? 0, fired.get(nodeId) ?? 0);
  return Math.max(0, started + SETTLE_MS - Date.now());
}

function setState(nodeId: string, state: AutoRestart) {
  if (restartsStore.getState()[nodeId] !== state) restartsStore.setState({ [nodeId]: state });
}

function clearTimer(nodeId: string) {
  const timer = timers.get(nodeId);
  if (timer !== undefined) clearTimeout(timer);
  timers.delete(nodeId);
}

function startQuiet(nodeId: string) {
  clearTimer(nodeId);
  timers.set(nodeId, setTimeout(() => due(nodeId), QUIET_MS));
  setState(nodeId, "soon");
}

/** While a restart waits: an undo, a stop, a restart made otherwise, or the agent's turn ending is seen at once. */
function watch(nodeId: string) {
  if (watches.has(nodeId)) return;
  const check = () => changed(nodeId);
  const stops = [nodesStore.subscribe(check), terminalStatusStore.subscribe(check), agentActivityStore.subscribe(check)];
  watches.set(nodeId, () => stops.forEach((stop) => stop()));
}

/** Nothing waits for the terminal's restart any more: its timers, its watch and its state go. True when something did. */
function drop(nodeId: string): boolean {
  const had = nodeId in restartsStore.getState();
  clearTimer(nodeId);
  clearInterval(rechecks.get(nodeId));
  rechecks.delete(nodeId);
  watches.get(nodeId)?.();
  watches.delete(nodeId);
  if (had) restartsStore.setState(Object.fromEntries(Object.entries(restartsStore.getState()).filter(([id]) => id !== nodeId)), true);
  return had;
}

/** No restart waits for the terminal any more; its waiting toast goes with it. */
export function cancelLaunchRestart(nodeId: string) {
  if (drop(nodeId)) toast.dismiss(toastId(nodeId));
}

function changed(nodeId: string) {
  // A restart under way reads the store as it was asked: once it has started, what is left is seen again.
  if (isRestarting(nodeId)) return;
  const session = stillDue(nodeId);
  if (!session) return cancelLaunchRestart(nodeId);
  if (restartsStore.getState()[nodeId] === "afterWork" && !busy(nodeId)) fire(nodeId, session);
}

/** The quiet is over, or the panel folded: restart now, unless its agent works. */
function due(nodeId: string) {
  clearTimer(nodeId);
  // Another restart is under way (its process may be down meanwhile): the quiet starts again, and what it left is
  // restarted after it.
  if (isRestarting(nodeId)) return startQuiet(nodeId);
  const session = stillDue(nodeId);
  if (!session) return cancelLaunchRestart(nodeId);
  // Still starting: it is asked again once it has, and what changed meanwhile goes with that one restart.
  const wait = settling(nodeId);
  if (wait > 0) {
    timers.set(nodeId, setTimeout(() => due(nodeId), wait));
    return setState(nodeId, "afterStart");
  }
  if (!busy(nodeId)) return fire(nodeId, session);
  setState(nodeId, "afterWork");
  if (!rechecks.has(nodeId)) rechecks.set(nodeId, setInterval(() => changed(nodeId), RECHECK_MS));
  const t = messages(canvasMessages).selection;
  toast.info(t.restartAfterWork(nameOf(nodeId, session)), {
    id: toastId(nodeId),
    action: {
      label: t.restartNow,
      onClick: (event) => {
        // The restart takes the toast away: given up at the question, what waits still waits.
        event.preventDefault();
        void restartNow(nodeId);
      },
    },
  });
}

function nameOf(nodeId: string, session: TerminalPayload): string {
  return nodeNameOf(nodesStore.getState().nodes[nodeId]) || session.title;
}

function fire(nodeId: string, session: TerminalPayload) {
  // Its toast, if it waited, is replaced under the same id rather than dismissed: the new one is the only word left.
  drop(nodeId);
  fired.set(nodeId, Date.now());
  toast.info(messages(canvasMessages).selection.restartingWith(nameOf(nodeId, session)), { id: toastId(nodeId) });
  restartTerminal(nodeId);
}

/**
 * After the panel changed a launch setting (`row`) or a list's switch (`list`) of `nodeId`: a running terminal on which
 * the change makes a difference restarts on it, by the rule above. One the change makes no difference to (undone, or
 * stopped) has nothing waiting any more.
 */
export function launchEdited(nodeId: string, by: "row" | "list" = "row") {
  // A chat has no process to restart: its agent takes the card's new choices with a new kit, once it rests.
  if (sessionNow(nodeId)?.engine) return applyChoicesAtRest(nodeId);
  if (!isRestarting(nodeId) && !stillDue(nodeId)) return cancelLaunchRestart(nodeId);
  watch(nodeId);
  const state = restartsStore.getState()[nodeId];
  // Waiting for its agent already: this change goes with that restart.
  if (state === "afterWork") return;
  // Waiting for its agent's start: with that restart too, which still leaves a row's change its quiet moment.
  if (state === "afterStart") {
    if (by === "row") {
      clearTimer(nodeId);
      timers.set(nodeId, setTimeout(() => due(nodeId), Math.max(settling(nodeId), QUIET_MS)));
    }
    return;
  }
  if (by === "list") {
    if (state === undefined) setState(nodeId, "fold");
    return;
  }
  startQuiet(nodeId);
}

/** The panel folds, or shows another terminal: what waits for the quiet or the fold restarts now (or once the agent is done). */
export function flushLaunchRestart(nodeId: string) {
  const state = restartsStore.getState()[nodeId];
  if (state === "soon" || state === "fold") due(nodeId);
}

/**
 * Whether a running agent can restart this moment and lose nothing: its conversation is taken up again, it has finished
 * starting, it is not at work and its prompt holds no unsent text. For a change outside its own settings, which nothing
 * restarts it for by itself (its CLI's plugins, `@/plugins/pluginRestart`).
 */
export function canRestartNow(nodeId: string): boolean {
  const session = sessionNow(nodeId);
  return session !== undefined && isRunning(nodeId) && !isRestarting(nodeId) && restartsByItself(nodeId, session) && settling(nodeId) === 0 && !busy(nodeId);
}

/**
 * "Restart now", the user's press: asked about the project's setup first, then at once, and nothing left waiting.
 * `ifIdle`: not one that went to work while the question stood. `asked`: that question was put already, for several.
 */
export function restartNow(nodeId: string, { ifIdle = false, asked = false } = {}) {
  // A chat is never relaunched as a process: its agent takes its card's choices with a new kit, now if it rests.
  if (sessionNow(nodeId)?.engine) return applyChoicesAtRest(nodeId, undefined, 0);
  const start = () => {
    if (ifIdle && !canRestartNow(nodeId)) return;
    cancelLaunchRestart(nodeId);
    restartTerminal(nodeId);
  };
  return restartByHand(nodeId, start, { asked });
}

/** What waits for the terminal's restart, if anything. */
export function useAutoRestart(nodeId: string): AutoRestart | undefined {
  return useStore(restartsStore, (s) => s[nodeId]);
}

/**
 * The line beside "Restart now" while a running terminal runs on other settings than those stored: when it restarts by
 * itself, else why it waits for the click (`fallback`, or a new conversation to come).
 */
export function useRestartLine(nodeId: string, fallback: string): string {
  const t = messages(canvasMessages).selection;
  const auto = useAutoRestart(nodeId);
  const fresh = useNodes((s) => {
    const session = sessionOf(s.nodes[nodeId]);
    return session !== undefined && startsAnew(session);
  });
  if (auto === "soon") return t.restartSoon;
  if (auto === "fold") return t.restartOnFold;
  if (auto === "afterStart") return t.restartAfterStart;
  if (auto === "afterWork") return t.restartWhenDone;
  return fresh ? t.restartStartsAnew : fallback;
}

/** For tests: nothing waits, no timer runs. */
export function resetLaunchRestarts() {
  for (const nodeId of [...Object.keys(restartsStore.getState()), ...timers.keys(), ...watches.keys(), ...rechecks.keys()]) cancelLaunchRestart(nodeId);
  restartsStore.setState({}, true);
  fired.clear();
}
