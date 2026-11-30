import { useSyncExternalStore } from "react";

/**
 * What the mission panel reads beside the mission itself, kept in memory by the modules that act on it: the seats held
 * for new agents on their way (`./active`), the shared worktrees whose commit is under way (`./sharedGroups`) and those
 * whose commit or merge failed (`./groupCommit`). None of it is saved with the mission, so nothing re-renders when it
 * changes: each change counts here, and `useMissionLive` re-renders what reads them (a role's agents against its cap, a
 * group's state).
 */

let version = 0;
const listeners = new Set<() => void>();

/** One of them changed. */
export function missionLiveChanged(): void {
  version += 1;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const read = () => version;

/** In a component: re-renders it whenever a seat, a group's commit or a group's failure changes. */
export function useMissionLive(): number {
  return useSyncExternalStore(subscribe, read, read);
}
