import { nodesStore, terminalOf } from "@/store/nodes";
import { command, ready, turnReady } from "./chatSession";
import { chatOf } from "./chatStore";
import { openStep } from "./chatView";
import { modelSelection } from "./engine";
import { activeRun } from "./reducer";
import type { StepDetail } from "./toolResult";

/**
 * What a person does to a chat besides talking to it: its queue, its model. Each sends one command to the engine, and is
 * false when it did not reach it or was refused, the reason said in the chat; the engine's own news then shows the change.
 */

/** Changes the words of a message that waits its turn. */
export async function editQueued(nodeId: string, runId: string, text: string): Promise<boolean> {
  if (!text.trim()) return false;
  return command(nodeId, { type: "queued-run.edit", runId, text });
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
  const engine = terminalOf(nodesStore.getState().nodes[nodeId])?.engine;
  if (!engine) return false;
  const choose = (chosen: string) => nodesStore.getState().update(nodeId, { engine: { ...engine, model: chosen } });
  choose(model);
  // Not launched yet: its first message launches it with the node's model.
  if (!chatOf(nodeId).launched) return true;
  // On the instance it is on: another would move it off its kit.
  const held = (chatOf(nodeId).records.thread?.modelSelection as { instanceId?: unknown } | undefined)?.instanceId;
  const instance = typeof held === "string" ? held : engine.instance;
  const taken = await command(nodeId, { type: "thread.model-selection.set", modelSelection: modelSelection(model, instance, engine.effort) });
  if (!taken) choose(engine.model);
  return taken;
}
