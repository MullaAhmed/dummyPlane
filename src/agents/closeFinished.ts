import { toast } from "sonner";
import { canvasStore } from "@/canvas/canvasStore";
import { chatOf, chatStore, sendingOf } from "@/engine/chatStore";
import { chatBlocker } from "@/engine/continueAsTerminal";
import { chatPhase } from "@/engine/reducer";
import { connected } from "@/engine/sessions";
import { readThreadSession } from "@/engine/threadSession";
import { switchingOf } from "@/engine/viewSwitch";
import { messages } from "@/i18n";
import { teamRole } from "@/mcp/closeOwnAgent";
import { pendingEvents } from "@/mission/events";
import { finishedTerminal, keptOpen } from "@/mission/keptOpen";
import { unsentChangedWithin } from "@/nodes/terminal/draft";
import { agentActivityStore } from "@/store/agentActivity";
import { backgroundOf } from "@/store/backgroundTasks";
import { nodesStore, terminalOf } from "@/store/nodes";
import { lastWords } from "@/shell/askedAlert";
import { subagentsStore } from "@/store/subagents";
import { terminalStatusStore } from "@/store/terminalStatus";
import { uiStore } from "@/store/ui";
import { endsOnQuestion } from "./asksPerson";
import { asksThePerson } from "./textQuestions";
import { looped } from "./idleStop";
import { agentsMessages } from "./messages";
import { removeNodes } from "./nodeRemoval";
import { asksForPerson } from "./sessionsView";

/** How long the engine has to say what a chat left running, before the chat counts as "may still run" and stays. */
const CHECK_MS = 4_000;

/** Words of the person's not sent yet, in the chat's field or at the terminal's prompt, however old. */
function unsent(nodeId: string): boolean {
  const { drafts, files, outbox } = chatStore.getState();
  return Boolean(drafts[nodeId]?.trim() || files[nodeId]?.length || outbox[nodeId]) || unsentChangedWithin(nodeId, Infinity);
}

/** A chat whose last turn came to its end, by the engine's own word: heard now, nothing under way, asked, queued or at work behind it. */
function chatEnded(nodeId: string, threadId: string): boolean {
  if (chatStore.getState().links[nodeId]?.state !== "ready" || switchingOf(nodeId)) return false;
  const chat = chatOf(nodeId);
  // One nothing was asked of yet is new, not finished; one stopped half-way, or that failed, is the person's to look at.
  return Object.keys(chat.runs).length > 0 && chatPhase(chat) === "idle" && chatBlocker(threadId, chat, sendingOf(nodeId)) === null;
}

/**
 * Whether "Close N finished" may close the agent `nodeId`: one with nothing left to do and nothing to lose. Every check is
 * one that closing, the idle stop or the switch to a terminal has already; what cannot be told counts as not finished.
 * Never one at work, waiting, failed or stopped half-way, with unsent words or a queued message, with work behind it, a
 * loop's target, a terminal of the person's (a sub-agent's counts once it reported), a Manager, the Decider, a Fleet or
 * an agent of a mission. What a chat's Claude left in the background only the engine knows: `closeFinished` asks it.
 */
export function finishedAgent(nodeId: string): boolean {
  const { nodes, isClosed } = nodesStore.getState();
  const payload = terminalOf(nodes[nodeId]);
  if (!payload || payload.agent === "shell" || payload.oneShot || isClosed(nodeId)) return false;
  if (payload.decider || payload.coordinator || payload.role || teamRole(nodeId) !== null) return false;
  const { statuses } = terminalStatusStore.getState();
  if (asksForPerson(nodeId, nodes, { statuses, activities: agentActivityStore.getState().activities })) return false;
  if (payload.lastReport && payload.lastReport.status !== "done") return false;
  if (unsent(nodeId) || pendingEvents(nodeId).length > 0 || looped(nodeId)) return false;
  if ((backgroundOf(nodeId)?.running ?? 0) > 0 || (subagentsStore.getState().running[nodeId] ?? 0) > 0) return false;
  // Its turn ended on a question to the person ("Want me to deploy it?"): it waits for them, whatever its state says.
  if (asksThePerson(nodeId) && endsOnQuestion(lastWords(nodeId)) !== null) return false;
  // A sub-agent at rest without its report is not done: its parent still counts on it.
  if (payload.spawnedBy && !payload.lastReport) return false;
  if (payload.engine) return chatEnded(nodeId, payload.engine.threadId) && keptOpen(nodeId) === null;
  return payload.lastReport !== undefined && finishedTerminal(nodeId);
}

/** The finished agents of the canvas on screen, in its order: the only one a closing can take from, and undo. */
export const finishedAgents = (): string[] => canvasStore.getState().nodeIds.filter(finishedAgent);

/** Whether the engine says nothing chat `nodeId` started runs on; false too when it does not say. */
export async function nothingBehind(nodeId: string): Promise<boolean> {
  const engine = terminalOf(nodesStore.getState().nodes[nodeId])?.engine;
  // A terminal's last turn says it itself (Claude's `Stop` hook); one that said nothing is unknown, never "none".
  if (!engine) return backgroundOf(nodeId)?.running === 0 || terminalStatusStore.getState().statuses[nodeId]?.state !== "running";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, refuse) => (timer = setTimeout(() => refuse(new Error("the engine did not answer in time")), CHECK_MS)));
  try {
    const read = connected(CHECK_MS).then((connection) => readThreadSession(connection, engine.threadId, chatOf(nodeId).records.thread?.activeProviderThreadId));
    return (await Promise.race([read, late])).background === 0;
  } catch (error) {
    console.warn(`chat ${nodeId}: what it left running is not known, it stays open`, error);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** "Close N finished": one question that names those that close and those left open since work of theirs may still run. False when none may close. */
export async function closeFinished(): Promise<boolean> {
  const wanted = finishedAgents();
  const quiet = await Promise.all(wanted.map(nothingBehind));
  const agents = wanted.filter((id, i) => quiet[i] && finishedAgent(id));
  if (agents.length === 0) return false;
  uiStore.getState().setClosing({ agents, remove: agents, finished: { kept: wanted.filter((_, i) => !quiet[i]), close: () => closeAsked(agents) } });
  return true;
}

/**
 * The question's yes. One that took up work, or got a word written to it, while the question stood stays. They leave the
 * canvas in one step: Ctrl+Z there takes it back, as any closing's, and so does the toast's Undo.
 */
function closeAsked(ids: readonly string[]) {
  const going = ids.filter(finishedAgent);
  const workspaceId = nodesStore.getState().nodes[going[0] ?? ""]?.workspaceId;
  const removal = workspaceId ? removeNodes(workspaceId, going) : null;
  if (!removal) return;
  const t = messages(agentsMessages).panel;
  toast.success(t.finishedClosed(removal.ids.length), { action: { label: t.undoClose, onClick: () => void removal.restore() } });
}
