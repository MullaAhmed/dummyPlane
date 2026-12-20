import { create } from "zustand";
import { approve, startWithout } from "./approve";
import { setupWaiting } from "./ipc";
import { useLibrary } from "./store";
import type { Approvable, Decided, SetupPlace, SetupWaiting } from "./types";

/*
 * What waits for the user in a project, as its screens show it: the question at a start, and "Waiting" in the Library.
 * The files may change at any time: it is read again each time a screen opens and after each decision taken here.
 */

export type SetupEntry =
  | { status: "loading"; waiting?: SetupWaiting }
  | { status: "ready"; waiting: SetupWaiting }
  | { status: "error"; error: unknown; waiting?: SetupWaiting };

interface SetupState {
  /** By `placeKey`. */
  byPlace: Record<string, SetupEntry>;
  load: (projectId: string, place?: SetupPlace) => Promise<void>;
  /** The user's press on Approve: `shown` is what they saw, never read again for it. */
  approve: (projectId: string, place: SetupPlace, shown: readonly Approvable[]) => Promise<Decided>;
  /** The user's press on "Start without them". */
  startWithout: (projectId: string, place: SetupPlace, shown: readonly Approvable[]) => Promise<Decided>;
}

export const placeKey = (projectId: string, { folder, program }: SetupPlace = {}) => JSON.stringify([projectId, folder ?? null, program ?? null]);

/** The read still running per place: a later one wins, an earlier answer is dropped. */
const reads = new Map<string, number>();

export const useSetup = create<SetupState>()((set, get) => {
  const put = (key: string, entry: SetupEntry) => set((s) => ({ byPlace: { ...s.byPlace, [key]: entry } }));
  const decide = (how: typeof approve): SetupState["approve"] => async (projectId, place, shown) => {
    const key = placeKey(projectId, place);
    const decided = await how(projectId, place, shown);
    // Newer than any read still on its way.
    reads.set(key, (reads.get(key) ?? 0) + 1);
    put(key, { status: "ready", waiting: decided.now });
    if (projectId in useLibrary.getState().byProject) void useLibrary.getState().load(projectId);
    return decided;
  };
  return {
    byPlace: {},
    load: async (projectId, place = {}) => {
      const key = placeKey(projectId, place);
      const ticket = (reads.get(key) ?? 0) + 1;
      reads.set(key, ticket);
      const previous = get().byPlace[key]?.waiting;
      put(key, { status: "loading", waiting: previous });
      try {
        const waiting = await setupWaiting(projectId, place);
        if (reads.get(key) === ticket) put(key, { status: "ready", waiting });
      } catch (error) {
        if (reads.get(key) === ticket) put(key, { status: "error", error, waiting: previous });
      }
    },
    approve: decide(approve),
    startWithout: decide(startWithout),
  };
});
