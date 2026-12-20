import { createStore } from "zustand";

/** What the project's commands came to, when not all ran: the worktree stands, and the person says whether the chat opens in it. */
export interface SetupLeft {
  why: "declined" | "blocked" | "stopped";
  /** The command that failed. */
  command?: string;
  /** What it printed, or why the commands could not be read. */
  output?: string;
}

export type FreshState =
  /** What is asked for is being written. */
  | { step: "asked" }
  | { step: "making" | "asking" | "running" | "opening"; words: string; branch: string }
  | { step: "failed"; words: string; error: string }
  | { step: "left"; words: string; branch: string; cwd: string; workspaceId: string; left: SetupLeft };

/**
 * The one new chat in a worktree under way. Outside React: the commands of a project take minutes, and the person may
 * put its window away (`shown`) and work on meanwhile. Apart from what does it (./freshChat.ts), which brings the canvas's
 * code: the app loads that with the window, the first time it is asked for.
 */
export const freshStore = createStore<{ state: FreshState | null; shown: boolean }>()(() => ({ state: null, shown: false }));

/** Its window: what is under way if anything is, else the question. */
export const askFresh = () => freshStore.setState(({ state }) => ({ shown: true, state: state ?? { step: "asked" } }));

/** The window goes. What is under way goes on; what only waits for an answer is let go, its worktree left as it is. */
export const hideFresh = () => freshStore.setState(({ state }) => ({ shown: false, state: state && "branch" in state && state.step !== "left" ? state : null }));
