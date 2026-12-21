import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { refusals, setRefusal, type Refusal } from "@/engine/together/choices";
import type { RefusalAnswer } from "./shown";

/**
 * Refusals the person answered, until it is known what came of it. The engine's side forgets one before it tries again:
 * its card would go, and come back as if nothing had been pressed, or not at all where the chat was at work.
 */
const answering = createStore<{ byNode: Record<string, Refusal> }>()(() => ({ byNode: {} }));

const hold = (nodeId: string, refusal: Refusal | undefined) =>
  answering.setState(({ byNode: { [nodeId]: _, ...rest } }) => ({ byNode: refusal ? { ...rest, [nodeId]: refusal } : rest }));

/** What was picked for the chat and cannot be given, with no gap while an answer to it is on its way. */
export function useRefusal(nodeId: string): Refusal | undefined {
  const held = useStore(answering, (s) => s.byNode[nodeId]);
  return useStore(refusals, (s) => s.byNode[nodeId]) ?? held;
}

/** Answers the chat's refusal with `how` (`startWithout` or `applyChoices`). What did not go through is asked again. */
export async function answerRefusal(nodeId: string, how: (nodeId: string) => Promise<boolean>): Promise<RefusalAnswer> {
  const refusal = refusals.getState().byNode[nodeId];
  // None, or its answer is on its way, pressed where the chat is drawn a second time.
  if (!refusal || answering.getState().byNode[nodeId]) return "later";
  hold(nodeId, refusal);
  try {
    if (await how(nodeId)) return "done";
    if (refusals.getState().byNode[nodeId]) return "missing";
    setRefusal(nodeId, refusal);
    return "later";
  } finally {
    hold(nodeId, undefined);
  }
}
