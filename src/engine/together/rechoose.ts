/**
 * After a chat's choices could not be applied, or the person chose again: the chat takes the kit of what its card says
 * now. A chat not launched takes it at its first message; a launched one is moved, at rest, the lines behind.
 */
import { createStore, useStore } from "zustand";
import { nowRunsWith, startedChoiceDiffers } from "@/canvas/startedChoice";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { nodeNameOf, nodesStore, sessionOf } from "@/store/nodes";
import { moveTo } from "../chatSession";
import { chatOf, chatStore } from "../chatStore";
import { chatKit } from "../engine";
import { engineLink } from "../link";
import { engineMessages } from "../messages";
import { activeRun, isSettled } from "../reducer";
import { readThread } from "./asks";
import { chatChoices, kitShapeOf, leaveOut, refusalIn, refusals, setRefusal } from "./choices";
import { betweenLines, lineUnderWay } from "./lines";

/**
 * Where a chat's changed choices stand, for its Edit panel to say (`@/canvas/ChatChoicesLine`): waiting for the chat to
 * rest, on their way to its agent, taken, refused for what the chat then says, or not taken for another reason.
 */
export type ChoicesState = "waiting" | "applying" | "done" | "refused" | "failed";

const choicesStore = createStore<Record<string, ChoicesState>>()(() => ({}));

export const useChoicesState = (nodeId: string): ChoicesState | undefined => useStore(choicesStore, (s) => s[nodeId]);

/** How long the panel says they were taken. */
const SAID_MS = 6000;

function say(nodeId: string, state: ChoicesState | null) {
  const { [nodeId]: had, ...rest } = choicesStore.getState();
  if (had === (state ?? undefined)) return;
  choicesStore.setState(state ? { ...rest, [nodeId]: state } : rest, true);
  if (state === "done") setTimeout(() => choicesStore.getState()[nodeId] === "done" && say(nodeId, null), SAID_MS);
}

/** What is said of choices not taken yet: that they wait, when something will try them again. */
const later = (nodeId: string) => say(nodeId, waiting.has(nodeId) ? "waiting" : null);

/**
 * False when it could not be done: the chat at work, its new choices refused too (kept for the chat to say), or a failure,
 * which is said on screen.
 */
export async function applyChoices(nodeId: string): Promise<boolean> {
  const payload = sessionOf(nodesStore.getState().nodes[nodeId]);
  const engine = payload?.engine;
  if (!payload || !engine) return false;
  setRefusal(nodeId, null);
  if (!engine.launched && !chatOf(nodeId).launched) {
    nowRunsWith(nodeId, payload.extensions, payload.extras);
    say(nodeId, null);
    return true;
  }
  const { connection } = engineLink;
  if (!connection || lineUnderWay(nodeId)) {
    later(nodeId);
    return false;
  }
  let moved = false;
  say(nodeId, "applying");
  try {
    await betweenLines(nodeId, async () => {
      // The engine ends a run whose Claude it changes: asked of it that the chat rests.
      const fresh = await readThread(engine.threadId);
      if (Object.values(fresh.runs).some((run) => !run.held && !isSettled(run.status))) return;
      const instance = await chatKit(connection, nodeId, payload.cwd, kitShapeOf(nodeId, payload), await chatChoices(nodeId, payload));
      moved = await moveTo(connection, nodeId, instance);
    });
    if (!moved) later(nodeId);
    else {
      nowRunsWith(nodeId, payload.extensions, payload.extras);
      // Changed again meanwhile: those wait their turn.
      const now = sessionOf(nodesStore.getState().nodes[nodeId]);
      say(nodeId, startedChoiceDiffers(nodeId, now?.extensions, now?.extras) ? "waiting" : "done");
    }
  } catch (error) {
    const refusal = refusalIn(error);
    setRefusal(nodeId, refusal);
    if (refusal) say(nodeId, "refused");
    // Lost with the connection: tried again once it is back.
    else if (connection.closed) later(nodeId);
    else {
      say(nodeId, "failed");
      const t = messages(engineMessages).choicesNotApplied;
      toastError(t.title(nodeNameOf(nodesStore.getState().nodes[nodeId]) || payload.title), { id: `chat-choices:${nodeId}`, next: t.next, error });
    }
  }
  return moved;
}

/** Starts chat `nodeId` without what it was refused for. */
export const startWithout = async (nodeId: string): Promise<boolean> => leaveOut(nodeId) && applyChoices(nodeId);

/** A change of the card's choices waits this long for the next one: a few switches flipped in a row make one new kit. */
const QUIET_MS = 800;
/** While they wait: how often they are tried with no news of the chat (a line of another agent's just ended, say). */
const AGAIN_MS = 1000;
/** The change of each chat that waits to be applied: what ends its wait. */
const waiting = new Map<string, () => void>();

/**
 * The card's choices changed (its preset, lists or output style, in its Edit panel): the chat takes them as soon as it
 * rests, as a terminal restarts for them once its agent is done (`@/canvas/launchRestart`). A newer change takes the
 * place of one that waits. Not taken (the engine out of reach, a run queued or a line begun meanwhile), it is tried
 * again at the chat's next news, or a moment later; refused for what the chat then says (its refusal), failed, or once
 * the chat is gone, it ends. `quiet`: 0 for the user's own press. `apply`: the tests' stand-in for `applyChoices`.
 */
export function applyChoicesAtRest(nodeId: string, apply: (nodeId: string) => Promise<boolean> = applyChoices, quiet = QUIET_MS): void {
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
        if (done || refusals.getState().byNode[nodeId] || choicesStore.getState()[nodeId] === "failed") stop();
      });
  };
  let again: ReturnType<typeof setInterval> | undefined;
  const timer = setTimeout(() => {
    unsubscribe = chatStore.subscribe(tryNow);
    again = setInterval(tryNow, AGAIN_MS);
    tryNow();
  }, quiet);
  const stop = () => {
    clearTimeout(timer);
    clearInterval(again);
    unsubscribe();
    if (waiting.get(nodeId) === stop) waiting.delete(nodeId);
  };
  waiting.set(nodeId, stop);
  // One on its way says so until it ends.
  if (choicesStore.getState()[nodeId] !== "applying") say(nodeId, "waiting");
}
