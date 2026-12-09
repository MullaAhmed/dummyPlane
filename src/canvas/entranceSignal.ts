import { createStore, useStore } from "zustand";

/**
 * The entrance of what a go-ahead puts on the canvas (docs/design-system.md, Motion): the mission's board, its Manager
 * and its team come in once, each a beat after the one before, in the order the wires run, where before they were all
 * there at the first frame. One-shot: a node shown again later (scrolled back into view, the workspace revisited)
 * does not replay it.
 */

/** The entrance's length: `--dp-dur` (index.css, `.dp-enter`). */
export const ENTRANCE_MS = 200;

/** The beat between one node's entrance and the next's. */
export const ENTRANCE_STAGGER_MS = 40;

/** After this many nodes the beat stops growing: a team of ten does not take half a second to come in. */
const MAX_STAGGER_STEPS = 6;

/** Nodes signalled within this of the last one are one launch's: staggered in the order they come. */
const BURST_MS = 1500;

/** Kept past the entrance's end, so a node that mounts a moment late (Excalidraw mounts a node once it is shown) still plays it. */
const GRACE_MS = 600;

/** The nodes entering, each with its delay in ms. */
export const entranceStore = createStore<{ entering: Readonly<Record<string, number>> }>(() => ({ entering: {} }));

let burst = { at: 0, count: 0 };

/** Forgets the current burst: the next node signalled starts a new one (tests). */
export function forgetEntrances() {
  burst = { at: 0, count: 0 };
  entranceStore.setState({ entering: {} });
}

/** `nodeId` came in with a go-ahead: it fades and settles in once, after the nodes of its launch that came before it. */
export function signalEntrance(nodeId: string, now = Date.now()) {
  burst = now - burst.at > BURST_MS ? { at: now, count: 1 } : { at: now, count: burst.count + 1 };
  const delay = Math.min(burst.count - 1, MAX_STAGGER_STEPS) * ENTRANCE_STAGGER_MS;
  entranceStore.setState((s) => ({ entering: { ...s.entering, [nodeId]: delay } }));
  setTimeout(
    () =>
      entranceStore.setState((s) => {
        const { [nodeId]: _done, ...rest } = s.entering;
        return { entering: rest };
      }),
    delay + ENTRANCE_MS + GRACE_MS,
  );
}

/** The delay of `nodeId`'s entrance in ms while it plays; null otherwise. */
export function useEntrance(nodeId: string): number | null {
  return useStore(entranceStore, (s) => s.entering[nodeId] ?? null);
}
