import { createStore } from "zustand/vanilla";
import type { GuardFault } from "@/ipc/activity";

/** What Rust says is wrong with each Claude terminal's guard (`agents/unheard.rs`); a terminal not named has nothing. */
export const agentUnheardStore = createStore<{ nodes: Record<string, GuardFault> }>()(() => ({ nodes: {} }));

export function setUnheard(nodeId: string, why: GuardFault | null) {
  agentUnheardStore.setState(({ nodes }) => {
    if ((nodes[nodeId] ?? null) === why) return { nodes };
    const next = { ...nodes };
    if (why) next[nodeId] = why;
    else delete next[nodeId];
    return { nodes: next };
  });
}
