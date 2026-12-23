import { createStore, useStore } from "zustand";

/** How many times each chat card's conversation was drawn anew, by its node id: its body is keyed by it (`ChatCard`). */
export const redrawStore = createStore<{ times: Readonly<Record<string, number>> }>(() => ({ times: {} }));

/** Draws chat `nodeId`'s conversation anew: its body is made again from what the chat holds, its scroll at the bottom. */
export function redrawCard(nodeId: string): void {
  redrawStore.setState((s) => ({ times: { ...s.times, [nodeId]: (s.times[nodeId] ?? 0) + 1 } }));
}

export const useRedraws = (nodeId: string): number => useStore(redrawStore, (s) => s.times[nodeId] ?? 0);
