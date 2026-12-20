import { createStore, useStore } from "zustand";
import type { AgentRamSample } from "@/ipc/agentRam";
import { formatMemory } from "@/lib/format";

/**
 * From this much memory on, an agent's chip takes the warning tone: an eighth of a 32 GB PC. An agent at rest holds
 * 0.3 to 0.6 GB and one at its tests 1 to 3, so it is the one to look at first when the PC runs short.
 */
export const LARGE_RAM = 4 * 1024 ** 3;

/** What an agent's chip says: the same object from one sample to the next as long as it says the same. */
export interface ShownRam {
  text: string;
  large: boolean;
}

interface AgentRamState {
  shown: Readonly<Record<string, ShownRam>>;
  /** What each held at the last sample, in bytes: for a sum, never shown as it is. */
  bytes: Readonly<Record<string, number>>;
  /** Counts the samples: an open menu reads its list again at each. */
  samples: number;
  /** One sample, of every agent that runs: one it does not name runs no more. */
  apply: (samples: readonly AgentRamSample[]) => void;
  /** Its process ended: what it held is not what its next one holds. */
  remove: (nodeId: string) => void;
}

export const agentRamStore = createStore<AgentRamState>()((set) => ({
  shown: {},
  bytes: {},
  samples: 0,
  apply: (samples) =>
    set((state) => {
      const shown: Record<string, ShownRam> = {};
      let changed = samples.length !== Object.keys(state.shown).length;
      for (const { nodeId, bytes } of samples) {
        const before = state.shown[nodeId];
        const next = { text: formatMemory(bytes), large: bytes >= LARGE_RAM };
        const same = before?.text === next.text && before.large === next.large;
        shown[nodeId] = same ? before : next;
        changed ||= !same;
      }
      return { shown: changed ? shown : state.shown, bytes: Object.fromEntries(samples.map((s) => [s.nodeId, s.bytes])), samples: state.samples + 1 };
    }),
  remove: (nodeId) =>
    set((state) => {
      if (!(nodeId in state.shown)) return state;
      const { [nodeId]: _ended, ...shown } = state.shown;
      const { [nodeId]: _held, ...bytes } = state.bytes;
      return { shown, bytes };
    }),
}));

/** What `nodeId`'s chip says; undefined before its first sample. A component reading it renders again only when that changes. */
export const useShownRam = (nodeId: string) => useStore(agentRamStore, (state) => state.shown[nodeId]);
/** What all the agents hold together, as a figure ("8.2 GB"); null before the first sample, and while none runs. A component reading it renders again only when the figure changes. */
export const useRamTotal = () =>
  useStore(agentRamStore, ({ bytes }) => {
    const held = Object.values(bytes);
    return held.length > 0 ? formatMemory(held.reduce((sum, one) => sum + one, 0)) : null;
  });
export const useRamSamples = () => useStore(agentRamStore, (state) => state.samples);
