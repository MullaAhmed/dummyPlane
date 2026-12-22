/**
 * A chat's own Claude session as the engine holds it (`orchestration.getThreadProjection`, field `providerThreads`; t3
 * 0.1.16): its id is named after the thread's first turn (`nativeThreadRef.nativeId`), and a rewind not yet followed by a
 * turn pins where its next turn resumes (`nativeConversationHeadRef`, cleared by that turn). Its terminal view resumes
 * that session (`./continueAsTerminal.ts`), and its card keeps the id (`EngineChat.sessionId`) for when the engine is gone.
 */
import { nodesStore, terminalOf } from "@/store/nodes";
import type { EngineConnection } from "./connection";

export interface ThreadSession {
  /** Its Claude session; null before its first turn, or when the thread names several (never guessed). */
  sessionId: string | null;
  /** A rewind not yet followed by a turn: a CLI resuming the session would take up the turns the rewind cut. */
  rewound: boolean;
  /** The background work the engine still counts for it. */
  background: number;
}

type Raw = { id?: unknown; driver?: unknown; nativeThreadRef?: { nativeId?: unknown } | null; nativeConversationHeadRef?: unknown; pendingBackgroundTasks?: unknown };

/** What the engine's reading of a thread says of its Claude session. `active`: the thread's `activeProviderThreadId`, if known. */
export function sessionIn(projection: unknown, active?: unknown): ThreadSession {
  const all = ((projection ?? {}) as { providerThreads?: unknown }).providerThreads;
  const threads = (Array.isArray(all) ? (all as Raw[]) : []).filter((one) => one && typeof one === "object" && one.driver === "claudeAgent");
  const named = threads.filter((one) => typeof one.nativeThreadRef?.nativeId === "string" && one.nativeThreadRef.nativeId !== "");
  const current = typeof active === "string" ? named.find((one) => one.id === active) : undefined;
  const ids = new Set(named.map((one) => one.nativeThreadRef!.nativeId as string));
  const chosen = current ?? (ids.size === 1 ? named[0] : undefined);
  return {
    sessionId: chosen ? (chosen.nativeThreadRef!.nativeId as string) : null,
    rewound: threads.some((one) => one.nativeConversationHeadRef !== null && one.nativeConversationHeadRef !== undefined),
    background: threads.reduce((sum, one) => sum + (Array.isArray(one.pendingBackgroundTasks) ? one.pendingBackgroundTasks.length : 0), 0),
  };
}

/** Reads thread `threadId`'s Claude session from the engine. Rejects with what the engine answered. */
export async function readThreadSession(connection: EngineConnection, threadId: string, active?: unknown): Promise<ThreadSession> {
  return sessionIn(await connection.call("orchestration.getThreadProjection", { threadId, fields: ["providerThreads"] }), active);
}

/** Reads asked of the engine for a session id not known yet, by node: one at a time. */
const asking = new Set<string>();

/** Keeps chat `nodeId`'s session id on its card once the engine names it: asked when a turn of it ends, until it is known. */
export async function noteSession(connection: EngineConnection, nodeId: string, threadId: string, active?: unknown): Promise<void> {
  const engine = terminalOf(nodesStore.getState().nodes[nodeId])?.engine;
  if (!engine || engine.threadId !== threadId || engine.sessionId || asking.has(nodeId)) return;
  asking.add(nodeId);
  try {
    const { sessionId } = await readThreadSession(connection, threadId, active);
    const now = terminalOf(nodesStore.getState().nodes[nodeId])?.engine;
    if (sessionId && now && now.threadId === threadId && !now.sessionId) nodesStore.getState().update(nodeId, { engine: { ...now, sessionId } });
  } catch {
    // Asked again at its next turn's end.
  } finally {
    asking.delete(nodeId);
  }
}
