/**
 * The terminals being carried over into chats ("Continue as chat", `@/engine/continueAsChat`): while one is, nothing
 * starts its process again (never two processes on one session), and its carry-over alone may.
 */
const carrying = new Set<string>();

export const isCarrying = (nodeId: string) => carrying.has(nodeId);

export function markCarrying(nodeId: string, on: boolean) {
  if (on) carrying.add(nodeId);
  else carrying.delete(nodeId);
}
