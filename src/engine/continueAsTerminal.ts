/**
 * A chat's terminal view (decision of 2026-12-22, D:/temp/round-2/terminal-decision): the same agent, its conversation
 * taken up by its CLI in a terminal, in place, on the same node, so its wires, group, cards, sub-agents, steps and note
 * stay. The mirror of "Continue as chat" (`./continueAsChat.ts`), whose aside branch brings it back.
 *
 * At rest only, and never two processes on one session: nothing is handed to it meanwhile, its thread is stopped and every
 * agent session of it detached, the session's record of a live process must clear (10 s at most: it took 7 s on t3 0.1.16,
 * probe P2), the thread then asks before it acts (`approval-required`), and only then does the node turn into a terminal
 * that resumes the session, checked once more just before. Its engine side is kept aside (`chatAside`), its mode becomes the
 * terminal's (`@/nodes/terminalView`), never full access, under a chat so a flag is always written, and its CLI starts as
 * every dummyPlane Claude terminal does: the hooks, the guard add-on, the MCP config. Any failure gives the chat back as it
 * was, its thread's mode with it.
 */
import { logInfo } from "@/app/log";
import { underMission } from "@/agents/spawn";
import { isLaunching, markLaunching } from "@/agents/spawnFamily";
import { messages } from "@/i18n";
import { claudeSessionLive } from "@/ipc/claudeSessions";
import { MANAGER_ROLE, STORED_FLEET_ROLE } from "@/ipc/pty";
import { afterBoot } from "@/nodes/terminal/boot";
import { isCarrying, markCarrying } from "@/nodes/terminal/carrying";
import { relaunchTerminal, releaseTerminal, stopTerminal } from "@/nodes/terminal/registry";
import { TERMINAL_PERMISSION } from "@/nodes/terminalView";
import type { EngineChat, TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { isRunning, terminalStatusStore, waitForExit } from "@/store/terminalStatus";
import { chatOf, sendingOf } from "./chatStore";
import { leaveChat, openChat } from "./chatSession";
import { modeSettings } from "./chatMode";
import { waitingOn } from "./chatView";
import { type EngineConnection, messageOf } from "./connection";
import { accountsKnown, onOtherAccount } from "./launchChat";
import { engineMessages } from "./messages";
import { isSettled, type ChatState } from "./reducer";
import type { Sending } from "./sentMessages";
import { connected, setThreadRuntime } from "./sessions";
import { isLive } from "./together/subagents";
import { readThreadSession } from "./threadSession";
import { markSwitching, RECORD_POLL_MS, switchingOf, VEIL_MS } from "./viewSwitch";

const t = () => messages(engineMessages).terminal;

/** How long the record of the chat's own Claude may still say it lives once it was stopped (7.3 s measured, P2). */
const RECORD_MS = 10_000;
/** How long the engine has to be reached for the switch: it stops the chat's agent first. */
const CONNECT_MS = 15_000;
/** How long a terminal view that failed to start has to end before its chat is given back. */
const EXIT_MS = 10_000;

/** What holds a chat from switching now, as the engine's own settle check names it (`./manage/status.ts`). */
export type Blocker = "running" | "request" | "queued" | "background";

/** What of chat `state` (its thread `threadId`, its messages on their way `sending`) holds it from switching now. */
export function chatBlocker(threadId: string, state: ChatState, sending: Sending): Blocker | null {
  if (Object.values(state.runs).some((run) => !run.held && !isSettled(run.status))) return "running";
  const { approvals, questions } = waitingOn(threadId, state);
  if (approvals.length > 0 || questions.length > 0) return "request";
  if (state.unbegun.length > 0 || sending.sent.some((message) => message.state === "sending") || Object.values(state.runs).some((run) => run.held && !isSettled(run.status))) return "queued";
  if (Object.values(state.records.subagents).some((raw) => isLive(String(raw.status)))) return "background";
  return null;
}

/** Why chat `nodeId` cannot go on in its terminal view now, in the person's words; null when it can. Read the accounts first (`accountsKnown`). */
export function whyNotTerminal(nodeId: string): string | null {
  const why = t().why;
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!payload || nodesStore.getState().isClosed(nodeId)) return why.gone;
  if (!payload.engine) return why.notChat;
  if (isCarrying(nodeId)) return why.busy;
  if (payload.agent !== "claude") return why.notClaude;
  if (payload.decider) return why.decider;
  if (payload.role === MANAGER_ROLE || payload.role === STORED_FLEET_ROLE || underMission(nodeId)) return why.mission;
  if (payload.ollama) return why.ollama;
  if (onOtherAccount(payload.accountId)) return why.otherAccount;
  if (!payload.engine.launched && !chatOf(nodeId).launched) return why.noSession;
  const blocker = chatBlocker(payload.engine.threadId, chatOf(nodeId), sendingOf(nodeId));
  return blocker ? why[blocker] : null;
}

/** What a switch answers: done, or why not, in the person's words. */
export type Switched = { ok: true } | { ok: false; why: string; card?: string };

/** A refusal raised on the way, its words the person's already. */
class Refused extends Error {}

/** When each stage of a switch to the terminal view ended, in ms from the press: written to the app's log once done. */
type Stages = { stopped?: number; free?: number; spawned?: number };

/** One line in the app's log for a switch: the person's own switch says where its time went (2026-12-23). */
const logStages = (nodeId: string, stages: Stages, prompt: number | undefined, outcome: string) =>
  logInfo(
    `terminal view ${nodeId.slice(0, 8)}: its chat's agent stopped at ${stages.stopped ?? "-"} ms, its session free at ${stages.free ?? "-"} ms, its terminal spawned at ${stages.spawned ?? "-"} ms, its prompt up at ${prompt ?? "-"} ms (${outcome})`,
  );

/** Its chat, drawn over its terminal since the node turned, goes once the CLI's prompt is up, or past VEIL_MS. */
function unveilAfterBoot(nodeId: string, since: number, stages: Stages) {
  const lift = (outcome: string) => {
    logStages(nodeId, stages, outcome === "ready" ? Date.now() - since : undefined, outcome);
    if (switchingOf(nodeId)?.starting) markSwitching(nodeId, undefined);
  };
  const booting = afterBoot(nodeId);
  if (!booting) return lift("no boot");
  const timer = setTimeout(() => lift("timeout"), VEIL_MS);
  void booting.then(
    (outcome) => {
      clearTimeout(timer);
      lift(outcome);
    },
    () => {
      clearTimeout(timer);
      lift("gone");
    },
  );
}

/** Whether a process holds session `sessionId`, waiting `ms` at most for its record to clear. */
async function heldElsewhere(sessionId: string, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  for (;;) {
    // A record that cannot be read is taken as held: never two processes.
    if (!(await claudeSessionLive(sessionId).catch(() => true))) return false;
    if (Date.now() >= until) return true;
    await new Promise((resolve) => setTimeout(resolve, RECORD_POLL_MS));
  }
}

const command = (connection: EngineConnection, threadId: string, what: Record<string, unknown>) =>
  connection.call("orchestration.dispatchCommand", { ...what, commandId: crypto.randomUUID(), threadId });

/** Stops thread `threadId`'s run and detaches every agent session of it: its Claude ends (`chatSession.ts` tellToStop). */
export async function stopAgent(connection: EngineConnection, threadId: string) {
  await command(connection, threadId, { type: "thread.stop" });
  const projection = (await connection.call("orchestration.getThreadProjection", { threadId, fields: ["providerSessions"] })) as { providerSessions?: { id?: unknown; status?: unknown }[] } | undefined;
  const open = (projection?.providerSessions ?? []).flatMap(({ id, status }) => (typeof id === "string" && status !== "stopped" ? [id] : []));
  await Promise.all(open.map((providerSessionId) => command(connection, threadId, { type: "provider-session.detach", providerSessionId })));
}

/** The node's fields as a chat in terminal view: its engine aside, its session, under a chat, its mode's permission. */
function asTerminal(engine: EngineChat, sessionId: string, remote: boolean): Partial<TerminalPayload> {
  return {
    engine: undefined,
    chatAside: { ...engine, sessionId, asideAt: new Date().toISOString() },
    sessionId,
    underChat: true,
    permission: TERMINAL_PERMISSION[engine.mode ?? "asks"],
    remoteControl: remote || undefined,
    stoppedIdle: undefined,
    stoppedFinished: undefined,
  };
}

/** The node's fields back as the chat it was: what `asTerminal` changed, as `before` had it. */
const asChat = (before: TerminalPayload): Partial<TerminalPayload> => ({
  engine: before.engine,
  chatAside: undefined,
  sessionId: before.sessionId,
  underChat: before.underChat,
  permission: before.permission,
  remoteControl: before.remoteControl,
  stoppedIdle: before.stoppedIdle,
  stoppedFinished: before.stoppedFinished,
});

/** Takes chat `nodeId` into its terminal view, at rest only (see above). `remote`: its CLI starts with Remote Control. */
export async function continueAsTerminal(nodeId: string, { remote = false }: { remote?: boolean } = {}): Promise<Switched> {
  await accountsKnown();
  const refused = whyNotTerminal(nodeId);
  if (refused) return { ok: false, why: refused };
  const before = terminalOf(nodesStore.getState().nodes[nodeId])!;
  const engine = before.engine!;
  const { threadId } = engine;
  markCarrying(nodeId, true);
  // Its card and its switch say so from the press on: what follows waits for a process to end.
  markSwitching(nodeId, "terminal");
  const since = Date.now();
  const stages: Stages = {};
  // Nothing is handed to it meanwhile: a line now would start its chat's agent again.
  const held = isLaunching(nodeId);
  markLaunching(nodeId, true);
  let connection: EngineConnection | undefined;
  /** The thread's mode before the switch set it to ask: given back on a failure. */
  const runtimeMode = chatOf(nodeId).records.thread?.runtimeMode ?? modeSettings(engine.mode).runtimeMode;
  let asked = false;
  let turned = false;
  /** Its chat is drawn over its started terminal: lifted by `unveilAfterBoot`, not by the end of this. */
  let veiled = false;
  try {
    connection = await connected(CONNECT_MS).catch(() => undefined);
    let sessionId = engine.sessionId ?? null;
    if (connection) {
      const read = await readThreadSession(connection, threadId, chatOf(nodeId).records.thread?.activeProviderThreadId);
      // A rewind pins where the engine resumes: a CLI would take up the turns it cut.
      if (read.rewound) throw new Refused(t().why.rewound);
      if (read.background > 0) throw new Refused(t().why.background);
      // The engine's is the one that holds: a `/clear` in the chat moves it, and the card's may be the one before.
      sessionId = read.sessionId ?? sessionId;
    }
    // With no engine, the session it named is taken up: no engine runs its agent then.
    if (!sessionId) throw new Refused(t().why.noSession);
    if (connection) {
      asked = true;
      await stopAgent(connection, threadId);
      stages.stopped = Date.now() - since;
    }
    // Never two processes on one session: its own agent still ending, or a `claude` of the person's.
    if (await heldElsewhere(sessionId, connection ? RECORD_MS : 0)) throw new Refused(connection ? t().noStop : t().why.live);
    stages.free = Date.now() - since;
    // Behind every other hold: should anything reach the thread, it asks before it acts.
    if (connection) await setThreadRuntime(connection, threadId, "approval-required");
    // Once more before the change: nothing started this session meanwhile.
    if (await heldElsewhere(sessionId, 0)) throw new Refused(t().why.live);
    // Nor did anything reach the chat before it was held (nothing awaits from here to the change): it stays a chat.
    const blocker = chatBlocker(threadId, chatOf(nodeId), sendingOf(nodeId));
    if (blocker) throw new Refused(t().why[blocker]);
    leaveChat(nodeId);
    // A linked chat reads "running" (`./agentState.ts`), and it has no process of its own: left so, its terminal's start
    // would wait 5 s for the exit of a process that never was (`relaunchSession`).
    terminalStatusStore.getState().set(nodeId, { state: "starting" });
    nodesStore.getState().update(nodeId, asTerminal(engine, sessionId, remote));
    turned = true;
    // The guard of every dummyPlane Claude terminal comes with its launch (`buildSpawnSpec`).
    const payload = terminalOf(nodesStore.getState().nodes[nodeId])!;
    markCarrying(nodeId, false);
    // Turned: its chat stays drawn over its terminal, read only, until the CLI's prompt is up (`./viewSwitch.ts`).
    markSwitching(nodeId, "terminal", true);
    await relaunchTerminal(nodeId, payload, "resume");
    stages.spawned = Date.now() - since;
    veiled = true;
    unveilAfterBoot(nodeId, since, stages);
    return { ok: true };
  } catch (error) {
    if (turned) {
      // Its terminal did not start. Whatever of it may run ends first: its chat is given back only then, or it stays a
      // terminal view whose chat is aside, safe, for a later Chat view.
      stopTerminal(nodeId);
      await waitForExit(nodeId, EXIT_MS);
      const sessionId = terminalOf(nodesStore.getState().nodes[nodeId])?.sessionId;
      if (isRunning(nodeId) || (sessionId && (await heldElsewhere(sessionId, 0)))) return { ok: false, why: messageOf(error) };
      releaseTerminal(nodeId);
      nodesStore.getState().update(nodeId, asChat(before));
      const chat = terminalOf(nodesStore.getState().nodes[nodeId]);
      if (chat?.engine) openChat(nodeId, chat);
    }
    if (connection && asked) {
      await setThreadRuntime(connection, threadId, runtimeMode).catch((back: unknown) => console.warn("the chat's mode was not given back", messageOf(back)));
    }
    return { ok: false, why: messageOf(error) };
  } finally {
    markCarrying(nodeId, false);
    if (!veiled) markSwitching(nodeId, undefined);
    if (!held) markLaunching(nodeId, false);
  }
}
