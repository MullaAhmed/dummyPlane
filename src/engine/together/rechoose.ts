/**
 * After a chat's choices could not be applied, or the person chose again: the chat takes the kit of what its card says
 * now. A chat not launched takes it at its first message; a launched one is moved, at rest, the lines behind.
 */
import { nodesStore, terminalOf } from "@/store/nodes";
import { instanceOf } from "../chatSession";
import { chatOf } from "../chatStore";
import { chatKit, modelSelection, standIn } from "../engine";
import { engineLink } from "../link";
import { isSettled } from "../reducer";
import { readThread } from "./asks";
import { chatChoices, leaveOut, refusalIn, setRefusal } from "./choices";
import { betweenLines, lineUnderWay } from "./lines";

/** False when it could not be done: the chat at work, or its new choices refused too (kept for the chat to say). */
export async function applyChoices(nodeId: string): Promise<boolean> {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  const engine = payload?.engine;
  if (!payload || !engine) return false;
  setRefusal(nodeId, null);
  if (!engine.launched && !chatOf(nodeId).launched) return true;
  const { connection } = engineLink;
  if (!connection || lineUnderWay(nodeId)) return false;
  let moved = false;
  try {
    await betweenLines(nodeId, async () => {
      // The engine ends a run whose Claude it changes: asked of it that the chat rests.
      const fresh = await readThread(engine.threadId);
      if (Object.values(fresh.runs).some((run) => !run.held && !isSettled(run.status))) return;
      const instance = await chatKit(connection, nodeId, payload.cwd, payload.role === "manager", await chatChoices(nodeId, payload));
      const held = instanceOf(nodeId);
      if (held && held !== instance) {
        // The engine moves no chat off an instance it does not have (tried): the old one stands in for the move.
        const gone = await standIn(connection, held, instance);
        const selection = modelSelection(engine.model, instance, engine.effort);
        try {
          await connection.call("orchestration.dispatchCommand", { type: "provider.switch", commandId: crypto.randomUUID(), threadId: engine.threadId, modelSelection: selection });
        } finally {
          await gone();
        }
      }
      const now = terminalOf(nodesStore.getState().nodes[nodeId])?.engine;
      if (now) nodesStore.getState().update(nodeId, { engine: { ...now, instance } });
      moved = true;
    });
  } catch (error) {
    const refusal = refusalIn(error);
    setRefusal(nodeId, refusal);
    if (!refusal) console.warn("the chat's choices were not applied", error);
  }
  return moved;
}

/** Starts chat `nodeId` without what it was refused for. */
export const startWithout = async (nodeId: string): Promise<boolean> => leaveOut(nodeId) && applyChoices(nodeId);
