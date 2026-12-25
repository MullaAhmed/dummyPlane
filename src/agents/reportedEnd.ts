import { logInfo } from "@/app/log";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { chatViewStore } from "@/chat/chatViewStore";
import { pageThreadStore } from "@/chat/client/bridge";
import { chatOf, chatStore } from "@/engine/chatStore";
import { endAgent } from "@/engine/endAgent";
import { engineLink } from "@/engine/link";
import { hasLetters } from "@/engine/together/mailbox";
import { lineUnderWay } from "@/engine/together/lines";
import type { ChatState } from "@/engine/reducer";
import { isCarrying } from "@/nodes/terminal/carrying";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { readByPages } from "@/webAccess/pageThreads";
import { finishedAgent } from "./closeFinished";
import { hasSpawnedAtWork } from "./spawnFamily";

/**
 * A sub-agent that is a chat and reported done has its Claude ended seconds after its reporting turn: the engine keeps
 * one some three minutes more, about 73 MB of memory each (239 MB committed, measured 2026-12-25). Through the engine
 * alone (`@/engine/endAgent`). Its card says what it said, as when the engine ends it: nothing marks it stopped, and the
 * next message, from anyone and anywhere, starts it again on its own conversation.
 *
 * What the idle stop spares is spared here (`./idleStop`), and whatever is unsure: left alone, it costs those three
 * minutes, no more. Both "Stop finished agents" and "Stop idle agents" have to be on.
 */

/** How long it rests first: what comes on the heels of its report finds it running. */
export const REPORTED_REST_MS = 5_000;
/** How often the reported agents are looked at. */
export const REPORTED_SWEEP_MS = 5_000;
/** One the engine held back is asked about again only after this: each asking reads its thread. */
const ASK_AGAIN_MS = 30_000;

/** Claude's tools that have it act later by itself, in its own process: a cron, a wake-up, a watch. They go with it. */
const ACTS_LATER = new Set(["CronCreate", "ScheduleWakeup", "Monitor"]);

/** Whether it ever set one: whether that one is still due is not known, so it counts for good. So does a past that was not read. */
const mayActLater = (chat: ChatState) => chat.more === true || Object.values(chat.records.items).some(({ toolName }) => typeof toolName === "string" && ACTS_LATER.has(toolName));

/** The person is at it: its card has the keyboard, or the Chat view or a page in a browser shows it. */
function personAt(nodeId: string, threadId: string): boolean {
  if (typeof document !== "undefined" && document.activeElement?.closest("[data-chat]")?.getAttribute("data-terminal") === nodeId) return true;
  const { open, nodeId: shown } = chatViewStore.getState();
  return (open && (shown === nodeId || pageThreadStore.getState().threadId === threadId)) || readByPages(threadId);
}

/** Whether the Claude of chat `nodeId` may end now, as far as the app knows; what runs behind it the engine says after. */
export function endDue(nodeId: string, now = Date.now()): boolean {
  const { stopFinished, stopIdle } = subagentSettingsStore.getState();
  if (!stopFinished || !stopIdle) return false;
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!payload?.engine || payload.agent !== "claude" || !payload.spawnedBy || payload.lastReport?.status !== "done") return false;
  const activity = agentActivityStore.getState().activities[nodeId];
  if (activity?.activity !== "idle" || now - activity.since < REPORTED_REST_MS) return false;
  if (isCarrying(nodeId) || lineUnderWay(nodeId) || hasLetters(nodeId) || hasSpawnedAtWork(nodeId)) return false;
  // Its turn over with nothing asked, queued or written, no loop, mission, Manager nor Decider.
  return finishedAgent(nodeId) && !mayActLater(chatOf(nodeId)) && !personAt(nodeId, payload.engine.threadId);
}

/** The latest run of a chat: an end is asked for once after each. */
const lastRun = (nodeId: string) => Object.values(chatOf(nodeId).runs).reduce((last, run) => (run.ordinal > last.ordinal ? run : last), { id: "", ordinal: -1 }).id;

/** The run after which each chat's Claude was ended, or had ended already. */
const ended = new Map<string, string>();
/** When each chat the engine held back is asked about again; Infinity while it is. */
const askAt = new Map<string, number>();

async function end(nodeId: string, threadId: string): Promise<void> {
  const { connection } = engineLink;
  if (!connection) return;
  const run = lastRun(nodeId);
  askAt.set(nodeId, Infinity);
  try {
    const outcome = await endAgent(connection, nodeId, threadId, () => endDue(nodeId) && lastRun(nodeId) === run);
    if (outcome === "held") return;
    ended.set(nodeId, run);
    if (outcome === "ended") logInfo(`reported end: ${nodeId}'s agent ended after its report; its next message starts it again`);
  } catch (error) {
    // The engine ends it by itself later.
    console.warn(`chat ${nodeId}: its agent was not ended after its report`, error);
  } finally {
    askAt.set(nodeId, Date.now() + ASK_AGAIN_MS);
  }
}

/** Looks at every open chat once: those due end. */
export function sweepReported(now = Date.now()): void {
  const { chats } = chatStore.getState();
  for (const known of [ended, askAt]) for (const nodeId of known.keys()) if (!(nodeId in chats)) known.delete(nodeId);
  for (const nodeId of Object.keys(chats)) {
    if (now < (askAt.get(nodeId) ?? 0) || ended.get(nodeId) === lastRun(nodeId) || !endDue(nodeId, now)) continue;
    void end(nodeId, terminalOf(nodesStore.getState().nodes[nodeId])!.engine!.threadId);
  }
}

/** For the app's life. */
export function installReportedEnds(): () => void {
  const sweep = setInterval(() => sweepReported(), REPORTED_SWEEP_MS);
  return () => clearInterval(sweep);
}

/** For tests: forgets what was ended and asked. */
export function forgetReportedEnds() {
  ended.clear();
  askAt.clear();
}
