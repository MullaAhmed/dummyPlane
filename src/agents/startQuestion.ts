import { createStore } from "zustand";

/**
 * The question before an agent the person starts: whether what others wrote into the project's setup may run in it
 * (docs/design/library.md, "When you are asked"). It knows nothing of the Library, which no start may reach: the app's
 * root gives who asks. Nothing hangs on the answer but whether the agent starts: Rust holds back what is not approved.
 */
export interface StartPlace {
  projectId: string;
  /** The folder it starts in; none: the project's. */
  folder?: string;
  program: "claude" | "codex" | "gemini" | "grok";
  /** It holds a message of the person's to a chat that is there, not the start of an agent. */
  message?: boolean;
  /** The name of the paired browser it is asked from; none: the person at the PC. */
  browser?: string;
}

/** Who asks for a start, when it is not the person at the PC: a paired browser of theirs. */
export interface FromBrowser {
  name: string;
  /** Whether it is still paired: it may have been removed while its start waited. */
  stays: () => Promise<boolean>;
}

/** `start`: approved, started without, or nothing to ask. `cancelled`: the person gave up, nothing starts. */
export type StartAnswer = "start" | "cancelled";

type Ask = (place: StartPlace) => Promise<StartAnswer>;

let asker: Ask | null = null;

/** The question on the PC's screen now: whoever asked for the start from elsewhere is told that it waits there. */
export const startShownStore = createStore<{ shown: StartPlace | null }>()(() => ({ shown: null }));

/** Who asks, while the app's screens are there. */
export const answerStartsWith = (ask: Ask | null) => {
  asker = ask;
};

/** For a start by the person alone: one by an agent or a mission never stops to ask. */
export const askBeforeStart: Ask = (place) => (asker ? asker(place) : Promise.resolve("start"));
