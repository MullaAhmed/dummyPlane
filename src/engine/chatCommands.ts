import type { SwitchName, Switches } from "@/agents/engineModels";
import type { EngineChat } from "@/nodes/types";
import { nodesStore, sessionOf, updateSession } from "@/store/nodes";
import { command, pickedEarly, ready, turnReady } from "./chatSession";
import { chatOf } from "./chatStore";
import { openStep } from "./chatView";
import { modelSelection } from "./engine";
import { launchEffort } from "./launchChat";
import { toEngine } from "./picked";
import { activeRun, queuedMessages } from "./reducer";
import type { SentFile } from "./sentMessages";
import { selectionOfThread } from "./threadSelection";
import type { StepDetail } from "./toolResult";

/**
 * What a person does to a chat besides talking to it: its queue, its model. Each sends one command to the engine, and is
 * false when it did not reach it or was refused, the reason said in the chat; the engine's own news then shows the change.
 */

/** Changes a message that waits its turn: its words, and what it goes with when `files` says (all of it; absent, it is left as it is). */
export async function editQueued(nodeId: string, runId: string, text: string, files?: readonly SentFile[]): Promise<boolean> {
  if (!text.trim() && !files?.length) return false;
  if (files) return command(nodeId, { type: "queued-run.edit", runId, ...toEngine(text, files) });
  // Its files stay as they are: what was picked among them is a link in the words the engine has, and must stay one.
  const own = queuedMessages(chatOf(nodeId)).find((message) => message.runId === runId)?.files;
  return command(nodeId, { type: "queued-run.edit", runId, ...(own?.some((file) => file.pick) ? toEngine(text, own) : { text }) });
}

/** Takes a message out of the queue. */
export const removeQueued = (nodeId: string, runId: string) => command(nodeId, { type: "queued-run.cancel", runId });

/** Puts a waiting message before another one, or last (null). */
export const moveQueued = (nodeId: string, runId: string, before: string | null) => command(nodeId, { type: "queued-run.reorder", runId, beforeRunId: before });

/** Hands a waiting message to the agent now, in the work under way. False when nothing works: it starts by itself. */
export async function steerWithQueued(nodeId: string, runId: string): Promise<boolean> {
  const active = activeRun(chatOf(nodeId));
  if (!active) return false;
  return command(nodeId, { type: "queued-message.promote-to-steer", queuedRunId: runId, targetRunId: active.id });
}

/** Lets a held queue go on. */
export const resumeQueue = async (nodeId: string) => (await turnReady(nodeId)) && command(nodeId, { type: "queue.resume" });

/** What a step shows when it is opened, the part the engine held back asked for; null for nothing to show. */
export function showStep(nodeId: string, id: string): Promise<StepDetail | null> {
  const live = ready(nodeId);
  return openStep(live?.session.threadId ?? "", chatOf(nodeId), id, live?.connection ?? null);
}

/** The model of the chat's next turns: on the node at once, and in the engine once it has the thread. */
export async function setChatModel(nodeId: string, model: string): Promise<boolean> {
  const engine = sessionOf(nodesStore.getState().nodes[nodeId])?.engine;
  if (!engine) return false;
  return chooseSelection(nodeId, engine, { model });
}

/** How hard the chat's next turns think (the engine's `effort`), the same way as its model. */
export async function setChatEffort(nodeId: string, effort: string): Promise<boolean> {
  const engine = sessionOf(nodesStore.getState().nodes[nodeId])?.engine;
  if (!engine) return false;
  return chooseSelection(nodeId, engine, { effort });
}

/** Fast or Ultracode, on or off, or the context window, for the chat's next turns: the same way. */
export async function setChatSwitch<Name extends SwitchName>(nodeId: string, name: Name, value: NonNullable<Switches[Name]>): Promise<boolean> {
  const engine = sessionOf(nodesStore.getState().nodes[nodeId])?.engine;
  if (!engine) return false;
  return chooseSelection(nodeId, engine, { [name]: value });
}

/** The chats being given a level now, and those the engine refused one: neither is asked again, so no refusal loops. */
const settling = new Set<string>();

/**
 * Gives a chat that has no effort of its own the one it is to run at (`launchEffort`), so that what its card shows is what
 * the engine is told: a chat of before, or a sub-agent opened with none.
 */
export async function settleEffort(nodeId: string): Promise<void> {
  const session = sessionOf(nodesStore.getState().nodes[nodeId]);
  if (!session?.engine || session.engine.effort || settling.has(nodeId)) return;
  // Launched and not talking: nothing would reach it. Asked again once it talks (`useChatShown`).
  if ((chatOf(nodeId).launched || session.engine.launched) && !ready(nodeId)) return;
  // A level the thread has already, picked in the Chat view's page say, is the chat's: it is only written on the node.
  const held = selectionOfThread(chatOf(nodeId).records.thread).effort;
  if (held) return updateSession(nodeId, { engine: { ...session.engine, effort: held } });
  settling.add(nodeId);
  const effort = await launchEffort(session.cwd, session.engine.model, session.accountId);
  // Picked meanwhile: the person's stands.
  const now = sessionOf(nodesStore.getState().nodes[nodeId])?.engine;
  const refused = effort && now && !now.effort && !(await setChatEffort(nodeId, effort));
  // Refused by an engine it can talk to. Anything else may be asked again: a chat can lose its level (back from its terminal view).
  if (!refused || !ready(nodeId)) settling.delete(nodeId);
}

/** Its model, its effort and its switches, on the node at once, and in the engine once it has the thread; put back when it refuses. */
async function chooseSelection(nodeId: string, engine: EngineChat, change: Partial<Pick<EngineChat, "model" | "effort" | SwitchName>>): Promise<boolean> {
  const chosen = { ...engine, ...change };
  const choose = (next: EngineChat) => updateSession(nodeId, { engine: next });
  choose(chosen);
  // Not launched yet: its first message launches it with the node's model.
  if (!chatOf(nodeId).launched) {
    // Launched, and not read yet: its thread is told once the chat can talk.
    if (engine.launched) pickedEarly.add(nodeId);
    return true;
  }
  // On the instance it is on: another would move it off its kit.
  const held = (chatOf(nodeId).records.thread?.modelSelection as { instanceId?: unknown } | undefined)?.instanceId;
  const instance = typeof held === "string" ? held : engine.instance;
  const taken = await command(nodeId, { type: "thread.model-selection.set", modelSelection: modelSelection(chosen.model, instance, chosen.effort, chosen) });
  if (!taken) {
    // What changed meanwhile stays, a newer pick of the same thing too: only what this change still holds is put back.
    const now = sessionOf(nodesStore.getState().nodes[nodeId])?.engine;
    const kept = <K extends "model" | "effort" | SwitchName>(key: K, next: EngineChat) => (next[key] === chosen[key] ? engine[key] : next[key]);
    if (now) choose({ ...now, model: kept("model", now)!, effort: kept("effort", now), fast: kept("fast", now), ultracode: kept("ultracode", now), thinking: kept("thinking", now), contextWindow: kept("contextWindow", now) });
  }
  return taken;
}
