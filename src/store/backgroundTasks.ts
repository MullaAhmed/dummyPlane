import { createStore } from "zustand";

/**
 * What each Claude session's last turn left running behind it (Rust's `agent-background`, from its `Stop` hook): its
 * background tasks still running (a shell, an agent) and its crons, and when that turn ended. A session missing here
 * has said nothing of them (no turn ended yet, another CLI, a Claude too old to say): unknown, which is never "none".
 */
export interface BackgroundTasks {
  running: number;
  /** When its last turn ended (ms): a turn a task's end ran may leave its activity idle all along. */
  at: number;
}

export const backgroundTasksStore = createStore<{ sessions: Record<string, BackgroundTasks>; set: (nodeId: string, running: number | null, at?: number) => void }>()((set) => ({
  sessions: {},
  set: (nodeId, running, at = Date.now()) =>
    set((s) => {
      if (running === null) {
        if (!(nodeId in s.sessions)) return s;
        const { [nodeId]: _gone, ...rest } = s.sessions;
        return { sessions: rest };
      }
      return { sessions: { ...s.sessions, [nodeId]: { running, at } } };
    }),
}));

/** What the session of `nodeId` left running at its last turn's end, and when; undefined when it has said nothing. */
export function backgroundOf(nodeId: string): BackgroundTasks | undefined {
  return backgroundTasksStore.getState().sessions[nodeId];
}
