/**
 * After a chat's choices could not be applied, or the person chose again: the chat takes the kit of what its card says
 * now. A chat not launched takes it at its first message; a launched one is moved, at rest, the lines behind.
 */
import { nodesStore, sessionOf } from "@/store/nodes";
import { moveTo } from "../chatSession";
import { chatOf, chatStore } from "../chatStore";
import { chatKit } from "../engine";
import { engineLink } from "../link";
import { activeRun, isSettled } from "../reducer";
import { readThread } from "./asks";
import { chatChoices, kitShapeOf, leaveOut, refusalIn, refusals, setRefusal } from "./choices";
import { betweenLines, lineUnderWay } from "./lines";

/** False when it could not be done: the chat at work, or its new choices refused too (kept for the chat to say). */
export async function applyChoices(nodeId: string): Promise<boolean> {
  const payload = sessionOf(nodesStore.getState().nodes[nodeId]);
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
      const instance = await chatKit(connection, nodeId, payload.cwd, kitShapeOf(nodeId, payload), await chatChoices(nodeId, payload));
      await moveTo(connection, nodeId, instance);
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

/** A change of the card's choices waits this long for the next one: a few switches flipped in a row make one new kit. */
const QUIET_MS = 800;
/** The change of each chat that waits to be applied: what ends its wait. */
const waiting = new Map<string, () => void>();

/**
 * The card's choices changed (its preset, lists or output style, in its Edit panel): the chat takes them as soon as it
 * rests, as a terminal restarts for them once its agent is done (`@/canvas/launchRestart`). A newer change takes the
 * place of one that waits. Not taken (the engine out of reach, a run queued or a line begun meanwhile), it is tried
 * again at the chat's next news; refused for what the chat then says (its refusal), or once the chat is gone, it ends.
 * `apply`: the tests' stand-in for `applyChoices`.
 */
export function applyChoicesAtRest(nodeId: string, apply: (nodeId: string) => Promise<boolean> = applyChoices): void {
  waiting.get(nodeId)?.();
  let unsubscribe = () => undefined as void;
  let trying = false;
  const tryNow = () => {
    if (trying) return;
    if (!sessionOf(nodesStore.getState().nodes[nodeId])?.engine) return stop();
    if (activeRun(chatOf(nodeId)) !== undefined || lineUnderWay(nodeId)) return;
    trying = true;
    void apply(nodeId)
      .catch(() => false)
      .then((done) => {
        trying = false;
        if (done || refusals.getState().byNode[nodeId]) stop();
      });
  };
  const timer = setTimeout(() => {
    unsubscribe = chatStore.subscribe(tryNow);
    tryNow();
  }, QUIET_MS);
  const stop = () => {
    clearTimeout(timer);
    unsubscribe();
    if (waiting.get(nodeId) === stop) waiting.delete(nodeId);
  };
  waiting.set(nodeId, stop);
}
