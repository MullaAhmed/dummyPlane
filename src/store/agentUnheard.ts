import { createStore } from "zustand/vanilla";

/** The Claude terminals Rust says are unheard (`agents/unheard.rs`): their delete question cannot work. */
export const agentUnheardStore = createStore<{ nodes: Record<string, true> }>()(() => ({ nodes: {} }));

export function setUnheard(nodeId: string, unheard: boolean) {
  agentUnheardStore.setState(({ nodes }) => {
    if ((nodes[nodeId] === true) === unheard) return { nodes };
    const next = { ...nodes };
    if (unheard) next[nodeId] = true;
    else delete next[nodeId];
    return { nodes: next };
  });
}
