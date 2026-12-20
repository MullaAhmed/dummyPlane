import type { ListChat } from "./chat";

export const VISIT_THROTTLE_MS = 60_000;
export const VISIT_RETRY_MS = 10_000;

export interface VisitDeps {
  chat: () => ListChat | undefined;
  subscribe: (listener: () => void) => () => void;
  send: (visit: { visitedAt: string; opened?: true }) => Promise<void>;
}

/** While the chat is in sight: tells the engine it was seen, seldom. Returns what stops it. */
export function watchVisit(_deps: VisitDeps): () => void {
  throw new Error("watchVisit is not written yet");
}
