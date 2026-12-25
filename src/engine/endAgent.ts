/**
 * Ends the Claude of a chat at rest through the engine (`provider-session.detach`), its conversation kept: the next
 * message starts one again on it. The engine does the same by itself, some three minutes after a chat's last turn.
 * Who is ended, and when, is `@/agents/reportedEnd`'s to say; here, that no message is lost or cut by it:
 * - a turn asked for while a Claude ends waits until its session's record clears (`endingOf`, waited for by
 *   `./chatSession.ts` readyForTurn, which every message goes through: the card's, the Chat view's, a browser page's,
 *   another agent's). Claude writes its transcript while it ends, and a second one must not start on it meanwhile;
 * - a turn being made ready, or made ready a moment ago, may not have reached the engine yet: its chat is left alone
 *   (`beginTurn`).
 */
import { claudeSessionLive } from "@/ipc/claudeSessions";
import type { EngineConnection } from "./connection";
import { isSettled } from "./reducer";
import { sessionIn } from "./threadSession";
import { RECORD_POLL_MS } from "./viewSwitch";

/** How long a message waits at most for a Claude that ends: past it, it goes all the same. */
export const END_LIMIT_MS = 10_000;
/** How long after a turn was made ready its message may still be on its way to the engine. */
export const TURN_ON_ITS_WAY_MS = 10_000;

const ending = new Map<string, Promise<void>>();
/** Each chat's turns being made ready, and until when the last one made ready may be on its way. */
const turns = new Map<string, { readying: number; until: number }>();

/** The end under way of chat `nodeId`'s Claude; undefined when none is. Never rejects. */
export const endingOf = (nodeId: string): Promise<void> | undefined => ending.get(nodeId);

/** A turn of chat `nodeId` is being made ready. Call what it returns once it is: its message goes to the engine then. */
export function beginTurn(nodeId: string): () => void {
  const turn = turns.get(nodeId) ?? { readying: 0, until: 0 };
  turn.readying++;
  turns.set(nodeId, turn);
  return () => {
    turn.readying--;
    turn.until = Date.now() + TURN_ON_ITS_WAY_MS;
  };
}

function turnOnItsWay(nodeId: string): boolean {
  const turn = turns.get(nodeId);
  if (!turn) return false;
  if (turn.readying > 0 || Date.now() < turn.until) return true;
  turns.delete(nodeId);
  return false;
}

/** The agent's sessions still open in the engine, from a reading of the thread. */
export function openSessions(projection: unknown): string[] {
  const { providerSessions } = (projection ?? {}) as { providerSessions?: unknown };
  return (Array.isArray(providerSessions) ? (providerSessions as { id?: unknown; status?: unknown }[]) : []).flatMap(({ id, status }) =>
    typeof id === "string" && status !== "stopped" ? [id] : [],
  );
}

/** Ends these sessions of thread `threadId`: what the agent left in the background ends with them. */
export async function detachSessions(connection: EngineConnection, threadId: string, open: readonly string[]): Promise<void> {
  await Promise.all(open.map((providerSessionId) => connection.call("orchestration.dispatchCommand", { type: "provider-session.detach", commandId: crypto.randomUUID(), threadId, providerSessionId })));
}

const runsUnderWay = (projection: unknown) => {
  const { runs } = (projection ?? {}) as { runs?: unknown };
  // Not said is not "none".
  return !Array.isArray(runs) || (runs as { status?: unknown }[]).some(({ status }) => !isSettled(String(status)));
};

/** Resolves once no process holds session `sessionId`, or after END_LIMIT_MS. False: one still does. */
async function recordClears(sessionId: string): Promise<boolean> {
  const until = Date.now() + END_LIMIT_MS;
  for (;;) {
    if (!(await claudeSessionLive(sessionId).catch(() => true))) return true;
    if (Date.now() >= until) return false;
    await new Promise((resolve) => setTimeout(resolve, RECORD_POLL_MS));
  }
}

/** `ended`; `none`: it had no Claude any more; `held`: it is left running, for now. */
export type AgentEnd = "ended" | "none" | "held";

/**
 * Ends chat `nodeId`'s Claude, unless the engine counts a run or background work of it, or `still` no longer holds once
 * the engine has said so: nothing is awaited from there to the command. Rejects when the engine did not take it.
 */
export async function endAgent(connection: EngineConnection, nodeId: string, threadId: string, still: () => boolean): Promise<AgentEnd> {
  if (ending.has(nodeId)) return "held";
  const read = await connection.call("orchestration.getThreadProjection", { threadId, fields: ["providerSessions", "providerThreads", "runs"] });
  const { sessionId, background } = sessionIn(read);
  if (background > 0 || runsUnderWay(read)) return "held";
  const open = openSessions(read);
  if (open.length === 0) return "none";
  // Without its session's id nothing says when it has ended.
  if (!sessionId || ending.has(nodeId) || turnOnItsWay(nodeId) || !still()) return "held";
  const end = detachSessions(connection, threadId, open).then(() => recordClears(sessionId));
  const waited = end.then(
    () => undefined,
    () => undefined,
  );
  ending.set(nodeId, waited);
  try {
    if (!(await end)) console.warn(`chat ${nodeId}: its agent's session still has a process ${END_LIMIT_MS / 1000} s after its end`);
    return "ended";
  } finally {
    ending.delete(nodeId);
  }
}
