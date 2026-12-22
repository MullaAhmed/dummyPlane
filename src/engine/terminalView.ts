/**
 * A conversation that runs in a terminal on the canvas (an agent opened in terminal view) is also listed by the engine
 * once it imports the project's sessions, as thread `import:<instance>:<sessionId>`. In the Chat view that thread is
 * read only: its history shows, but nothing is sent from there, nor its mode or model changed, while the terminal
 * writes the same session file.
 */
import { isEnginePayload } from "./nodes";
import { nodesStore, sessionOf } from "@/store/nodes";

/** The session an imported thread's id names (`import:<instance>:<sessionId>`). */
export function sessionOfImport(threadId: string): string | undefined {
  if (!threadId.startsWith("import:")) return undefined;
  return threadId.split(":").slice(2).join(":") || undefined;
}

/** The open terminal (not a chat) whose conversation is session `session`. */
export function terminalOfSession(session: string): string | undefined {
  const { nodes, isClosed } = nodesStore.getState();
  return Object.entries(nodes).find(([id, record]) => {
    const payload = sessionOf(record);
    return !!payload && !isEnginePayload(payload) && !isClosed(id) && payload.sessionId === session;
  })?.[0];
}

/** The terminal that writes imported thread `threadId`'s session, if one is open: the thread is read only. */
export function terminalOfImport(threadId: string): string | undefined {
  const session = sessionOfImport(threadId);
  return session ? terminalOfSession(session) : undefined;
}
