/**
 * What the person sent a chat from its own field. A terminal's agent reports its prompt through its hooks
 * (`agent-prompt`, `@/ipc/activity`); a chat has none, so its session tells it here, and what reads a terminal's prompt
 * (its quick note's seed) reads this too. Kept apart from the session, which must not load what listens.
 */
type Listener = (nodeId: string, text: string) => void;

const listeners = new Set<Listener>();

/** Hears each message the person sends a chat; returns a function that stops hearing. */
export function onPersonSaid(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Chat `nodeId` was sent `text` by the person, from its field. */
export function personSaid(nodeId: string, text: string): void {
  for (const listener of listeners) listener(nodeId, text);
}
