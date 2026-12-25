import { useEffect, useState } from "react";
import { createStore, useStore } from "zustand";
import { sendCommand } from "@/agents/broadcast";

/**
 * How long a goal just sent holds the panel's field away while the Fleet has not started to work on it: its activity
 * (hooks, or its output) may come a moment late. Then the Fleet's own state rules (`MissionView`).
 */
export const SENT_MS = 20_000;

/** When each Fleet was last given its goal from the panel's field, by node. */
export const goalStore = createStore<{ at: Readonly<Record<string, number>> }>(() => ({ at: {} }));

export const markGoalSent = (nodeId: string, now = Date.now()): void => goalStore.setState(({ at }) => ({ at: { ...at, [nodeId]: now } }));

export function clearGoalSent(nodeId: string): void {
  if (goalStore.getState().at[nodeId] === undefined) return;
  goalStore.setState(({ at }) => {
    const { [nodeId]: _gone, ...rest } = at;
    return { at: rest };
  });
}

/**
 * The Fleet the person just made: its field takes the keyboard when it arrives, though its node is neither active nor
 * selected yet, and the dialog that asked for its CLI left the keyboard nowhere.
 */
let wanted: string | null = null;
export const wantGoalFocus = (nodeId: string): void => void (wanted = nodeId);
export const goalFocusWanted = (nodeId: string): boolean => wanted === nodeId;
export const goalFocusTaken = (): void => void (wanted = null);

/** True for `SENT_MS` after the field sent the goal, so no stale send keeps a field away for long. */
export function useGoalSent(nodeId: string): boolean {
  const at = useStore(goalStore, (s) => s.at[nodeId]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (at === undefined) return;
    setNow(Date.now());
    const left = SENT_MS - (Date.now() - at);
    if (left <= 0) return;
    const timer = setTimeout(() => setNow(Date.now()), left + 1);
    return () => clearTimeout(timer);
  }, [at]);
  return at !== undefined && now - at < SENT_MS;
}

/**
 * Gives a Fleet its goal from the panel's field: the way the command bar writes to a Fleet (`sendCommand`), which types
 * the text and Enter into whatever CLI runs there, and leaves alone a terminal that is still starting, stopped, or
 * waiting on a question of its own (it says so in a toast). Empty is refused. True once it went; else the field keeps
 * its text.
 */
export async function sendGoal(nodeId: string, text: string): Promise<boolean> {
  const goal = text.trim();
  if (goal === "") return false;
  if ((await sendCommand([nodeId], goal)) === 0) return false;
  markGoalSent(nodeId);
  return true;
}
