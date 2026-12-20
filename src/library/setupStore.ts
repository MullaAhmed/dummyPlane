import { create } from "zustand";
import { setupWaiting } from "./ipc";
import { useLibrary } from "./store";
import type { Approvable, Decided, SetupPlace, SetupWaiting } from "./types";

/*
 * What waits for the user in a project, as its screens show it: the question at a start, and "Waiting" in the Library.
 * The files may change at any time: it is read again each time a screen opens and after each decision taken here.
 */

/**
 * `approve` or `startWithout` of `./approve.ts`. Handed in, never imported: this store is the Library's, which Settings
 * shows, and Settings is reached from the agents' tools. Only the app's root gives them (`./setup/acts.ts`).
 */
export type Decide = (projectId: string, place: SetupPlace, shown: readonly Approvable[]) => Promise<Decided>;

/** `takeBack` of `./approve.ts`, handed in as `Decide` is. */
export type TakeBack = (projectId: string) => Promise<number>;

export type SetupEntry =
  | { status: "loading"; waiting?: SetupWaiting }
  | { status: "ready"; waiting: SetupWaiting }
  | { status: "error"; error: unknown; waiting?: SetupWaiting };

interface SetupState {
  /** By `placeKey`. */
  byPlace: Record<string, SetupEntry>;
  load: (projectId: string, place?: SetupPlace) => Promise<void>;
  /** The user's press on Approve or "Start without them" (`how`): `shown` is what they saw, never read again for it. */
  decide: (how: Decide, projectId: string, place: SetupPlace, shown: readonly Approvable[]) => Promise<Decided>;
  /** The user's press on "Take back": every place of the project read here is read again. How many were taken. */
  takeBack: (how: TakeBack, projectId: string) => Promise<number>;
}

export const placeKey = (projectId: string, { folder, program }: SetupPlace = {}) => JSON.stringify([projectId, folder ?? null, program ?? null]);

/** The read still running per place: a later one wins, an earlier answer is dropped. */
const reads = new Map<string, number>();

export const useSetup = create<SetupState>()((set, get) => {
  const put = (key: string, entry: SetupEntry) => set((s) => ({ byPlace: { ...s.byPlace, [key]: entry } }));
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
    decide: async (how, projectId, place, shown) => {
      const key = placeKey(projectId, place);
      const decided = await how(projectId, place, shown);
      // Newer than any read still on its way.
      reads.set(key, (reads.get(key) ?? 0) + 1);
      put(key, { status: "ready", waiting: decided.now });
      if (projectId in useLibrary.getState().byProject) void useLibrary.getState().load(projectId);
      return decided;
    },
    takeBack: async (how, projectId) => {
      const taken = await how(projectId);
      for (const key of Object.keys(get().byPlace)) {
        const [project, folder, program] = JSON.parse(key) as [string, string | null, SetupPlace["program"] | null];
        if (project === projectId) void get().load(projectId, { folder: folder ?? undefined, program: program ?? undefined });
      }
      if (projectId in useLibrary.getState().byProject) void useLibrary.getState().load(projectId);
      return taken;
    },
  };
});
